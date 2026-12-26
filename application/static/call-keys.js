import { t } from './locale.js';

const SHORTCUTS = [
  {
    letter: 'd',
    command: true,
    alt: false,
    action: 'mic',
    keys: 'Ctrl D',
    label: 'call.keys.mute',
  },
  {
    letter: 'e',
    command: true,
    alt: false,
    action: 'camera',
    keys: 'Ctrl E',
    label: 'call.keys.camera',
  },
  {
    letter: 'h',
    command: true,
    alt: true,
    action: 'hand',
    keys: 'Ctrl Alt H',
    label: 'call.keys.hand',
  },
  {
    letter: 's',
    command: true,
    alt: true,
    action: 'share',
    keys: 'Ctrl Alt S',
    label: 'call.keys.share',
  },
  {
    letter: 'r',
    command: true,
    alt: true,
    action: 'record',
    keys: 'Ctrl Alt R',
    label: 'call.keys.record',
  },
  {
    letter: 'l',
    command: true,
    alt: true,
    action: 'layout',
    keys: 'Ctrl Alt L',
    label: 'call.keys.layout',
  },
  {
    letter: 'f',
    command: false,
    alt: false,
    action: 'fullscreen',
    keys: 'F',
    label: 'call.keys.fullscreen',
  },
  {
    letter: '/',
    command: true,
    alt: false,
    action: 'shortcuts',
    keys: 'Ctrl /',
    label: 'call.keys.list',
  },
];

const HOLD = { keys: 'call.keys.hold', label: 'call.keys.talk' };
const LEAVE_NOTE = { keys: 'Esc', label: 'call.keys.escape' };

const letterOf = (event) => {
  const code = event.code ?? '';
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  const key = event.key ?? '';
  return `${key}`.toLowerCase();
};

const matches = (row, event, letter) => {
  const command = Boolean(event.ctrlKey || event.metaKey);
  if (row.letter !== letter || row.command !== command) return false;
  return row.alt === Boolean(event.altKey) && !event.shiftKey;
};

const shortcutOf = (event) => {
  const letter = letterOf(event);
  for (const row of SHORTCUTS) {
    if (matches(row, event, letter)) return row;
  }
  return null;
};

const isTalkKey = (event) => {
  const isSpace = event.code === 'Space' || event.key === ' ';
  const modified = event.ctrlKey || event.metaKey || event.altKey;
  return isSpace && !modified && !event.shiftKey;
};

const createTalk = () => ({ held: false });

const stepTalk = (state, kind, micOn) => {
  const idle = { state, unmute: false, mute: false };
  if (kind === 'down') {
    if (state.held || micOn) return idle;
    return { state: { held: true }, unmute: true, mute: false };
  }
  if (!state.held) return idle;
  const mute = kind !== 'cancel' && micOn;
  return { state: { held: false }, unmute: false, mute };
};

const helpOf = () => {
  const rows = SHORTCUTS.map(({ keys, label }) => ({
    keys,
    label: t(label),
  }));
  return rows.concat([
    { keys: t(HOLD.keys), label: t(HOLD.label) },
    { keys: LEAVE_NOTE.keys, label: t(LEAVE_NOTE.label) },
  ]);
};

export { shortcutOf, isTalkKey, createTalk, stepTalk, helpOf };
