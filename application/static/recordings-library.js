import { createIcon } from './icons.js';
import { Press } from './overlays.js';
import { emit } from './view.js';

const ACTIONS = {
  'recording-play': 'play',
  'recording-edit': 'edit',
  'recording-poster-play': 'poster',
  'recording-delete': 'delete',
  'recording-more': 'more',
  'recording-download': 'download',
};

const markup = `
  <p class="recordings-storage muted"></p>
  <p class="recordings-status muted hidden" role="status"></p>
  <p class="recordings-repair muted" role="status" hidden></p>
  <video
    class="recordings-player hidden"
    controls
    playsinline
    preload="metadata"
  ></video>
  <ul class="recordings-list list"></ul>
`;

const itemMarkup = `
  <li class="recording-item">
    <div class="recording-poster">
      <img alt="" loading="lazy" />
      <button class="recording-poster-play" type="button"></button>
      <span class="recording-state" hidden></span>
      <span class="recording-duration" hidden></span>
    </div>
    <div class="recording-info">
      <strong class="recording-title"></strong>
      <form class="recording-form hidden">
        <input type="text" aria-label="Recording title" required />
        <button class="link-btn" type="submit">save</button>
        <button class="recording-cancel link-btn" type="button">
          cancel
        </button>
      </form>
      <p class="recording-meta muted">
        <span class="recording-meta-text"></span>
        <span class="recording-folder" role="img" hidden></span>
      </p>
      <div class="recording-actions">
        <button
          class="recording-play icon-btn"
          type="button"
          aria-label="Play"
          title="Play"
        ></button>
        <button
          class="recording-edit icon-btn"
          type="button"
          aria-label="Edit"
          title="Edit"
          hidden
        ></button>
        <a
          class="recording-download icon-btn"
          aria-label="Download"
          title="Download"
          hidden
        ></a>
        <button
          class="recording-delete icon-btn"
          type="button"
          aria-label="Delete"
          title="Delete"
        ></button>
        <button
          class="recording-more icon-btn"
          type="button"
          aria-label="More actions"
          title="More actions"
          aria-haspopup="menu"
          aria-expanded="false"
        ></button>
      </div>
      <progress
        class="recording-export-progress"
        aria-label="Recording export progress"
        value="0"
        max="100"
        hidden
      ></progress>
    </div>
  </li>
`;

const actionOf = (control) => {
  for (const name of Object.keys(ACTIONS)) {
    if (control.classList.contains(name)) return ACTIONS[name];
  }
  return '';
};

const Element = globalThis.HTMLElement ?? class {};

class RecordingsLibrary extends Element {
  #rows = null;
  #list = null;
  #storage = null;
  #status = null;
  #repair = null;
  #player = null;
  #lifetime = null;
  #press = null;
  #gestures = false;

  connectedCallback() {
    if (!this.#list) this.#mount();
    this.#lifetime?.abort();
    this.#lifetime = new AbortController();
    this.#listen(this.#lifetime.signal);
  }

  disconnectedCallback() {
    this.#lifetime?.abort();
    this.#lifetime = null;
  }

  get list() {
    return this.#list;
  }

  get storage() {
    return this.#storage;
  }

  get status() {
    return this.#status;
  }

  get repairStatus() {
    return this.#repair;
  }

  get player() {
    return this.#player;
  }

  row(id) {
    const safe = globalThis.CSS.escape(id);
    return this.#list.querySelector(`[data-id="${safe}"]`);
  }

  createItem(model) {
    const row = this.#rows.content.firstElementChild.cloneNode(true);
    for (const name of ['play', 'edit', 'download', 'delete']) {
      row.querySelector(`.recording-${name}`).prepend(createIcon(name));
    }
    row.querySelector('.recording-poster-play').append(createIcon('play'));
    row.querySelector('.recording-more').prepend(createIcon('more'));
    const image = row.querySelector('img');
    if (model.posterUrl) {
      image.addEventListener('error', () => image.remove());
      image.src = model.posterUrl;
    } else {
      image.remove();
    }
    this.paint(row, model);
    return row;
  }

  paint(row, model) {
    const placed = row.parentElement && !this.#list.contains(row);
    if (placed) return;
    row.dataset.id = model.id;
    row.querySelector('.recording-title').textContent = model.title;
    row.querySelector('.recording-meta-text').textContent = model.meta;
    const mark = row.querySelector('.recording-folder');
    mark.hidden = model.folder === '';
    if (model.folder !== '' && mark.childElementCount === 0) {
      mark.append(createIcon('folder'));
    }
    mark.title = model.folder;
    mark.setAttribute('aria-label', `Saved to ${model.folder}`);
    const duration = row.querySelector('.recording-duration');
    duration.hidden = !model.showDuration;
    duration.textContent = model.duration;
    const state = row.querySelector('.recording-state');
    state.hidden = model.badge === '';
    state.textContent = model.badge;
    state.title = model.badgeTitle;
    const poster = row.querySelector('.recording-poster-play');
    poster.setAttribute('aria-label', model.playLabel);
    poster.disabled = !model.canPlay;
    row.querySelector('.recording-play').disabled = !model.canPlay;
    row.querySelector('.recording-edit').hidden = !model.canEdit;
    row.querySelector('.recording-delete').disabled = !model.canDelete;
    this.setDownload(row, model.download);
  }

  setDownload(row, download) {
    const placed = row.parentElement && !this.#list.contains(row);
    if (placed) return;
    const link = row.querySelector('.recording-download');
    link.hidden = !download;
    if (!download) return;
    link.href = download.href ?? '#';
  }

  beginRename(row, title) {
    if (!this.#list.contains(row)) return;
    const form = row.querySelector('form');
    const input = form.querySelector('input');
    row.querySelector('.recording-title').hidden = true;
    form.classList.remove('hidden');
    input.value = title;
    input.focus();
    input.select();
  }

  focusRename(row) {
    if (!this.#list.contains(row)) return;
    row.querySelector('form input').focus();
  }

  finishRename(row) {
    if (!this.#list.contains(row)) return;
    row.querySelector('form').classList.add('hidden');
    row.querySelector('.recording-title').hidden = false;
    row.querySelector('.recording-more').focus();
  }

  enableGestures() {
    this.#gestures = true;
    this.#press ??= new Press({
      hold: (row, x, y) => {
        emit(this, 'xxii-recording-hold', { id: row.dataset.id, x, y });
      },
    });
    if (this.#lifetime) this.#listenGestures(this.#lifetime.signal);
  }

  #mount() {
    const doc = this.ownerDocument;
    this.innerHTML = markup;
    this.#rows = doc.createElement('template');
    this.#rows.innerHTML = itemMarkup;
    this.#list = this.querySelector('.recordings-list');
    this.#storage = this.querySelector('.recordings-storage');
    this.#status = this.querySelector('.recordings-status');
    this.#repair = this.querySelector('.recordings-repair');
    this.#player = this.querySelector('video');
  }

  #listen(signal) {
    const on = (node, type, handler, options = {}) => {
      node.addEventListener(type, handler, { ...options, signal });
    };
    on(this.#list, 'click', this.#click);
    on(this.#list, 'submit', this.#submit);
    if (this.#gestures) this.#listenGestures(signal);
  }

  #listenGestures(signal) {
    const press = this.#press;
    const on = (node, type, handler, options = {}) => {
      node.addEventListener(type, handler, { ...options, signal });
    };
    on(this.#list, 'pointerdown', (event) => {
      const row = event.target.closest('.recording-item');
      if (!row || event.target.closest('form')) return;
      press.start(event, row, false);
    });
    on(this.#list, 'contextmenu', (event) => {
      const row = event.target.closest('.recording-item');
      if (!row || event.target.closest('form')) return;
      event.preventDefault();
      press.cancel();
      emit(this, 'xxii-recording-menu', {
        id: row.dataset.id,
        x: event.clientX,
        y: event.clientY,
      });
    });
    const doc = this.ownerDocument;
    on(doc, 'pointermove', (event) => press.move(event));
    on(doc, 'pointerup', () => press.end());
    on(doc, 'pointercancel', () => press.abort());
    on(doc, 'click', (event) => press.suppress(event), { capture: true });
  }

  #click = (event) => {
    const row = event.target.closest('.recording-item');
    if (!row || !this.#list.contains(row)) return;
    if (event.target.closest('.recording-cancel')) {
      this.finishRename(row);
      return;
    }
    const control = event.target.closest('button, a');
    if (!control || !row.contains(control)) return;
    const action = actionOf(control);
    if (!action) return;
    emit(this, 'xxii-recording-action', {
      id: row.dataset.id,
      action,
      event,
    });
  };

  #submit = (event) => {
    const form = event.target;
    if (!this.#list.contains(form)) return;
    event.preventDefault();
    const row = form.closest('.recording-item');
    const title = form.querySelector('input').value.trim();
    emit(this, 'xxii-recording-rename', { id: row.dataset.id, title });
  };
}

if (globalThis.customElements) {
  globalThis.customElements.define(
    'xxii-recordings-library',
    RecordingsLibrary,
  );
}
