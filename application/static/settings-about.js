import { bare, t, timeOf } from './locale.js';
import { fill } from './locale-view.js';

const MAX_LINES = 500;
const STANDALONE = '(display-mode: standalone)';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group" data-t="settings.about.app.group"></h3>
  <div class="row">
    <span class="row-text">
      <span class="row-label"
        >xxii.chat <span id="version-text" translate="no">v…</span></span
      >
      <span id="version-state" class="row-note" role="status"
        data-t="settings.about.version.unknown"></span>
    </span>
    <span class="row-field about-actions">
      <button id="version-btn" class="link-btn" type="button"
        data-t="settings.about.version.check">
      </button>
      <button id="install-btn" class="link-btn hidden" type="button"
        data-t="settings.about.install">
      </button>
      <span id="install-state" class="row-note" hidden></span>
    </span>
  </div>
  <h3 class="settings-group" data-t="settings.about.connection.group"></h3>
  <div class="row">
    <span class="row-label" data-t="settings.about.server"></span>
    <span id="connection-status" class="status offline"
      data-t="settings.about.offline"></span>
  </div>
  <div class="row">
    <span class="row-label" data-t="settings.about.protection"></span>
    <span id="protection-status" class="row-value"></span>
  </div>
  <div class="row">
    <span class="row-label" data-t="settings.about.mesh"></span>
    <span id="mesh-status" class="row-value"></span>
  </div>
  <div class="row">
    <span class="row-label" data-t="settings.about.tab"></span>
    <span id="tab-role" class="row-value"></span>
  </div>
  <div class="row">
    <span class="row-label" data-t="settings.about.peers"></span>
    <span id="peers-linked" class="row-value"></span>
  </div>
  <h3 class="settings-group" data-t="settings.about.diagnostics.group"></h3>
  <div class="row">
    <span class="row-text">
      <span class="row-label" data-t="settings.about.log"></span>
      <span class="row-note" data-t="settings.about.log.note"></span>
    </span>
    <span class="row-field">
      <button id="log-copy" class="link-btn" type="button"
        data-t="settings.about.log.copy">
      </button>
      <button id="clear-log-btn" class="link-btn" type="button"
        data-t="settings.about.log.clear">
      </button>
    </span>
  </div>
  <pre id="output" class="log"></pre>
`;

const versionTextOf = ({ version }) => (version ? `v${version}` : 'v…');

const stateTextOf = ({ next, checkedAt }) => {
  if (next) return t('settings.about.version.ready', { version: next });
  if (!checkedAt) return t('settings.about.version.auto');
  return t('settings.about.version.checked', { time: timeOf(checkedAt) });
};

const meshTextOf = ({ online, leader, linked }) => {
  if (!online) return t('settings.about.mesh.offline');
  if (!leader) return t('settings.about.mesh.leader');
  return t('settings.about.mesh.linked', { count: linked });
};

const linkOf = ({ connected, linked }) => {
  if (connected) return 'server';
  return linked > 0 ? 'p2p' : 'offline';
};

const WORDS = {
  server: 'settings.about.link.online',
  p2p: 'settings.about.link.peers',
  offline: 'settings.about.link.offline',
};

const summaryOf = (info) => {
  const link = linkOf(info);
  if (!info.online) {
    if (link === 'server') return t('settings.about.summary.offline.online');
    if (link === 'p2p') return t('settings.about.summary.offline.peers');
    return t('settings.about.summary.offline.offline');
  }
  const role = info.leader ? 'mesh' : 'follower';
  let head = 'offline';
  if (link === 'server') head = 'online';
  else if (link === 'p2p') head = 'peers';
  return t(`settings.about.summary.${head}.${role}`, { count: info.linked });
};

const isStandalone = () => globalThis.matchMedia?.(STANDALONE).matches === true;

const serialize = (value) =>
  typeof value === 'object' ? JSON.stringify(value, null, 2) : value;

class AboutPage extends globalThis.HTMLElement {
  #output = null;
  #listeners = null;

  connectedCallback() {
    if (!this.#output) this.#mount();
    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    const onClick = (button, action) => {
      button.addEventListener('click', action, { signal });
    };
    onClick(this.action, () =>
      this.dispatchEvent(new Event('xxii-about-version')),
    );
    onClick(this.install, () =>
      this.dispatchEvent(new Event('xxii-about-install')),
    );
    onClick(this.querySelector('#clear-log-btn'), () => this.clear());
    onClick(this.querySelector('#log-copy'), () => {
      const detail = bare(this.#output.textContent);
      this.dispatchEvent(new CustomEvent('xxii-about-copy-log', { detail }));
    });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    fill(this);
    this.version = this.querySelector('#version-text');
    this.state = this.querySelector('#version-state');
    this.action = this.querySelector('#version-btn');
    this.install = this.querySelector('#install-btn');
    this.installState = this.querySelector('#install-state');
    this.server = this.querySelector('#connection-status');
    this.protection = this.querySelector('#protection-status');
    this.mesh = this.querySelector('#mesh-status');
    this.tab = this.querySelector('#tab-role');
    this.peers = this.querySelector('#peers-linked');
    this.#output = this.querySelector('#output');
  }

  log(...args) {
    const lines = args.map(serialize);
    const timestamp = new Date().toISOString();
    const output = this.#output;
    output.append(`[${timestamp}] ${lines.join(' ')}\n`);
    while (output.childNodes.length > MAX_LINES) output.firstChild.remove();
    output.scrollTop = output.scrollHeight;
  }

  clear() {
    this.#output.textContent = '';
  }

  paint(info) {
    this.version.textContent = versionTextOf(info);
    this.state.textContent = stateTextOf(info);
    this.action.textContent = info.next
      ? t('settings.about.version.restart')
      : t('settings.about.version.check');
    this.action.disabled = Boolean(info.isCheckingVersion);
    const link = linkOf(info);
    this.server.textContent = t(WORDS[link]);
    this.server.className = `status ${link}`;
    this.protection.textContent = info.protection;
    this.mesh.textContent = meshTextOf(info);
    this.tab.textContent = info.leader
      ? t('settings.about.role.mesh')
      : t('settings.about.role.follower');
    this.peers.textContent = t('settings.about.peers.count', {
      count: info.linked,
    });
    const installed = isStandalone();
    this.install.classList.toggle('hidden', !info.canInstall);
    this.installState.textContent = installed
      ? t('settings.about.installed')
      : '';
    this.installState.hidden = !installed;
  }
}

globalThis.customElements.define('xxii-settings-about', AboutPage);

export { linkOf, summaryOf };
