import { createIconButton, paintDeviceToggles } from './call-controls.js';
import { paintReaction, reactHint } from './call-controls.js';
import { micHint, cameraHint } from './call-controls.js';
import { t } from './locale.js';
import { createVideo, createAvatar, paintPerson } from './call-tile.js';
import { showTrack, paintSpeaking, floatReaction } from './call-tile.js';
import { clearReactions, textButton } from './call-tile.js';

const TAG = 'xxii-pip-call';

const icon = (doc, action, glyph, name, hint) =>
  createIconButton(action, glyph, name, hint, doc);

const pipControls = (doc) => {
  const name = doc.createElement('span');
  name.className = 'pip-name';
  const controls = doc.createElement('div');
  controls.className = 'pip-controls';
  const back = t('call.pip.back');
  const react = icon(
    doc,
    'reactions',
    'react',
    t('call.pip.reactions'),
    reactHint(),
  );
  react.setAttribute('aria-haspopup', 'menu');
  react.setAttribute('aria-expanded', 'false');
  const mic = icon(doc, 'mic', 'mic', t('call.mini.mic'), micHint());
  const camera = icon(
    doc,
    'camera',
    'camera',
    t('call.mini.camera'),
    cameraHint(),
  );
  const sound = textButton(doc, 'enable-sound', t('call.mini.sound'));
  controls.append(
    icon(doc, 'pip-back', 'back', back, back),
    mic,
    camera,
    react,
    icon(
      doc,
      'leave',
      'leave',
      t('call.mini.leave'),
      t('call.mini.leave.hint'),
    ),
    sound,
  );
  return { nodes: [name, controls], name, mic, camera, react, sound };
};

const pipClass = (Base, controlsOf = pipControls) =>
  class extends Base {
    #video = null;
    #shown = null;
    #name = null;
    #sound = null;
    #mic = null;
    #camera = null;
    #react = null;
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

    paint({ endpoint, local, track, name, color, label, speaking, level }) {
      this.dataset.endpoint = endpoint;
      this.dataset.slot = 'camera';
      this.classList.toggle('local', local);
      this.#shown = track ?? null;
      paintPerson(this, track, name, color);
      if (this.#name) this.#name.textContent = label;
      this.setSpeaking(speaking, level);
    }

    setSpeaking(speaking, level) {
      paintSpeaking(this, speaking, level);
    }

    paintToggles(media, raised) {
      paintDeviceToggles(this.#mic, this.#camera, media);
      if (this.#react) paintReaction(this.#react, raised === true);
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
      const parts = controlsOf(doc);
      const video = createVideo(doc);
      this.append(video, createAvatar(doc), ...parts.nodes);
      this.#video = video;
      this.#name = parts.name ?? null;
      this.#mic = parts.mic;
      this.#camera = parts.camera;
      this.#react = parts.react ?? null;
      this.#sound = parts.sound;
    }
  };

const createPip = (doc = document) => {
  const view = doc.defaultView;
  const registry = view.customElements;
  if (registry && !registry.get(TAG)) {
    registry.define(TAG, pipClass(view.HTMLElement));
  }
  const root = doc.createElement(TAG);
  root.id = 'pip-call';
  return root;
};

export { createPip, pipClass };
