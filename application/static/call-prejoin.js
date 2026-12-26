import { createIconButton, paintDeviceToggles } from './call-controls.js';
import { micHint, cameraHint } from './call-controls.js';
import { t } from './locale.js';
import { createSideBar } from './call-side.js';
import { createVideo, createAvatar, paintPerson } from './call-tile.js';
import { showTrack } from './call-tile.js';
import { fillDevice } from './settings-call-fields.js';
import { actionButton, emit, labeled } from './view.js';

const TAG = 'xxii-prejoin';

const field = (doc, id, label, device) => {
  const select = doc.createElement('select');
  select.id = id;
  select.dataset.device = device;
  return labeled(select, label);
};

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class Prejoin extends globalThis.HTMLElement {
    #connection = null;
    #heading = null;
    #note = null;
    #nickField = null;
    #nick = null;
    #preview = null;
    #video = null;
    #level = null;
    #micButton = null;
    #cameraButton = null;
    #camera = null;
    #mic = null;
    #speaker = null;
    #speakerField = null;
    #cameraField = null;
    #micField = null;
    #join = null;
    #shown = null;

    connectedCallback() {
      this.#mount();
      this.#listen();
      if (this.#shown) showTrack(this.#video, this.#shown);
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.#connection?.abort();
        this.#connection = null;
        showTrack(this.#video, null);
      });
    }

    prepare(title, hasNick) {
      this.#mount(title, hasNick);
    }

    set title(text) {
      if (this.#heading) this.#heading.textContent = text;
    }

    get nick() {
      const hidden = this.#nickField?.classList.contains('hidden');
      if (!this.#nick || hidden) return null;
      return this.#nick.value.trim();
    }

    setNote(text) {
      if (!this.isConnected || !this.#note) return;
      this.#note.textContent = text;
      this.#note.classList.toggle('hidden', text === '');
    }

    setLevel(level) {
      if (!this.isConnected || !this.#level) return;
      const width = Math.round(level * 100);
      this.#level.style.width = `${width}%`;
    }

    paintPreview({ track, name, color }) {
      if (!this.#preview) return;
      this.#shown = track ?? null;
      this.#preview.classList.toggle('local', true);
      paintPerson(this.#preview, track, name, color);
    }

    fillDevices(media) {
      if (!this.#camera) return;
      const names = ['camera', 'mic', 'speaker'].map((name) =>
        t(`call.prejoin.${name}`),
      );
      fillDevice(this.#camera, media.cameras, media.cameraId, names[0]);
      fillDevice(this.#mic, media.mics, media.micId, names[1]);
      fillDevice(this.#speaker, media.speakers, media.speakerId, names[2]);
      this.#speakerField.classList.toggle('hidden', !media.canSink);
    }

    setDevices(media) {
      this.#cameraField?.classList.toggle('warn', media.cameraMissing);
      this.#micField?.classList.toggle('warn', media.micMissing);
    }

    setJoin({ disabled, label }) {
      if (!this.#join) return;
      this.#join.disabled = disabled;
      this.#join.textContent = label;
    }

    paintToggles(media) {
      paintDeviceToggles(this.#micButton, this.#cameraButton, media);
    }

    #mount(title = '', hasNick = false) {
      if (this.#heading) return;
      const doc = this.ownerDocument;
      const preview = doc.createElement('div');
      preview.className = 'preview';
      const label = doc.createElement('span');
      label.className = 'preview-label';
      label.textContent = t('call.prejoin.preview');
      const level = doc.createElement('div');
      level.className = 'level';
      const bar = doc.createElement('div');
      bar.className = 'level-bar';
      level.append(bar);
      const actions = doc.createElement('div');
      actions.className = 'prejoin-actions';
      const micButton = createIconButton(
        'mic',
        'mic',
        t('call.controls.mic'),
        micHint(),
      );
      const cameraButton = createIconButton(
        'camera',
        'camera',
        t('call.controls.camera'),
        cameraHint(),
      );
      micButton.setAttribute('aria-pressed', 'true');
      cameraButton.setAttribute('aria-pressed', 'true');
      actions.append(micButton, cameraButton);
      const video = createVideo(doc);
      preview.append(video, createAvatar(doc), label, level, actions);
      const side = doc.createElement('div');
      side.className = 'prejoin-side';
      const heading = doc.createElement('p');
      heading.className = 'chat-title';
      heading.textContent = title;
      const note = doc.createElement('p');
      note.className = 'call-note hidden';
      const nick = doc.createElement('label');
      nick.className = 'call-field nick-field';
      nick.classList.toggle('hidden', hasNick);
      const caption = doc.createElement('span');
      caption.textContent = t('call.prejoin.nick');
      const input = doc.createElement('input');
      input.id = 'prejoin-nick';
      input.type = 'text';
      input.maxLength = 32;
      input.placeholder = t('call.prejoin.nick.placeholder');
      nick.append(caption, input);
      const camera = field(
        doc,
        'prejoin-camera',
        t('call.prejoin.camera'),
        'camera',
      );
      const mic = field(doc, 'prejoin-mic', t('call.prejoin.mic'), 'mic');
      const speaker = field(
        doc,
        'prejoin-speaker',
        t('call.prejoin.speaker'),
        'speaker',
      );
      speaker.classList.add('speaker-field');
      side.append(heading, note, nick, camera, mic, speaker);
      const join = actionButton('join', t('call.prejoin.join'));
      const footer = createSideBar(
        join,
        actionButton('cancel', t('call.prejoin.cancel')),
      );
      this.append(preview, side, footer);
      this.#heading = heading;
      this.#note = note;
      this.#nickField = nick;
      this.#nick = input;
      this.#preview = preview;
      this.#video = video;
      this.#level = bar;
      this.#micButton = micButton;
      this.#cameraButton = cameraButton;
      this.#camera = camera.querySelector('select');
      this.#mic = mic.querySelector('select');
      this.#speaker = speaker.querySelector('select');
      this.#speakerField = speaker;
      this.#cameraField = camera;
      this.#micField = mic;
      this.#join = join;
    }

    #listen() {
      if (this.#connection) return;
      this.#connection = new AbortController();
      this.addEventListener('change', this.#onChange, {
        signal: this.#connection.signal,
      });
    }

    #onChange = (event) => {
      const select = event.target.closest('select');
      if (!select || !this.contains(select)) return;
      const kind = select.dataset.device;
      if (!kind) return;
      emit(this, 'xxii-prejoin-device', { kind, id: select.value });
    };
  }

  registry.define(TAG, Prejoin);
};

const createPrejoin = (title, hasNick) => {
  register();
  const view = document.createElement(TAG);
  view.id = 'prejoin';
  view.prepare(title, hasNick);
  return view;
};

export { createPrejoin };
