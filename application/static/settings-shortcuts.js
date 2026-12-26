import { CHAT_SHORTCUTS, localKeys } from './chat-keys.js';
import { helpOf } from './call-keys.js';
import { fill } from './locale-view.js';
import { element as create } from './view.js';

const markup = `
<h3 class="settings-group" data-t="settings.shortcuts.chat.group"></h3>
<dl id="keys-chat" class="settings-keys"></dl>
<h3 class="settings-group" data-t="settings.shortcuts.call.group"></h3>
<dl id="keys-call" class="settings-keys"></dl>
`;

const createKeyRow = ({ keys, label }) => {
  const row = create('div', 'row');
  row.append(create('dt', 'row-label', label));
  const value = create('dd', 'row-keys');
  const shortcut = create('kbd', '', localKeys(keys));
  shortcut.setAttribute('translate', 'no');
  value.append(shortcut);
  row.append(value);
  return row;
};

class SettingsShortcuts extends globalThis.HTMLElement {
  #mounted = false;

  connectedCallback() {
    if (this.#mounted) return;
    this.#mounted = true;
    this.innerHTML = markup;
    fill(this);
    this.querySelector('#keys-chat').append(
      ...CHAT_SHORTCUTS.map(createKeyRow),
    );
    this.querySelector('#keys-call').append(...helpOf().map(createKeyRow));
  }
}

globalThis.customElements.define('xxii-settings-shortcuts', SettingsShortcuts);
