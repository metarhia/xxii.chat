import { colorOf, initialsOf } from './avatar.js';
import { avatarOf, showPhoto } from './avatar.js';
import { createIcon } from './icons.js';
import { plural } from './view.js';

const NO_NICK = 'set your nick';
const STATUS_OF = { server: 'online', p2p: 'away', offline: 'offline' };
const WORDS = { server: 'online', p2p: 'peers only', offline: 'offline' };

const template = document.createElement('template');
template.innerHTML = `
  <div id="profile-main" class="profile-main" title="offline">
    <span id="profile-avatar" class="profile-avatar" aria-hidden="true">?</span>
    <span class="profile-text">
      <span id="profile-nick" class="profile-nick muted">set your nick</span>
      <span class="profile-status">
        <span id="profile-dot" class="dot" data-status="offline"
          role="img" aria-label="offline"></span>
        <span id="profile-state">offline</span>
      </span>
    </span>
  </div>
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

const lineOf = ({ link, isLeader, peers }) => {
  const word = WORDS[link] ?? WORDS.offline;
  if (word === WORDS.offline) return word;
  const how = isLeader ? word : 'via leader tab';
  return `${how} · ${plural(peers, 'peer', 'peers')}`;
};

const paintAvatar = (avatar, photo, nick, peer) => {
  if (!showPhoto(avatar, photo)) avatar.textContent = initialsOf(nick);
  avatar.style.background = colorOf(peer);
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
    const byId = (id) => this.querySelector(`#${id}`);
    this.#main = byId('profile-main');
    this.#avatar = byId('profile-avatar');
    this.#nick = byId('profile-nick');
    this.#dot = byId('profile-dot');
    this.#state = byId('profile-state');
    this.#gear = byId('settings-btn');
    this.#recordings = byId('recordings-btn');
    this.#version = byId('profile-version');
    this.#update = byId('settings-dot');
    this.#recordings.prepend(createIcon('recordings', this.ownerDocument));
    this.#gear.prepend(createIcon('settings', this.ownerDocument));
  }

  #click = ({ target }) => {
    const button = target.closest('[data-profile-action]');
    if (!button) return;
    const type = `xxii-profile-${button.dataset.profileAction}`;
    this.dispatchEvent(new globalThis.CustomEvent(type, { bubbles: true }));
  };

  paint({
    nick = '',
    photo = '',
    peer = '',
    link = 'offline',
    isLeader = true,
    text = '',
  }) {
    const name = nick.trim();
    paintAvatar(this.#avatar, photo, name, peer);
    this.#nick.textContent = name || NO_NICK;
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

class ProfilePhoto {
  #preview = null;
  #remove = null;

  constructor(root, setAvatar) {
    this.#preview = root.querySelector('#profile-preview');
    this.#remove = root.querySelector('#profile-photo-remove');
    const choose = root.querySelector('#profile-photo-choose');
    const file = root.querySelector('#profile-photo-input');
    const status = root.querySelector('#profile-photo-status');
    choose.onclick = () => file.click();
    file.onchange = async () => {
      const photo = file.files[0];
      file.value = '';
      if (!photo || choose.disabled) return;
      choose.disabled = this.#remove.disabled = true;
      status.textContent = 'Preparing photo…';
      try {
        setAvatar(await avatarOf(photo));
        status.textContent = 'Profile photo saved.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        choose.disabled = this.#remove.disabled = false;
      }
    };
    this.#remove.onclick = () => {
      try {
        setAvatar('');
        status.textContent = 'Profile photo removed.';
        choose.focus();
      } catch (error) {
        status.textContent = error.message;
      }
    };
  }

  paint({ nick = '', photo = '', peer = '' }) {
    paintAvatar(this.#preview, photo, nick.trim(), peer);
    this.#remove.hidden = !photo;
  }
}

globalThis.customElements.define('xxii-profile-row', ProfileRow);

export { ProfilePhoto, lineOf };
