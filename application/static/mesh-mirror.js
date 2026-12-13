import { readNotes } from './mesh-notes.js';

const POLL_MS = 15000;
const PREFIXES = {
  linked: 'mesh:',
  failed: 'failed:',
  connecting: 'connecting:',
};

const createMirror = ({ board, link, interval = POLL_MS }) => {
  const shown = new Map();
  let isOn = false;
  let timer = null;
  let bound = null;

  const clear = () => {
    for (const { handle } of shown.values()) handle.release();
    shown.clear();
  };

  const factsOf = (note, source) => {
    const { device, protection, owner, until } = note;
    const kind = 'mesh';
    if (note.state === 'connecting') {
      return { protection: null, kind, connecting: true };
    }
    if (note.state === 'linked') return { protection, kind, owner };
    const retry = () => {
      source.retryLink({ device }).catch(() => {});
    };
    return { protection, kind, until, retry };
  };

  const apply = (view) => {
    const source = bound;
    if (!isOn || !source) return;
    const notes = readNotes(view?.notes);
    const present = new Set();
    for (const note of notes) {
      const { device } = note;
      const prefix = PREFIXES[note.state];
      const facts = factsOf(note, source);
      present.add(device);
      const known = shown.get(device);
      if (known?.prefix === prefix) {
        known.handle.update(facts);
        continue;
      }
      known?.handle.release();
      const handle = board.track(`${prefix}${device}`, facts);
      shown.set(device, { prefix, handle });
    }
    for (const [device, { handle }] of [...shown]) {
      if (present.has(device)) continue;
      handle.release();
      shown.delete(device);
    }
  };

  const onState = (view) => apply(view);

  const attach = () => {
    const next = link() ?? null;
    if (next === bound) return;
    bound?.off('state', onState);
    bound = next;
    clear();
    bound?.on('state', onState);
  };

  const refresh = async () => {
    if (!isOn) return;
    attach();
    if (!bound) return;
    const source = bound;
    try {
      const view = await source.state();
      if (isOn && bound === source) apply(view);
    } catch {
      if (isOn) clear();
    }
  };

  const start = () => {
    if (isOn) return;
    isOn = true;
    refresh();
    timer = setInterval(refresh, interval);
  };

  const stop = () => {
    isOn = false;
    clearInterval(timer);
    timer = null;
    bound?.off('state', onState);
    bound = null;
    clear();
  };

  return { start, stop };
};

export { createMirror };
