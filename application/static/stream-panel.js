import { createButton } from './record-panel.js';
import { NAME_LENGTH, MIN_BITRATE, MAX_BITRATE } from './whip.js';
import { t } from './locale.js';
import { labeled } from './view.js';

const MBPS = 1000000;

const createField = (name, label, type, attributes = {}) => {
  const control = document.createElement('input');
  control.dataset.stream = name;
  control.type = type;
  Object.assign(control, attributes);
  return labeled(control, t(label));
};

const createAction = (name, label, id = '') => {
  const button = createButton(name, t(label));
  delete button.dataset.action;
  button.dataset.streamAction = name;
  if (id) button.dataset.id = id;
  return button;
};

const createEditor = () => {
  const box = document.createElement('div');
  box.className = 'stream-editor';
  box.dataset.streamEditor = '';
  box.hidden = true;
  const actions = document.createElement('div');
  actions.className = 'record-actions';
  actions.append(
    createAction('save-destination', 'stream.save'),
    createAction('cancel-destination', 'stream.cancel'),
  );
  box.append(
    createField('name', 'stream.name', 'text', {
      maxLength: NAME_LENGTH,
    }),
    createField('url', 'stream.url', 'url'),
    createField('token', 'stream.token', 'password', { autocomplete: 'off' }),
    createField('bitrate', 'stream.bitrate', 'number', {
      min: MIN_BITRATE / MBPS,
      max: MAX_BITRATE / MBPS,
      step: 0.5,
    }),
    actions,
  );
  return box;
};

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

const createDestinationRow = (destination) => {
  const { id, name, url, enabled } = destination;
  const row = document.createElement('li');
  row.dataset.id = id;
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = enabled;
  check.dataset.stream = 'enabled';
  check.dataset.id = id;
  const label = labeled(check, name);
  const host = document.createElement('span');
  host.className = 'stream-host';
  host.textContent = hostOf(url);
  const status = document.createElement('span');
  status.className = 'stream-status';
  const edit = createAction('edit-destination', 'stream.edit', id);
  edit.setAttribute('aria-label', t('stream.editAria', { name }));
  const remove = createAction('delete-destination', 'stream.delete', id);
  remove.setAttribute('aria-label', t('stream.deleteAria', { name }));
  row.append(label, host, status, edit, remove);
  return row;
};

const fillEditor = (editor, destination) => {
  const values = {
    name: destination.name,
    url: destination.url,
    token: destination.token,
    bitrate: destination.bitrate / MBPS,
  };
  for (const name in values) {
    const value = values[name];
    editor.querySelector(`[data-stream="${name}"]`).value = value;
  }
};

const readEditor = (editor) => {
  const value = (name) => editor.querySelector(`[data-stream="${name}"]`).value;
  const bitrate = Math.round(Number(value('bitrate')) * MBPS);
  return {
    name: value('name'),
    url: value('url').trim(),
    token: value('token'),
    bitrate,
  };
};

const createDestinationBox = () => {
  const box = document.createElement('fieldset');
  box.className = 'studio-options';
  box.dataset.studioSection = 'destinations';
  const legend = document.createElement('legend');
  legend.textContent = t('stream.destinations');
  const list = document.createElement('ul');
  list.className = 'call-roster';
  list.dataset.streamList = '';
  const note = document.createElement('p');
  note.className = 'call-note stream-note';
  note.setAttribute('role', 'status');
  box.append(
    legend,
    list,
    createAction('add-destination', 'stream.add'),
    createEditor(),
    note,
  );
  return box;
};

const TAG = 'xxii-stream-destinations';

const registerDestinations = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class StreamDestinations extends globalThis.HTMLElement {
    #list = null;
    #editor = null;
    #note = null;
    #shown = null;
    #key = '';

    connectedCallback() {
      this.#mount();
    }

    readDraft() {
      this.#mount();
      return readEditor(this.#editor);
    }

    paint({ destinations, status, isActive, draft, note }) {
      this.#mount();
      const key = JSON.stringify(
        destinations.map(({ id, name, url }) => [id, name, url]),
      );
      if (this.#key !== key) {
        this.#key = key;
        const rows = destinations.map(createDestinationRow);
        this.#list.replaceChildren(...rows);
      }
      for (const row of this.#list.children) {
        const destination = destinations.find(
          (item) => item.id === row.dataset.id,
        );
        if (!destination) continue;
        const check = row.querySelector('[data-stream="enabled"]');
        check.checked = destination.enabled;
        check.disabled = isActive;
        for (const button of row.querySelectorAll('button')) {
          button.disabled = isActive;
        }
        const text = status(destination.id);
        const label = row.querySelector('.stream-status');
        if (label.textContent !== text) label.textContent = text;
      }
      this.#editor.hidden = !draft;
      if (!draft) {
        this.#shown = null;
      } else if (this.#shown !== draft) {
        this.#shown = draft;
        fillEditor(this.#editor, draft);
      }
      this.#note.textContent = note;
      this.#note.hidden = note === '';
    }

    #mount() {
      if (this.#list) return;
      const box = createDestinationBox();
      this.append(box);
      this.#list = box.querySelector('[data-stream-list]');
      this.#editor = box.querySelector('[data-stream-editor]');
      this.#note = box.querySelector('.stream-note');
    }
  }

  registry.define(TAG, StreamDestinations);
};

const createDestinationControls = () => {
  registerDestinations();
  return document.createElement(TAG);
};

export { createDestinationControls, createDestinationRow, createEditor };
export { fillEditor, readEditor };
