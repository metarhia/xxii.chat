import { timeOf, plural } from './view.js';

const MAX_LINES = 500;
const STANDALONE = '(display-mode: standalone)';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group">APP</h3>
  <div class="row">
    <span class="row-text">
      <span class="row-label"
        >xxii.chat <span id="version-text">v…</span></span
      >
      <span id="version-state" class="row-note" role="status"
        >Version unknown</span
      >
    </span>
    <span class="row-field about-actions">
      <button id="version-btn" class="link-btn" type="button">
        check now
      </button>
      <button id="install-btn" class="link-btn hidden" type="button">
        install app
      </button>
      <span id="install-state" class="row-note" hidden></span>
    </span>
  </div>
  <h3 class="settings-group">CONNECTION</h3>
  <div class="row">
    <span class="row-label">Server</span>
    <span id="connection-status" class="status offline"
      >offline</span
    >
  </div>
  <div class="row">
    <span class="row-label">Protection</span>
    <span id="protection-status" class="row-value"></span>
  </div>
  <div class="row">
    <span class="row-label">Mesh</span>
    <span id="mesh-status" class="row-value"></span>
  </div>
  <div class="row">
    <span class="row-label">This tab</span>
    <span id="tab-role" class="row-value"></span>
  </div>
  <div class="row">
    <span class="row-label">Peers</span>
    <span id="peers-linked" class="row-value"></span>
  </div>
  <h3 class="settings-group">DIAGNOSTICS</h3>
  <div class="row">
    <span class="row-text">
      <span class="row-label">Log</span>
      <span class="row-note"
        >Events of this tab, kept until it closes</span
      >
    </span>
    <span class="row-field">
      <button id="log-copy" class="link-btn" type="button">
        copy
      </button>
      <button id="clear-log-btn" class="link-btn" type="button">
        clear
      </button>
    </span>
  </div>
  <pre id="output" class="log"></pre>
`;

const versionTextOf = ({ version }) => (version ? `v${version}` : 'v…');

const stateTextOf = ({ next, checkedAt }) => {
  if (next) return `Version ${next} is ready`;
  if (!checkedAt) return 'Updates install automatically';
  return `Up to date · checked ${timeOf(checkedAt)}`;
};

const meshTextOf = ({ online, leader, linked }) => {
  if (!online) return 'network offline';
  return leader ? `rtc: ${linked} linked` : 'rtc: via leader tab';
};

const linkOf = ({ connected, linked }) => {
  if (connected) return 'server';
  return linked > 0 ? 'p2p' : 'offline';
};

const WORDS = { server: 'online', p2p: 'peers only', offline: 'offline' };

const summaryOf = (info) => {
  const word = WORDS[linkOf(info)];
  if (!info.online) return `${word} · network offline`;
  const role = info.leader ? 'mesh tab' : 'follower tab';
  return `${word} · ${role} · ${plural(info.linked, 'peer', 'peers')}`;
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
      const detail = this.#output.textContent;
      this.dispatchEvent(new CustomEvent('xxii-about-copy-log', { detail }));
    });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
  }

  #mount() {
    this.append(template.content.cloneNode(true));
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
    this.action.textContent = info.next ? 'restart now' : 'check now';
    this.action.disabled = Boolean(info.isCheckingVersion);
    const link = linkOf(info);
    this.server.textContent = WORDS[link];
    this.server.className = `status ${link}`;
    this.protection.textContent = info.protection;
    this.mesh.textContent = meshTextOf(info);
    this.tab.textContent = info.leader ? 'mesh tab' : 'follower tab';
    this.peers.textContent = plural(info.linked, 'peer', 'peers');
    const installed = isStandalone();
    this.install.classList.toggle('hidden', !info.canInstall);
    this.installState.textContent = installed ? 'Installed' : '';
    this.installState.hidden = !installed;
  }
}

globalThis.customElements.define('xxii-settings-about', AboutPage);

export { linkOf, summaryOf };
