import { createCallGrid } from './call-grid.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';

const CALL_MARKUP = `
<header class="call-topbar">
  <button type="button" class="link-btn" data-action="back"
    data-t-aria="call.back">‹</button>
  <span class="chat-title"></span>
  <span class="call-duration" aria-hidden="true"></span>
  <button type="button" class="link-btn hidden" data-action="copy-link"
    data-t="call.copyLink" data-t-aria="call.copyLink.aria"></button>
  <button type="button" class="call-recording hidden"
    data-action="record-panel" data-t-title="call.recording.options"></button>
  <span class="call-live hidden"></span>
  <span class="call-backstage" hidden data-t="call.backstage"></span>
  <button type="button" class="link-btn call-opt-out hidden"
    data-action="opt-out" aria-pressed="false" data-t="call.optOut"></button>
</header>
<p class="call-note hidden" role="status"></p>
<div class="call-prompt hidden">
  <span></span>
  <button type="button" class="link-btn" data-action="accept-unmute"
    data-t="call.unmute"></button>
</div>
`;

const TAG = 'xxii-call-view';

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CallView extends globalThis.HTMLElement {
    #title = null;
    #duration = null;
    #copy = null;
    #recording = null;
    #live = null;
    #backstage = null;
    #optOut = null;
    #note = null;
    #prompt = null;
    #promptText = null;
    #grid = null;

    connectedCallback() {
      this.#mount();
    }

    prepare(title, sharing, bar, mode = 'call') {
      this.#mount(title, sharing, bar, mode);
    }

    get preview() {
      return this.querySelector('.record-preview');
    }

    set title(text) {
      if (this.#title) this.#title.textContent = text;
    }

    setDuration(text) {
      if (!this.isConnected || !this.#duration) return;
      this.#duration.textContent = text;
    }

    setInvite(shown) {
      this.#copy.classList.toggle('hidden', !shown);
    }

    setNote(text) {
      if (!this.isConnected || !this.#note) return;
      this.#note.textContent = text;
      this.#note.classList.toggle('hidden', text === '');
    }

    setPrompt(text) {
      if (!this.isConnected || !this.#prompt) return;
      this.#promptText.textContent = text;
      this.#prompt.classList.toggle('hidden', text === '');
    }

    setBackstage(shown) {
      if (this.#backstage) this.#backstage.hidden = !shown;
    }

    setLive({ text, title }) {
      if (!this.#live) return;
      this.#live.textContent = text;
      this.#live.title = title;
      this.#live.classList.toggle('hidden', text === '');
    }

    setOthersRecording(text) {
      const note = this.#recording;
      if (!note || note.dataset.own !== undefined) return;
      note.textContent = text;
      note.classList.toggle('hidden', text === '');
    }

    paintOwnRecording(view) {
      const note = this.#recording;
      if (!note) return;
      if (view.state === 'idle') {
        if (note.dataset.own === undefined) return;
        delete note.dataset.own;
        note.textContent = '';
        note.classList.add('hidden');
        return;
      }
      const isPaused = view.state === 'paused';
      const sign = isPaused ? `${t('recording.state.paused')} ` : '';
      note.dataset.own = '';
      note.textContent = `● ${sign}${view.text}`;
      note.classList.remove('hidden');
    }

    setOptOut({ hidden, pressed, text }) {
      const button = this.#optOut;
      if (!button) return;
      button.classList.toggle('hidden', hidden);
      button.textContent = text;
      button.setAttribute('aria-pressed', `${pressed}`);
    }

    get grid() {
      return this.#grid;
    }

    retainCameras(endpoints) {
      return this.#grid.retainCameras(endpoints);
    }

    retainScreens(endpoints) {
      return this.#grid.retainScreens(endpoints);
    }

    addTile(tile) {
      this.#grid.append(tile);
    }

    tile(endpoint, slot) {
      return this.#grid.tile(endpoint, slot);
    }

    remoteTiles(self) {
      return this.#grid.remoteTiles(self);
    }

    showReaction(endpoint, text) {
      this.#grid.showReaction(endpoint, text);
    }

    paintSpeaking(levelOf) {
      this.#grid.paintSpeaking(levelOf);
    }

    paintStats(describe) {
      this.#grid.paintStats(describe);
    }

    place(result, pin) {
      this.#grid.place(result, pin);
    }

    box(inset = 8) {
      const grid = this.#grid;
      return {
        width: Math.max(0, grid.clientWidth - inset * 2),
        height: Math.max(0, grid.clientHeight - inset * 2),
      };
    }

    watchSize(callback) {
      return this.#grid.watchSize(callback);
    }

    unwatchSize() {
      this.#grid?.unwatchSize();
    }

    async enterFullscreen(endpoint, slot, notice) {
      const target = endpoint ? this.tile(endpoint, slot) : this;
      if (!target) return;
      const doc = this.ownerDocument;
      const active = doc.fullscreenElement;
      if (active === target && typeof doc.exitFullscreen === 'function') {
        try {
          await doc.exitFullscreen();
        } catch {
          notice(t('call.fullscreen.exit'));
        }
        return;
      }
      if (typeof target.requestFullscreen !== 'function') {
        notice(t('call.fullscreen.unavailable'));
        return;
      }
      try {
        await target.requestFullscreen();
      } catch {
        notice(t('call.fullscreen.enter'));
      }
    }

    #mount(title = '', sharing = null, bar = null, mode = 'call') {
      if (this.#title) return;
      const doc = this.ownerDocument;
      const template = doc.createElement('template');
      template.innerHTML = CALL_MARKUP;
      const fragment = template.content;
      fill(fragment);
      const topbar = fragment.querySelector('.call-topbar');
      if (sharing) topbar.append(sharing);
      const grid = createCallGrid();
      if (mode === 'capture') {
        const preview = doc.createElement('div');
        preview.className = 'record-preview';
        grid.append(preview);
      }
      fragment.append(grid);
      if (bar) fragment.append(bar);
      this.#title = fragment.querySelector('.chat-title');
      this.#title.textContent = title;
      this.#duration = fragment.querySelector('.call-duration');
      this.#copy = topbar.querySelector('[data-action="copy-link"]');
      this.#recording = fragment.querySelector('.call-recording');
      this.#live = fragment.querySelector('.call-live');
      this.#backstage = fragment.querySelector('.call-backstage');
      this.#optOut = fragment.querySelector('.call-opt-out');
      this.#note = fragment.querySelector('.call-note');
      this.#prompt = fragment.querySelector('.call-prompt');
      this.#promptText = this.#prompt.querySelector('span');
      this.#grid = grid;
      this.append(fragment);
    }
  }

  registry.define(TAG, CallView);
};

const createCallScreen = (title, sharing, bar, mode = 'call') => {
  register();
  const view = document.createElement(TAG);
  if (mode === 'call') view.id = 'call-view';
  view.dataset.mode = mode;
  view.prepare(title, sharing, bar, mode);
  return view;
};

export { createCallScreen };
