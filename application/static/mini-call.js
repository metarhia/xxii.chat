import { createIconButton, paintDeviceToggles } from './call-controls.js';
import { MIC_HINT, CAMERA_HINT } from './call-controls.js';
import { createVideo, createAvatar, paintPerson } from './call-tile.js';
import { showTrack, paintSpeaking, floatReaction } from './call-tile.js';
import { clearReactions, textButton } from './call-tile.js';

const TAG = 'xxii-mini-call';

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class MiniCall extends globalThis.HTMLElement {
    #video = null;
    #shown = null;
    #sound = null;
    #mic = null;
    #camera = null;
    #reactions = new Set();

    connectedCallback() {
      this.#mount();
      if (this.#shown) showTrack(this.#video, this.#shown);
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        showTrack(this.#video, null);
        clearReactions(this, this.#reactions);
      });
    }

    prepare() {
      this.#mount();
    }

    get endpoint() {
      return this.dataset.endpoint ?? '';
    }

    paint({ endpoint, local, track, name, color, speaking, level }) {
      this.dataset.endpoint = endpoint;
      this.dataset.slot = 'camera';
      this.classList.toggle('local', local);
      this.#shown = track ?? null;
      paintPerson(this, track, name, color);
      this.setSpeaking(speaking, level);
    }

    setSpeaking(speaking, level) {
      paintSpeaking(this, speaking, level);
    }

    paintToggles(media) {
      paintDeviceToggles(this.#mic, this.#camera, media);
    }

    setSoundBlocked(blocked) {
      this.#sound?.classList.toggle('hidden', !blocked);
    }

    showReaction(text) {
      floatReaction(this, this.#reactions, text);
    }

    conceal(hidden) {
      this.classList.toggle('hidden', hidden);
    }

    #mount() {
      if (this.#video) return;
      const doc = this.ownerDocument;
      const controls = doc.createElement('div');
      controls.className = 'mini-controls';
      const mic = createIconButton('mic', 'mic', 'Microphone', MIC_HINT);
      const camera = createIconButton(
        'camera',
        'camera',
        'Camera',
        CAMERA_HINT,
      );
      controls.append(
        mic,
        camera,
        createIconButton('leave', 'leave', 'Leave call', 'Leave'),
        createIconButton('expand', 'expand', 'Expand the call', 'Expand'),
        textButton(doc, 'enable-sound', 'enable sound'),
      );
      const video = createVideo(doc);
      this.append(video, createAvatar(doc), controls);
      this.#video = video;
      this.#mic = mic;
      this.#camera = camera;
      this.#sound = controls.querySelector('[data-action="enable-sound"]');
    }
  }

  registry.define(TAG, MiniCall);
};

const createMini = () => {
  register();
  const tile = document.createElement(TAG);
  tile.id = 'mini-call';
  tile.prepare();
  return tile;
};

export { createMini };
