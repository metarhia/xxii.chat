import { element, emit } from './view.js';

const markup = `
<h3 class="settings-group">PRIVACY</h3>
<label class="row">
  <span class="row-text">
    <span class="row-label">Public STUN</span>
    <span class="row-note"
      >These servers see your IP address</span
    >
  </span>
  <input id="ice-public-stun" type="checkbox" role="switch" />
</label>
<label class="row">
  <span class="row-text">
    <span class="row-label">Force relay</span>
    <span class="row-note">Media goes only through TURN</span>
  </span>
  <input id="ice-force-relay" type="checkbox" role="switch" />
</label>
<h3 class="settings-group">SERVERS</h3>
<form id="ice-form" class="ice-form">
  <input
    id="ice-url"
    type="text"
    placeholder="stun: or turn: url"
    autocomplete="off"
    spellcheck="false"
  />
  <input
    id="ice-username"
    type="text"
    placeholder="username"
    autocomplete="off"
  />
  <input
    id="ice-credential"
    type="text"
    placeholder="credential"
    autocomplete="off"
  />
  <button id="ice-add" class="link-btn" type="submit">add</button>
</form>
<ul id="ice-servers" class="list"></ul>
`;

const createIceRow = (server, index) => {
  const row = element('li', 'ice-server');
  const url = element('span', '', server.url);
  const remove = element('button', 'link-btn', 'remove');
  remove.type = 'button';
  remove.dataset.index = index;
  row.append(url, remove);
  return row;
};

class SettingsNetwork extends globalThis.HTMLElement {
  #parts = null;
  #connection = null;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#parts) {
      this.innerHTML = markup;
      const keys = [
        'public-stun',
        'force-relay',
        'form',
        'url',
        'username',
        'credential',
        'servers',
      ];
      this.#parts = Object.fromEntries(
        keys.map((key) => [key, this.querySelector(`#ice-${key}`)]),
      );
    }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    const parts = this.#parts;
    this.addEventListener(
      'change',
      ({ target }) => {
        if (target.type !== 'checkbox') return;
        const publicStun = parts['public-stun'].checked;
        const forceRelay = parts['force-relay'].checked;
        emit(this, 'xxii-network-flags', { publicStun, forceRelay });
      },
      { signal },
    );
    parts.form.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const { url, username, credential } = parts;
        const server = {
          url: url.value.trim(),
          username: username.value,
          credential: credential.value,
        };
        if (emit(this, 'xxii-network-add', server, true)) parts.form.reset();
      },
      { signal },
    );
    parts.servers.addEventListener(
      'click',
      ({ target }) => {
        const remove = target.closest('button');
        if (remove) {
          emit(this, 'xxii-network-remove', Number(remove.dataset.index));
        }
      },
      { signal },
    );
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
  }

  set settings({ publicStun, forceRelay, servers }) {
    const parts = this.#parts;
    parts['public-stun'].checked = publicStun;
    parts['force-relay'].checked = forceRelay;
    parts.servers.replaceChildren(...servers.map(createIceRow));
  }
}

globalThis.customElements.define('xxii-settings-network', SettingsNetwork);
