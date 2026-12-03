const DRAFT_DELAY = 1500;

const isPortableDraft = (key) =>
  typeof key === 'string' && key !== '' && !key.includes('/');

const draftAction = (key, text, mentions) =>
  text === ''
    ? { type: 'clear', key }
    : { type: 'edit', key, input: { text, mentions } };

const createDomainSync = (options) => {
  const {
    hub,
    localDrafts,
    scope,
    timers = null,
    onApply = () => {},
  } = options;
  const { canApply = () => true } = options;
  const { onProfile = () => {} } = options;
  const set = timers?.set ?? globalThis.setTimeout;
  const clear = timers?.clear ?? globalThis.clearTimeout;
  let waiting = null;
  const edits = new Map();
  const offs = [];
  let stopped = false;

  const canSyncDrafts = () =>
    hub.mode() === 'replica' && hub.scope() === scope();

  const reconcile = () => {
    if (stopped || edits.size > 0) return;
    if (!canSyncDrafts() || !canApply()) return;
    const { drafts, mentions } = localDrafts();
    for (const [chat, { current }] of hub.read('drafts')) {
      if (current.text !== '') drafts.set(chat, current.text);
      if (current.mentions.length > 0) mentions.set(chat, current.mentions);
    }
    onApply({ drafts, mentions });
  };

  const flushAll = () => {
    if (waiting !== null) clear(waiting);
    waiting = null;
    const currentScope = scope();
    for (const [chat, { expectedScope }] of edits) {
      if (expectedScope !== currentScope) edits.delete(chat);
    }
    if (!canSyncDrafts()) return;
    const pending = [...edits.values()];
    edits.clear();
    for (const { action } of pending) {
      hub.write('drafts', action);
    }
    reconcile();
  };

  const editDraft = (chat, text, mentions = []) => {
    const expectedScope = scope();
    if (stopped || !isPortableDraft(chat) || expectedScope === '') return false;
    const action = draftAction(chat, text, mentions);
    edits.set(chat, { action, expectedScope });
    if (waiting === null) waiting = set(flushAll, DRAFT_DELAY);
    return true;
  };

  offs.push(
    hub.subscribe('profile', (view) => {
      if (canSyncDrafts()) onProfile(view);
    }),
    hub.subscribe('drafts', () => {
      if (waiting === null && edits.size > 0) flushAll();
      else reconcile();
    }),
  );

  const conflicts = () => {
    const list = [];
    for (const [chat, { current, conflicts: others }] of hub.read('drafts')) {
      if (others.length > 0) {
        list.push({ chat, versions: [current, ...others] });
      }
    }
    return list;
  };

  const resolve = (chat, version) => {
    const { text, mentions, reply, files } = version;
    const input = { text, mentions, reply, files };
    return hub.write('drafts', { type: 'resolve', key: chat, input });
  };

  const stop = () => {
    stopped = true;
    if (waiting !== null) clear(waiting);
    waiting = null;
    edits.clear();
    for (const off of offs.splice(0)) off();
  };

  return { editDraft, flushAll, reconcile, conflicts, resolve, stop };
};

export { createDomainSync };
