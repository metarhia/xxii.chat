import { storageProducts } from './storage-products.js';
import { productId } from './storage-schema.js';

const HISTORY = 'chat-history';
const PAGE = 50;
const YIELD_MS = 20;
const RETRY_MS = 5000;

const createChatHistory = (options) => {
  const { storage, replica, userId, load, active, busy, notify, report } =
    options;
  const scope = `local:${HISTORY}:${userId}:${replica}`;
  const products = storageProducts(storage);
  const chats = new Map();
  const waiting = new Set();
  const rewritten = new Set();
  const delayed = new Map();
  let space = false;
  let closed = false;
  let timer = null;
  let running = null;
  let complete = 0;

  const status = () => {
    const warning = rewritten.size > 0 ? 'rewritten' : '';
    const problem = space ? 'space' : warning;
    return { complete, total: chats.size, problem };
  };

  const announce = () => notify(status());

  const schedule = () => {
    if (closed || space || !active() || !waiting.size) return;
    if (timer || running) return;
    timer = setTimeout(() => {
      timer = null;
      if (closed || space || !active()) return;
      if (busy()) return void schedule();
      const chat = waiting.values().next().value;
      if (!chat) return;
      waiting.delete(chat);
      running = step(chat, chats.get(chat)).finally(() => {
        running = null;
        schedule();
      });
    }, YIELD_MS);
  };

  const enqueue = (chat, state) => {
    if (rewritten.has(chat) || state.checked >= state.head) return;
    waiting.add(chat);
    schedule();
  };

  const cancel = (chat) => {
    clearTimeout(delayed.get(chat));
    delayed.delete(chat);
    waiting.delete(chat);
  };

  const later = (chat, state) => {
    cancel(chat);
    const resume = () => {
      delayed.delete(chat);
      enqueue(chat, state);
    };
    delayed.set(chat, setTimeout(resume, RETRY_MS));
  };

  const add = async (chat, seq, problem = '') => {
    if (closed || !chat.startsWith('direct:')) return;
    let state = chats.get(chat);
    if (!state) {
      const row = await products.read(chat, { entity: HISTORY, scope });
      if (closed) return;
      state = chats.get(chat);
      if (!state) {
        const cursor = row?.data ?? { checked: 0, through: 0, before: 0 };
        state = { ...cursor, head: 0 };
        chats.set(chat, state);
        complete++;
      }
    }
    const wasDone = state.checked >= state.head && !rewritten.has(chat);
    state.head = Math.max(seq, state.head);
    if (problem === 'rewritten') rewritten.add(chat);
    if (rewritten.has(chat) || delayed.has(chat)) cancel(chat);
    if (wasDone && (state.checked < state.head || rewritten.has(chat))) {
      complete--;
    }
    enqueue(chat, state);
    announce();
  };

  async function step(chat, state) {
    const live = () =>
      active() && chats.get(chat) === state && !rewritten.has(chat);
    const { checked } = state;
    const through = state.through || state.head;
    const before = state.before || through + 1;
    const limit = Math.min(PAGE, before - checked - 1);
    try {
      const next = await load(chat, { before, limit });
      if (!live()) return;
      if (next === 'repeat') return void enqueue(chat, state);
      if (!Number.isInteger(next) || next < before - limit || next >= before) {
        later(chat, state);
        return;
      }
      const cursor =
        next === checked + 1
          ? { checked: through, through: 0, before: 0 }
          : { checked, through, before: next };
      await products.set(HISTORY, scope, chat, cursor);
      if (chats.get(chat) !== state) return;
      Object.assign(state, cursor);
      if (state.checked >= state.head) {
        cancel(chat);
        complete++;
        announce();
      }
    } catch (error) {
      if (!live()) return;
      if (error?.code === 'EREWRITTEN') {
        rewritten.add(chat);
      } else if (error?.name === 'QuotaExceededError') {
        space = true;
      } else {
        report(error);
        if (['ECONFLICT', 'EUNTRUSTED'].includes(error?.code)) return;
        later(chat, state);
        return;
      }
      announce();
    }
    enqueue(chat, state);
  }

  const retry = () => {
    space = false;
    announce();
    schedule();
    return status();
  };

  const forget = async (chat) => {
    const state = chats.get(chat);
    if (state && state.checked >= state.head && !rewritten.has(chat)) {
      complete--;
    }
    chats.delete(chat);
    cancel(chat);
    rewritten.delete(chat);
    await storage.delete(productId(HISTORY, scope, chat), {
      entity: HISTORY,
      scope,
    });
    announce();
  };

  const close = async () => {
    closed = true;
    clearTimeout(timer);
    await running;
    for (const chat of delayed.keys()) cancel(chat);
  };

  return { add, status, retry, forget, close };
};

export { createChatHistory };
