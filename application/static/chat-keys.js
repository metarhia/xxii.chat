import { t } from './locale.js';

const SHORTCUTS = [
  { keys: 'Ctrl K', label: 'chat.keys.jump' },
  { keys: 'Ctrl F', label: 'chat.keys.search' },
  { keys: 'Ctrl P', label: 'chat.keys.pins' },
  { keys: 'Ctrl ,', label: 'chat.keys.settings' },
  { keys: 'Alt ↑ / Alt ↓', label: 'chat.keys.step' },
  { keys: 'Enter', label: 'chat.keys.send' },
  { keys: 'Ctrl Enter', label: 'chat.keys.post' },
  { keys: 'Ctrl B / Ctrl I', label: 'chat.keys.format' },
  { keys: '↑', label: 'chat.keys.last' },
  { keys: '↑ / ↓', label: 'chat.keys.move' },
  { keys: 'Enter', label: 'chat.keys.menu' },
  { keys: 'R', label: 'chat.keys.reply' },
  { keys: 'L', label: 'chat.keys.read' },
  { keys: 'E', label: 'chat.keys.edit' },
  { keys: 'F', label: 'chat.keys.follow' },
  { keys: '[ / ]', label: 'chat.keys.thread' },
  { keys: 'Esc', label: 'chat.keys.escape' },
];

const CHAT_SHORTCUTS = SHORTCUTS.map(({ keys, label }) => ({
  keys,
  get label() {
    return t(label);
  },
}));

const isApple = () => {
  const platform = globalThis.navigator?.userAgentData?.platform;
  const text = platform || globalThis.navigator?.platform || '';
  return /mac|iphone|ipad/i.test(text);
};

const localKeys = (keys, apple = isApple()) =>
  apple ? keys.replaceAll('Ctrl', '⌘') : keys;

export { CHAT_SHORTCUTS, localKeys };
