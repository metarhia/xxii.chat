import { createIcon } from './icons.js';
import { Press } from './overlays.js';
import { sizeText, timeText } from './recording-files.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { button, element, emit, paintRange } from './view.js';
import { inlineStep } from './view.js';

const ACTIONS = {
  'recording-play': 'play',
  'recording-edit': 'edit',
  'recording-poster-play': 'poster',
  'recording-delete': 'delete',
  'recording-more': 'more',
};
const PERCENT = 100;
const SECOND_MS = 1000;
const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const PLAYER_EVENTS = [
  'timeupdate',
  'durationchange',
  'loadedmetadata',
  'seeked',
  'emptied',
  'play',
  'pause',
];

const markup = `
  <p class="recordings-storage muted" hidden></p>
  <p class="recordings-status muted hidden" role="status"></p>
  <p class="recordings-repair muted" role="status" hidden></p>
  <div class="recordings-preview">
    <video
      class="recordings-player hidden"
      playsinline
      preload="metadata"
      tabindex="-1"
    ></video>
    <button
      class="recordings-preview-close"
      type="button"
      data-t-aria="recording.library.closePreview"
      data-t-title="recording.library.closePreview"
    >
      ×
    </button>
  </div>
  <ul
    class="recordings-list list"
    tabindex="0"
    data-t-aria="recording.library.list"
  ></ul>
`;

const itemMarkup = `
  <li class="recording-item" tabindex="-1">
    <div class="recording-poster">
      <img alt="" loading="lazy" />
      <button class="recording-poster-play" type="button"></button>
      <span class="recording-state" hidden></span>
      <span class="recording-duration" hidden></span>
    </div>
    <div class="recording-info">
      <strong class="recording-title"></strong>
      <form class="recording-form hidden">
        <input
          type="text"
          data-t-aria="recording.library.title"
          required
        />
        <button
          class="link-btn"
          type="submit"
          data-t="recording.library.save"
        ></button>
        <button
          class="recording-cancel link-btn"
          type="button"
          data-t="recording.library.cancel"
        ></button>
      </form>
      <p class="recording-meta muted">
        <span class="recording-meta-text"></span>
        <span class="recording-source" role="img" hidden></span>
      </p>
      <div class="recording-actions">
        <button
          class="recording-play icon-btn"
          type="button"
          data-t-aria="recording.library.play"
          data-t-title="recording.library.play"
        ></button>
        <button
          class="recording-edit icon-btn"
          type="button"
          data-t-aria="recording.library.edit"
          data-t-title="recording.library.edit"
          hidden
        ></button>
        <a
          class="recording-download icon-btn"
          data-t-aria="recording.library.download"
          data-t-title="recording.library.download"
          hidden
        ></a>
        <button
          class="recording-delete icon-btn"
          type="button"
          data-t-aria="recording.library.delete"
          data-t-title="recording.library.delete"
        ></button>
        <button
          class="recording-more icon-btn"
          type="button"
          data-t-aria="recording.library.more"
          data-t-title="recording.library.more"
          aria-haspopup="menu"
          aria-expanded="false"
        ></button>
      </div>
      <progress
        class="recording-export-progress"
        data-t-aria="recording.library.exportProgress"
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

const paintPlay = (player, play) => {
  const paused = player.paused || player.ended;
  const label = paused
    ? t('recording.player.play')
    : t('recording.player.pause');
  play.setAttribute('aria-label', label);
  play.title = label;
  play.replaceChildren(createIcon(paused ? 'play' : 'pause'));
};

const paintMute = (player, mute) => {
  const label = player.muted
    ? t('recording.player.unmute')
    : t('recording.player.mute');
  mute.title = label;
  mute.setAttribute('aria-label', label);
  mute.replaceChildren(createIcon(player.muted ? 'speaker-off' : 'speaker'));
};

const paintProgress = (player, progress, stop) => {
  const { duration, currentTime, paused } = player;
  const known = Number.isFinite(duration) && duration > 0;
  stop.disabled = paused && currentTime === 0;
  progress.disabled = !known;
  progress.value = String(known ? (currentTime / duration) * PERCENT : 0);
  paintRange(progress);
  if (!known) return void progress.removeAttribute('aria-valuetext');
  const at = timeText(currentTime * SECOND_MS);
  const total = timeText(duration * SECOND_MS);
  progress.setAttribute(
    'aria-valuetext',
    t('recording.player.seekValue', { at, total }),
  );
};

const createPlayerControls = (player) => {
  const controls = element('div', 'recordings-controls');
  const play = button('');
  const stop = button('');
  const progress = element('input');
  const mute = button('');
  const download = element('a', 'link-btn');
  progress.type = 'range';
  progress.max = String(PERCENT);
  progress.step = 'any';
  progress.setAttribute('aria-label', t('recording.player.seek'));
  stop.title = t('recording.player.stop');
  stop.setAttribute('aria-label', stop.title);
  stop.append(createIcon('stop'));
  download.title = t('recording.player.download');
  download.setAttribute('aria-label', download.title);
  download.append(createIcon('download'));
  play.onclick = () => {
    if (player.paused || player.ended) player.play().catch(() => {});
    else player.pause();
  };
  player.onclick = () => {
    play.focus({ preventScroll: true });
    play.click();
  };
  stop.onclick = () => {
    player.pause();
    player.currentTime = 0;
    paintProgress(player, progress, stop);
  };
  progress.oninput = () => {
    if (!Number.isFinite(player.duration)) return;
    player.currentTime = (Number(progress.value) / PERCENT) * player.duration;
    paintProgress(player, progress, stop);
  };
  mute.onclick = () => {
    player.muted = !player.muted;
  };
  const paint = () => {
    paintPlay(player, play);
    paintProgress(player, progress, stop);
  };
  for (const type of PLAYER_EVENTS) player.addEventListener(type, paint);
  player.addEventListener('volumechange', () => paintMute(player, mute));
  paint();
  paintMute(player, mute);
  controls.append(play, progress, stop, mute, download);
  return { controls, download };
};

const Element = globalThis.HTMLElement ?? class {};

class RecordingsLibrary extends Element {
  #rows = null;
  #list = null;
  #storage = null;
  #status = null;
  #repair = null;
  #player = null;
  #download = null;
  #lifetime = null;
  #press = null;
  #gestures = false;
  #selected = new Set();
  #anchor = '';
  #selectionBar = null;
  #selectionSummary = null;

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

  get selectedRows() {
    return [...this.#list.children].filter((row) =>
      this.#selected.has(row.dataset.id),
    );
  }

  get selection() {
    return this.selectedRows.map((row) => row.dataset.id);
  }

  row(id) {
    const safe = globalThis.CSS.escape(id);
    return this.#list.querySelector(`[data-id="${safe}"]`);
  }

  replaceItems(rows) {
    const active = this.ownerDocument.activeElement;
    const focused = active?.closest('.recording-item');
    const inside = this.#list.contains(focused);
    const index = inside ? [...this.#list.children].indexOf(focused) : -1;
    this.#list.replaceChildren(...rows);
    this.#selected = new Set(this.selection);
    if (!this.row(this.#anchor)) this.#anchor = '';
    this.#paintSelection();
    if (this.#selectionBar?.hidden && this.#selectionBar.contains(active)) {
      const next = this.row(this.selection[0] ?? '') ?? rows[0] ?? this.#list;
      next.focus({ preventScroll: true });
    }
    if (!inside) return;
    const next =
      this.row(focused.dataset.id) ??
      rows[Math.min(index, rows.length - 1)] ??
      this.#list;
    next.focus({ preventScroll: true });
  }

  select(ids) {
    this.#selected = new Set(ids);
    const selection = this.selection;
    this.#selected = new Set(selection);
    this.#anchor = selection[0] ?? '';
    this.#paintSelection();
    return this.row(this.#anchor);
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
    fill(row);
    this.paint(row, model);
    return row;
  }

  paint(row, model) {
    const placed = row.parentElement && !this.#list.contains(row);
    if (placed) return;
    row.dataset.id = model.id;
    row.dataset.canAttach = String(model.canAttach);
    row.dataset.size = Number.isFinite(model.size) ? String(model.size) : '';
    const title = row.querySelector('.recording-title');
    title.textContent = model.title;
    title.title = model.title;
    const meta = row.querySelector('.recording-meta-text');
    meta.textContent = model.meta;
    meta.title = model.meta;
    const mark = row.querySelector('.recording-source');
    mark.hidden = model.source === '';
    if (model.source !== '' && mark.childElementCount === 0) {
      mark.append(createIcon('folder'));
    }
    mark.title = model.source;
    mark.setAttribute('aria-label', model.source);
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
    this.#paintRowSelection(row);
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
    fill(this);
    this.#rows = doc.createElement('template');
    this.#rows.innerHTML = itemMarkup;
    this.#list = this.querySelector('.recordings-list');
    const screen = this.closest('xxii-recordings-screen');
    this.#selectionBar = screen?.querySelector('.recordings-selection');
    this.#selectionSummary = screen?.querySelector(
      '.recordings-selection-summary',
    );
    this.#storage = this.querySelector('.recordings-storage');
    this.#status = this.querySelector('.recordings-status');
    this.#repair = this.querySelector('.recordings-repair');
    this.#player = this.querySelector('video');
    const preview = this.querySelector('.recordings-preview');
    const player = createPlayerControls(this.#player);
    preview.append(player.controls);
    this.#download = player.download;
  }

  useDownload(id) {
    const link = this.#download;
    const row = id ? this.row(id) : null;
    const source = row?.querySelector('.recording-download');
    const href = source?.getAttribute('href');
    if (!source || source.hidden || !href || href === '#') {
      link.removeAttribute('href');
      link.removeAttribute('download');
      return;
    }
    const name = new URL(href, source.baseURI).searchParams.get('name');
    link.href = source.href;
    if (name) link.download = name;
    else link.removeAttribute('download');
  }

  #listen(signal) {
    const on = (node, type, handler, options = {}) => {
      node.addEventListener(type, handler, { ...options, signal });
    };
    on(this.#list, 'click', this.#click);
    on(this.#list, 'keydown', this.#key);
    if (this.#selectionBar) {
      on(this.#selectionBar, 'click', ({ target }) => {
        const action = target.closest('[data-selection]')?.dataset.selection;
        if (action) emit(this, 'xxii-recordings-selection-action', action);
      });
    }
    on(this.querySelector('.recordings-preview-close'), 'click', () => {
      emit(this, 'xxii-recording-close');
    });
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
    if (!row) {
      this.select([]);
      return;
    }
    if (event.target.closest('form')) {
      if (event.target.closest('.recording-cancel')) this.finishRename(row);
      return;
    }
    const toggle = event.ctrlKey || event.metaKey;
    const control = event.target.closest('button, a');
    if (!control || toggle || event.shiftKey) {
      event.preventDefault();
      this.#selectRow(row, row, event.shiftKey, toggle);
      row.focus();
      return;
    }
    const action = actionOf(control);
    if (!action) return;
    emit(this, 'xxii-recording-action', {
      id: row.dataset.id,
      action,
    });
  };

  #key = (event) => {
    if (event.altKey || event.target.closest('form')) return;
    const { key, shiftKey } = event;
    const toggle = event.ctrlKey || event.metaKey;
    const rows = [...this.#list.children];
    const row = event.target.closest('.recording-item');
    if (ARROWS.includes(key) && rows.length) {
      event.preventDefault();
      const next = this.#arrowTarget(rows, row, key);
      if (next === row) return;
      if (!toggle || shiftKey) {
        this.#selectRow(next, row ?? next, shiftKey, toggle);
      }
      next.focus();
    } else if (toggle && key.toLowerCase() === 'a') {
      event.preventDefault();
      this.select(rows.map(({ dataset }) => dataset.id));
    } else if (key === ' ' && row && (event.target === row || toggle)) {
      event.preventDefault();
      this.#selectRow(row, row, shiftKey, toggle);
    } else if (key === 'Enter' && row && event.target === row) {
      event.preventDefault();
      emit(this, 'xxii-recording-action', {
        id: row.dataset.id,
        action: 'play',
      });
    } else if (key === 'Delete' && this.#selected.size) {
      event.preventDefault();
      emit(this, 'xxii-recordings-selection-action', 'delete');
    }
  };

  #arrowTarget(rows, row, key) {
    if (!row) return this.row(this.#anchor) ?? rows[0];
    const index = rows.indexOf(row);
    const columns = getComputedStyle(this.#list).gridTemplateColumns.split(
      ' ',
    ).length;
    const step = inlineStep(this.#list, 1);
    if (key === 'ArrowRight') return rows[index + step] ?? row;
    if (key === 'ArrowLeft') return rows[index - step] ?? row;
    if (key === 'ArrowUp') return rows[index - columns] ?? row;
    const next = index + columns;
    const lastRow = Math.floor((rows.length - 1) / columns);
    if (Math.floor(index / columns) === lastRow) return row;
    return rows[Math.min(next, rows.length - 1)];
  }

  #selectRow(row, from, extend, toggle) {
    const id = row.dataset.id;
    if (extend) {
      const rows = [...this.#list.children];
      const anchor = this.row(this.#anchor) ?? from;
      this.#anchor = anchor.dataset.id;
      const first = rows.indexOf(anchor);
      const last = rows.indexOf(row);
      if (!toggle) this.#selected.clear();
      for (const item of rows.slice(
        Math.min(first, last),
        Math.max(first, last) + 1,
      )) {
        this.#selected.add(item.dataset.id);
      }
    } else {
      this.#anchor = id;
      if (!toggle) this.#selected.clear();
      if (toggle && this.#selected.has(id)) this.#selected.delete(id);
      else this.#selected.add(id);
    }
    this.#paintSelection();
  }

  #paintRowSelection(row) {
    const selected = this.#selected.has(row.dataset.id);
    row.classList.toggle('linked', selected);
    const title = row.querySelector('.recording-title').textContent;
    row.setAttribute(
      'aria-label',
      selected ? t('recording.item.selected', { title }) : title,
    );
    return selected;
  }

  #paintSelection() {
    const selected = [];
    for (const row of this.#list.children) {
      if (this.#paintRowSelection(row)) selected.push(row);
    }
    const bar = this.#selectionBar;
    if (!bar) return;
    const count = selected.length;
    bar.hidden = count < 2;
    const summary = this.#selectionSummary;
    summary.hidden = bar.hidden;
    const sizes = selected.map((row) => row.dataset.size);
    const total = sizeText(
      sizes.reduce((bytes, size) => bytes + Number(size), 0),
    );
    const size = sizes.includes('')
      ? t('recording.selection.known', { size: total })
      : total;
    summary.textContent = bar.hidden
      ? ''
      : t('recording.selection.summary', { count, size });
    bar.querySelector('[data-selection="attach"]').disabled = selected.some(
      (row) => row.dataset.canAttach !== 'true',
    );
    bar.querySelector('[data-selection="delete"]').disabled = selected.some(
      (row) => row.querySelector('.recording-delete').disabled,
    );
  }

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
