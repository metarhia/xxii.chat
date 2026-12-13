import { element, emit } from './view.js';
import { staleLines } from './stale-notice.js';

const markup = `
<h3 class="settings-group">HOSTED CONTENT</h3>
<div class="row">
  <span class="row-text">
    <span class="row-label">Sync on this device</span>
  </span>
  <span class="row-field">
    <button class="link-btn" type="button" data-hosted="chat">Browse chats
    </button>
    <button class="link-btn" type="button" data-hosted="feed">Browse feeds
    </button>
  </span>
</div>
<h3 class="settings-group">SELECTED NODE</h3>
<div class="network-panel">
  <div class="row">
    <span class="row-label" id="selected-node"></span>
    <span class="row-note" id="parent-node" hidden></span>
    <span class="row-note" id="stale-node" role="status" hidden></span>
  </div>
  <form id="node-form" class="ice-form">
    <input name="endpoint" type="url" aria-label="New node"
      placeholder="https://node.example" autocomplete="off" required />
    <button class="link-btn" type="submit">Switch node</button>
  </form>
</div>
<h3 class="settings-group">PRIVATE PEERS</h3>
<div class="network-panel">
  <form id="known-peer-form" class="ice-form">
    <input name="endpoint" type="url" aria-label="Known node"
      placeholder="https://node.example" autocomplete="off" required />
    <input name="device" type="text" aria-label="Device ID"
      placeholder="Device ID" autocomplete="off" spellcheck="false" required />
    <button class="link-btn" type="submit">Connect device</button>
  </form>
</div>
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
<form id="ice-form">
  <header>
    <h3 class="settings-group">SERVERS</h3>
    <button id="ice-add" class="link-btn" type="submit">Add server</button>
  </header>
  <div class="network-panel">
    <div class="ice-form">
      <input id="ice-url" type="text" placeholder="stun: or turn: url"
        autocomplete="off" spellcheck="false" />
      <input id="ice-username" type="text" placeholder="username"
        autocomplete="off" />
      <input id="ice-credential" type="text" placeholder="credential"
        autocomplete="off" />
    </div>
    <ul id="ice-servers" class="list"></ul>
  </div>
</form>
`;

const createIceRow = (server, index) => {
  const row = element('li', 'ice-server');
  const url = element('span', '', server.url);
  const remove = element('button', 'link-btn', 'Remove');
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
      'click',
      ({ target }) => {
        const button = target.closest('button[data-hosted]');
        if (button) emit(this, 'xxii-network-hosted', button.dataset.hosted);
      },
      { signal },
    );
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
    const nodeForm = this.querySelector('#node-form');
    nodeForm.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const endpoint = new FormData(nodeForm).get('endpoint')?.trim();
        emit(this, 'xxii-network-switch-node', endpoint);
      },
      { signal },
    );
    const known = this.querySelector('#known-peer-form');
    known.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const values = new FormData(known);
        const endpoint = values.get('endpoint')?.trim();
        const device = values.get('device')?.trim();
        emit(this, 'xxii-network-known-peer', { endpoint, device });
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

  set selectedNode({ endpoint, parent, status, reason, review, stale }) {
    const selected = this.querySelector('#selected-node');
    const parentNode = this.querySelector('#parent-node');
    const staleNode = this.querySelector('#stale-node');
    const lines = staleLines(stale);
    staleNode.hidden = lines.length === 0;
    staleNode.textContent = lines.join('. ');
    let label = endpoint;
    if (status === 'offline') label += ' · Offline';
    if (status === 'suspended') label += ` · Synchronization paused: ${reason}`;
    if (review) {
      label += ` · Verify the replacement node key for ${review.endpoint}`;
      const input = this.querySelector('#node-form input');
      if (!input.value) input.value = review.endpoint;
    }
    selected.textContent = label;
    parentNode.hidden = !parent;
    parentNode.textContent = parent ? `Parent node ${parent}` : '';
  }

  set settings({ publicStun, forceRelay, servers }) {
    const parts = this.#parts;
    parts['public-stun'].checked = publicStun;
    parts['force-relay'].checked = forceRelay;
    parts.servers.replaceChildren(...servers.map(createIceRow));
  }
}

globalThis.customElements.define('xxii-settings-network', SettingsNetwork);
