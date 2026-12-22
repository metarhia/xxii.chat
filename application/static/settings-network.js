import { t } from './locale.js';
import { fill } from './locale-view.js';
import { element, emit } from './view.js';
import { staleLines } from './stale-notice.js';

const markup = `
<h3 class="settings-group" data-t="settings.network.node.group"></h3>
<div class="network-panel">
  <div class="row">
    <span class="row-label" id="selected-node"></span>
    <span class="row-note" id="stale-node" role="status" hidden></span>
  </div>
  <form id="node-form" class="ice-form">
    <input name="endpoint" type="url" data-t-aria="settings.network.node.aria"
      data-t-placeholder="settings.network.node.placeholder"
      autocomplete="off" required />
    <button class="link-btn" type="submit"
      data-t="settings.network.node.switch"></button>
  </form>
</div>
<h3 class="settings-group" data-t="settings.network.privacy.group"></h3>
<label class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.network.stun"></span>
    <span class="row-note" data-t="settings.network.stun.note"></span>
  </span>
  <input id="ice-public-stun" type="checkbox" role="switch" />
</label>
<label class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.network.relay"></span>
    <span class="row-note" data-t="settings.network.relay.note"></span>
  </span>
  <input id="ice-force-relay" type="checkbox" role="switch" />
</label>
<form id="ice-form">
  <header>
    <h3 class="settings-group" data-t="settings.network.servers.group"></h3>
    <button id="ice-add" class="link-btn" type="submit"
      data-t="settings.network.servers.add"></button>
  </header>
  <div class="network-panel">
    <div class="ice-form">
      <input id="ice-url" type="text"
        data-t-placeholder="settings.network.url.placeholder"
        autocomplete="off" spellcheck="false" />
      <input id="ice-username" type="text"
        data-t-placeholder="settings.network.username.placeholder"
        autocomplete="off" />
      <input id="ice-credential" type="text"
        data-t-placeholder="settings.network.credential.placeholder"
        autocomplete="off" />
    </div>
    <ul id="ice-servers" class="list"></ul>
  </div>
</form>
`;

const nodeLabel = ({ endpoint, status, reason, review }) => {
  const offline = status === 'offline';
  const paused = status === 'suspended';
  const params = { endpoint, reason, replacement: review?.endpoint };
  if (offline && paused && review) {
    return t('settings.network.node.offline.paused.review', params);
  }
  if (offline && paused) {
    return t('settings.network.node.offline.paused', params);
  }
  if (offline && review) {
    return t('settings.network.node.offline.review', params);
  }
  if (paused && review) {
    return t('settings.network.node.paused.review', params);
  }
  if (offline) return t('settings.network.node.offline', params);
  if (paused) return t('settings.network.node.paused', params);
  if (review) return t('settings.network.node.review', params);
  return endpoint;
};

const createIceRow = (server, index) => {
  const row = element('li', 'ice-server');
  const url = element('span', '', server.url);
  url.setAttribute('translate', 'no');
  const remove = element('button', 'link-btn', t('settings.network.remove'));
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
      fill(this);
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

  set selectedNode({ endpoint, status, reason, review, stale }) {
    const selected = this.querySelector('#selected-node');
    const staleNode = this.querySelector('#stale-node');
    const lines = staleLines(stale);
    staleNode.hidden = lines.length === 0;
    staleNode.textContent = lines.join('. ');
    selected.textContent = nodeLabel({ endpoint, status, reason, review });
    if (review) {
      const input = this.querySelector('#node-form input');
      if (!input.value) input.value = review.endpoint;
    }
  }

  set settings({ publicStun, forceRelay, servers }) {
    const parts = this.#parts;
    parts['public-stun'].checked = publicStun;
    parts['force-relay'].checked = forceRelay;
    parts.servers.replaceChildren(...servers.map(createIceRow));
  }
}

globalThis.customElements.define('xxii-settings-network', SettingsNetwork);
