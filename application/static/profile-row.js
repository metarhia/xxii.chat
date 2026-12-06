import { userName } from './names.js';
import { emit } from './view.js';
import { colorOf, initialsOf } from './avatar.js';
import { showPhoto } from './avatar.js';
import { createIcon } from './icons.js';
import { plural } from './view.js';

const NO_NICK = 'set your nick';
const STATUS_OF = { server: 'online', p2p: 'away', offline: 'offline' };
const WORDS = { server: 'online', p2p: 'peers only', offline: 'offline' };

const template = document.createElement('template');
template.innerHTML = `
  <button id="profile-main" class="profile-main" type="button"
    data-profile-action="profile" title="offline">
    <span id="profile-avatar" class="profile-avatar" aria-hidden="true">?</span>
    <span class="profile-text">
      <span id="profile-nick" class="profile-nick muted">set your nick</span>
      <span class="profile-status">
        <span id="profile-dot" class="dot" data-status="offline"
          role="img" aria-label="offline">⏺</span>
        <span id="profile-state">offline</span>
      </span>
    </span>
  </button>
  <button id="recordings-btn" class="icon-btn" type="button"
    data-profile-action="recordings" title="Recordings"
    aria-label="Recordings"></button>
  <button id="settings-btn" class="icon-btn" type="button"
    data-profile-action="settings" title="Settings" aria-label="Settings">
    <span id="settings-dot" class="update-dot" hidden>•</span>
  </button>
  <button id="profile-version" class="link-btn profile-version" type="button"
    data-profile-action="version" hidden></button>
`;

const statusOf = (link) => STATUS_OF[link] ?? 'offline';

const statusWord = ({ link, isLeader }) => {
  const word = WORDS[link] ?? WORDS.offline;
  if (word === WORDS.offline || isLeader) return word;
  return 'via leader tab';
};

const lineOf = ({ link, isLeader, peers }) => {
  const status = statusWord({ link, isLeader });
  if (status === WORDS.offline) return status;
  return `${status} · ${plural(peers, 'peer', 'peers')}`;
};

const paintAvatar = (avatar, photo, nick, personId) => {
  if (!showPhoto(avatar, photo)) avatar.textContent = initialsOf(nick);
  avatar.style.background = colorOf(personId);
};

class ProfileRow extends globalThis.HTMLElement {
  #main = null;
  #avatar = null;
  #nick = null;
  #dot = null;
  #state = null;
  #info = { link: 'offline', isLeader: true, peers: 0 };
  #gear = null;
  #recordings = null;
  #version = null;
  #update = null;

  connectedCallback() {
    if (!this.#main) this.#mount();
    this.addEventListener('click', this.#click);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    this.#main = this.querySelector('#profile-main');
    this.#avatar = this.querySelector('#profile-avatar');
    this.#nick = this.querySelector('#profile-nick');
    this.#dot = this.querySelector('#profile-dot');
    this.#state = this.querySelector('#profile-state');
    this.#gear = this.querySelector('#settings-btn');
    this.#recordings = this.querySelector('#recordings-btn');
    this.#version = this.querySelector('#profile-version');
    this.#update = this.querySelector('#settings-dot');
    this.#recordings.prepend(createIcon('recordings', this.ownerDocument));
    this.#gear.prepend(createIcon('settings', this.ownerDocument));
  }

  #click = ({ target }) => {
    const button = target.closest('[data-profile-action]');
    if (!button) return;
    const type = `xxii-profile-${button.dataset.profileAction}`;
    emit(this, type);
  };

  paint({
    nick = '',
    photo = '',
    personId = '',
    link = 'offline',
    isLeader = true,
    text = '',
  }) {
    const name = nick.trim();
    paintAvatar(this.#avatar, photo, name, personId);
    this.#nick.textContent = userName(name) || NO_NICK;
    this.#nick.classList.toggle('muted', name === '');
    this.#dot.dataset.status = statusOf(link);
    this.#main.title = text;
    this.#dot.setAttribute('aria-label', text);
    this.#info = { ...this.#info, link, isLeader };
    this.#paintLine();
  }

  countPeers(peers) {
    this.#info = { ...this.#info, peers };
    this.#paintLine();
  }

  #paintLine() {
    this.#state.textContent = lineOf(this.#info);
  }

  paintSettings(isOpen) {
    this.#gear.classList.toggle('active', isOpen);
    this.#gear.setAttribute('aria-pressed', String(isOpen));
  }

  paintRecordings(isOpen, isRecording) {
    this.#recordings.classList.toggle('active', isOpen);
    this.#recordings.classList.toggle('recording', isRecording);
  }

  setVersionBusy(isBusy) {
    this.#version.disabled = isBusy;
  }

  paintVersion({ version, next }) {
    this.#update.hidden = !next;
    const gearLabel = next ? 'Settings, update ready' : 'Settings';
    this.#gear.setAttribute('aria-label', gearLabel);
    const control = this.#version;
    control.hidden = !version;
    control.textContent = next ? `v${next} ↑` : `v${version}`;
    control.classList.toggle('ready', Boolean(next));
    const label = next
      ? `Restart to update to version ${next}`
      : `Version ${version}. Check for updates`;
    control.title = label;
    control.setAttribute('aria-label', label);
  }
}

globalThis.customElements.define('xxii-profile-row', ProfileRow);

export { paintAvatar, lineOf, statusWord };
