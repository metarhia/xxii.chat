import { generateUUID } from './metautil.js';
import { STORAGE_KEY, DESTINATIONS_EVENT, limitText } from './whip.js';
import { MAX_ENABLED, DEFAULT_BITRATE } from './whip.js';
import { problemOf, destinationOf } from './whip.js';
import {
  readDestinations,
  sameDestinations,
  saveDestinations,
} from './whip.js';
import { createDestinationRow, createEditor } from './stream-panel.js';
import { fillEditor, readEditor } from './stream-panel.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { element as create } from './view.js';
import { PREFERENCES_RESET } from './preferences.js';

const template = document.createElement('template');
template.innerHTML = `
  <h3 class="settings-group" data-t="settings.streaming.group"></h3>
  <p class="settings-note" data-t="settings.streaming.note"></p>
  <div id="settings-streaming" class="settings-streaming"></div>
`;

const createButton = (action, text) => {
  const button = create('button', 'link-btn', text);
  button.type = 'button';
  button.dataset.streamAction = action;
  return button;
};

const lower = (root) => {
  for (const button of root.querySelectorAll('button')) {
    button.textContent = button.textContent.toLowerCase();
  }
};

class StreamingPage extends globalThis.HTMLElement {
  #draft = null;
  #shown = null;
  #notice = '';
  #list = null;
  #empty = null;
  #add = null;
  #editor = null;
  #note = null;
  #token = null;
  #reveal = null;
  #destinations = null;
  #key = '';

  get isEditing() {
    return this.#draft !== null;
  }

  connectedCallback() {
    if (!this.#list) this.#mount();
    this.addEventListener('click', this.#click);
    this.addEventListener('change', this.#change);
    window.addEventListener(DESTINATIONS_EVENT, this.#reload);
    window.addEventListener('storage', this.#onStorage);
    window.addEventListener(PREFERENCES_RESET, this.#reset);
    this.#reload();
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    this.removeEventListener('change', this.#change);
    window.removeEventListener(DESTINATIONS_EVENT, this.#reload);
    window.removeEventListener('storage', this.#onStorage);
    window.removeEventListener(PREFERENCES_RESET, this.#reset);
  }

  #mount() {
    this.append(template.content.cloneNode(true));
    fill(this);
    const box = this.querySelector('#settings-streaming');
    this.#list = create('ul', 'call-roster');
    this.#empty = create('p', 'settings-note', t('settings.streaming.empty'));
    this.#add = createButton('add-destination', t('settings.streaming.add'));
    this.#editor = createEditor();
    this.#note = create('p', 'settings-note');
    this.#note.setAttribute('role', 'status');
    lower(this.#editor);
    this.#token = this.#editor.querySelector('[data-stream="token"]');
    this.#reveal = createButton(
      'toggle-token',
      t('settings.streaming.token.show'),
    );
    this.#token.closest('label').after(this.#reveal);
    box.append(this.#list, this.#empty, this.#add, this.#editor, this.#note);
  }

  #click = (event) => {
    const button = event.target.closest('[data-stream-action]');
    if (!button) return;
    const { streamAction: action, id } = button.dataset;
    if (action === 'toggle-token') {
      this.#showToken(this.#token.type === 'password');
      return;
    }
    this.#notice = '';
    if (action === 'save-destination') this.#saveDraft();
    else if (action === 'add-destination') this.#addDraft();
    else if (action === 'edit-destination') this.#editDraft(id);
    else if (action === 'cancel-destination') this.#draft = null;
    else if (action === 'delete-destination') this.#remove(id);
    this.#paint();
  };

  #change = ({ target: control }) => {
    if (control.dataset.stream !== 'enabled') return;
    const { id } = control.dataset;
    const others = this.#destinations.filter((item) => item.id !== id);
    const count = others.filter((item) => item.enabled).length;
    this.#notice = '';
    if (control.checked && count >= MAX_ENABLED) this.#notice = limitText();
    else this.#save(this.#toggled(id, control.checked));
    this.#paint();
  };

  #onStorage = ({ key }) => {
    if (key === null || key === STORAGE_KEY) this.#reload();
  };

  #reset = () => {
    this.#draft = null;
    this.#notice = '';
    this.#token.value = '';
    this.#showToken(false);
    this.#reload();
    this.#paint();
  };

  #reload = () => {
    const destinations = readDestinations();
    if (sameDestinations(this.#destinations, destinations)) return;
    this.#destinations = destinations;
    this.#paint();
  };

  #paint() {
    const rows = this.#destinations;
    const key = JSON.stringify(
      rows.map(({ id, name, url }) => [id, name, url]),
    );
    if (key !== this.#key) {
      this.#key = key;
      const items = rows.map(createDestinationRow);
      for (const item of items) lower(item);
      this.#list.replaceChildren(...items);
    }
    for (const row of this.#list.children) {
      const found = rows.find((item) => item.id === row.dataset.id);
      row.querySelector('[data-stream="enabled"]').checked = found.enabled;
    }
    this.#empty.hidden = rows.length > 0;
    this.#paintEditor();
    this.#note.textContent = this.#notice;
    this.#note.hidden = this.#notice === '';
  }

  #paintEditor() {
    const draft = this.#draft;
    this.#editor.hidden = !draft;
    this.#add.hidden = Boolean(draft);
    if (!draft) {
      this.#shown = null;
      return;
    }
    if (this.#shown === draft) return;
    this.#shown = draft;
    this.#showToken(false);
    fillEditor(this.#editor, draft);
  }

  #showToken(isShown) {
    this.#token.type = isShown ? 'text' : 'password';
    this.#reveal.textContent = isShown
      ? t('settings.streaming.token.hide')
      : t('settings.streaming.token.show');
  }

  #toggled(id, enabled) {
    const flip = (item) => (item.id === id ? { ...item, enabled } : item);
    return this.#destinations.map(flip);
  }

  #addDraft() {
    const empty = { name: '', url: '', token: '', bitrate: DEFAULT_BITRATE };
    this.#draft = { id: generateUUID(), enabled: false, ...empty };
  }

  #editDraft(id) {
    const found = this.#destinations.find((item) => item.id === id);
    if (found) this.#draft = { ...found };
  }

  #remove(id) {
    const list = this.#destinations.filter((item) => item.id !== id);
    if (this.#save(list) && this.#draft?.id === id) this.#draft = null;
  }

  #saveDraft() {
    const draft = this.#draft;
    if (!draft) return;
    const raw = { id: draft.id, enabled: draft.enabled };
    const destination = { ...raw, ...readEditor(this.#editor) };
    const problem = problemOf(destination);
    const saved = destinationOf(destination);
    if (problem || !saved) {
      this.#notice = problem;
      return;
    }
    const exists = this.#destinations.some((item) => item.id === draft.id);
    const replace = (item) => (item.id === draft.id ? saved : item);
    const list = exists
      ? this.#destinations.map(replace)
      : this.#destinations.concat(saved);
    if (this.#save(list)) this.#draft = null;
  }

  #save(list) {
    const previous = this.#destinations;
    this.#destinations = list;
    if (saveDestinations(previous, list)) return true;
    this.#destinations = previous;
    this.#notice = t('settings.streaming.saveFailed');
    return false;
  }
}

globalThis.customElements.define('xxii-settings-streaming', StreamingPage);
