import { POSTER_FILE, TYPES, typeOf } from './recording-files.js';
import { programFileOf, recordingUrlOf } from './recording-files.js';
import { dateText, isDated, titleOf, SOLO_NAME } from './recording-files.js';
import { timeText, sizeText } from './recording-files.js';
import { isExternalRecording, isFinishedRecording } from './recording-files.js';
import { recordingLockOf } from './recording-files.js';
import {
  listRecordings,
  recordingApi,
  recordingConnection,
  recordingFile,
} from './recording-client.js';
import { exportNameOf, downloadUrlOf, exportFile } from './recording-export.js';
import { pickExportFile } from './recording-export.js';
import { mediaNameOf } from './recording-export.js';
import { codedError, textError, shownError } from './coded-error.js';
import { t } from './locale.js';
import { button, trimmedOf } from './view.js';
import { createIcon } from './icons.js';
import { Menu } from './overlays.js';
import { RecordingWriter } from './recorder.js';
import { RecordingEditor } from './recording-editor.js';
import { importVideo, videoProperties } from './video-library.js';
import { openShareLinks } from './file-share-dialog.js';
import { b64u } from './canonical.js';
import { MAX_POSTER, publishDetails } from './video-metadata.js';
import { readJson, writeJson } from './view.js';
import { captureLocalPreferences, preferences } from './preferences.js';
import { estimate, usageText } from './storage-usage.js';
import './recordings-library.js';
import { beginActivity } from './activity.js';
import { askConfirm } from './confirm-dialog.js';

const CARD_ACTIONS = {
  play: (list, card) => list.playCard(card),
  edit: (list, card) => list.openEditor(card),
  share: (list, card) => list.shareVideo(card),
  publish: (list, card) => list.publishVideo(card),
  properties: (list, card) => list.showProperties(card.entry),
  attach: (list, card) => list.attachToChat([card]),
  download: (list, card) => {
    card.row.querySelector('.recording-download').click();
  },
  'save-as': (list, card) => card.exports.saveAs.run(),
  rename: (list, card) => list.openRename(card),
  delete: (list, card) => list.deleteEntry(card.entry),
};
const BADGES = {
  recording: 'recording.badge.recording',
  paused: 'recording.badge.paused',
  interrupted: 'recording.badge.interrupted',
};

const REPAIR_CHANNEL = 'xxii-recording-repair';
const PUBLICATIONS = 'xxii:published-recordings:';

const publicationOf = (id) => readJson(preferences, PUBLICATIONS + id);

const sharePoster = async (id, signal) => {
  try {
    const response = await fetch(recordingUrlOf(id, POSTER_FILE), { signal });
    if (!response.ok) return null;
    const bitmap = await createImageBitmap(await response.blob());
    try {
      const canvas = document.createElement('canvas');
      const factor = Math.min(1, 224 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * factor));
      canvas.height = Math.max(1, Math.round(bitmap.height * factor));
      canvas
        .getContext('2d')
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = await new Promise((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.65);
      });
      return image && image.size <= MAX_POSTER ? image : null;
    } finally {
      bitmap.close();
    }
  } catch {
    signal.throwIfAborted();
    return null;
  }
};

const startedOf = ({ started }) => (Number.isFinite(started) ? started : 0);

const sortRecordings = (entries) =>
  entries.toSorted((left, right) => startedOf(right) - startedOf(left));

const labelsOf = (meta, now = Date.now()) => {
  const { duration, size, started } = meta;
  const state = trimmedOf(meta.state);
  const hasDate = isDated(started);
  const place = trimmedOf(meta.chatName) || trimmedOf(meta.chat);
  const isSolo = place === SOLO_NAME && trimmedOf(meta.chat) === '';
  const chat = isSolo
    ? t('recording.capture.name')
    : place || t('recording.noChat');
  const saved = trimmedOf(meta.title);
  const isDefault = hasDate && saved === titleOf(place || chat, started);
  const isRenamed = saved !== '' && !isDefault;
  const date = hasDate ? dateText(started, now) : t('recording.unknownDate');
  const sizeLabel = Number.isFinite(size)
    ? sizeText(size)
    : t('recording.unknownSize');
  const parts = isRenamed ? [chat, date, sizeLabel] : [date, sizeLabel];
  return {
    title: isRenamed ? saved : chat,
    chat,
    isRenamed,
    name: isRenamed ? saved : `${chat} ${date}`,
    date,
    duration: Number.isFinite(duration)
      ? timeText(duration)
      : t('recording.unknownDuration'),
    size: sizeLabel,
    meta: parts.join(' · '),
    badge: Object.hasOwn(BADGES, state) ? t(BADGES[state]) : '',
  };
};

const storageText = (capacity) =>
  capacity && Number.isFinite(capacity.usage)
    ? usageText({ total: capacity.usage, quota: capacity.quota ?? 0 })
    : t('recording.storage.unavailable');

const removable = async () =>
  (await listRecordings()).filter(isFinishedRecording);

const measureRecordings = async () => {
  const entries = await removable();
  const bytes = entries.reduce(
    (total, { size }) => total + (Number.isFinite(size) && size > 0 ? size : 0),
    0,
  );
  return { count: entries.length, bytes };
};

const withRecording = (id, options, run) => {
  if (!navigator.locks?.request) return run(true);
  return navigator.locks.request(
    recordingLockOf(id),
    {
      ifAvailable: true,
      ...options,
    },
    run,
  );
};

const filesApi = () => {
  const api = recordingConnection()?.api.protectedfiles;
  if (!api) {
    throw codedError(
      'recording.error.fileStorage',
      'File storage is unavailable',
    );
  }
  return api;
};

const posterText = async (id, signal) => {
  const image = await sharePoster(id, signal);
  if (!image) return '';
  return b64u(new Uint8Array(await image.arrayBuffer()));
};

const linkCountOf = async (entries) => {
  const files = filesApi();
  let count = 0;
  for (const { id: recording } of entries) {
    const found = await files.sharedLinks({ recording });
    count += found.length;
  }
  return count;
};

const linkLineOf = (count) =>
  count === 1 ? t('recording.link.one') : t('recording.link.many', { count });

const withdrawLinks = async (entries) => {
  const files = filesApi();
  for (const { id: recording } of entries) {
    await files.unshareAll({ recording });
  }
};

const removeRecordings = async (entries) => {
  const api = recordingApi();
  let removed = 0;
  for (const { id: recording } of entries) {
    if (await api.remove({ recording }).catch(() => false)) {
      removed++;
    }
  }
  return { removed, failed: entries.length - removed };
};

const remoteOf = (item) => ({
  id: `remote-${item.key}`,
  title: item.name,
  chatName: t('recording.synced'),
  state: 'done',
  started: item.at,
  stopped: item.at,
  duration: item.duration,
  size: item.file.size,
  mime: item.file.mime,
  extension: '',
  folder: '',
  remote: { url: item.url, recording: item.key },
  posterUrl: '',
});

const modelOf = (card) => {
  const { entry, labels } = card;
  const isInterrupted = entry.state === 'interrupted';
  return {
    id: entry.id,
    title: labels.title,
    size: entry.size,
    meta: labels.meta,
    source: entry.remote ? t('recording.remote') : '',
    duration: labels.duration,
    showDuration: Number.isFinite(entry.duration),
    badge: labels.badge,
    badgeTitle: isInterrupted ? t('recording.unexpectedEnd') : '',
    playLabel: t('recording.item.play', { name: labels.name }),
    posterUrl: entry.posterUrl,
    canPlay: Boolean(card.canPlay),
    canEdit: Boolean(card.canEdit),
    canDelete: Boolean(card.canDelete),
    canAttach: Boolean(card.canAttach),
    download: card.exports.download,
  };
};

const createCardMenu = (overlay) => {
  const element = document.createElement('div');
  element.className = 'menu recording-menu hidden';
  element.setAttribute('aria-label', t('recording.menu.actions'));
  document.body.append(element);
  return new Menu(element, overlay);
};

const importClip = async (file, signal, onProgress) => {
  const imported = await importVideo(file, signal, { onProgress });
  try {
    const entry = await recordingApi().meta({ recording: imported.id });
    if (!entry) {
      throw textError('recording.error.importOpen');
    }
    return { entry, finish: imported.finish };
  } catch (error) {
    imported.finish();
    throw error;
  }
};

const withEditSource = async (entry, run) => {
  if (!navigator.locks?.request) {
    throw textError('recording.error.locksUnavailable');
  }
  return withRecording(entry.id, { mode: 'shared' }, async (lock) => {
    const recording = entry.id;
    const isReady =
      lock && isFinishedRecording(await recordingApi().meta({ recording }));
    if (!isReady) {
      throw codedError(
        'recording.error.stillOpen',
        'The recording is still open.',
      );
    }
    return run();
  });
};

const openSourceFile = async (entry) => {
  const current = await recordingApi().meta({ recording: entry.id });
  if (!isFinishedRecording(current)) {
    throw textError('recording.error.notAvailable');
  }
  return recordingFile(current);
};

const withEditSources = (parts, run) => {
  const entries = new Map(
    parts.filter(({ entry }) => entry).map(({ entry }) => [entry.id, entry]),
  );
  const locks = [...entries.keys()].sort();
  const next = (i) =>
    i === locks.length
      ? run()
      : withEditSource(entries.get(locks[i]), () => next(i + 1));
  return next(0);
};

const editSource = async (part, signal, bytes = false) => {
  signal.throwIfAborted();
  const { entry } = part;
  if (!bytes && navigator.serviceWorker?.controller) {
    return recordingUrlOf(entry.id, programFileOf(entry.extension));
  }
  return openSourceFile(entry);
};

const exportCopy = async (id, extension, name, target) => {
  if (target) {
    const file = await openSourceFile({ id, extension });
    await exportFile(file, target, () => {});
    return;
  }
  const link = document.createElement('a');
  link.href = downloadUrlOf(id, extension, name);
  link.download = name;
  link.click();
};

class Recordings {
  constructor(root, onRepair, overlay = {}, onList = null, hooks = {}) {
    this.editSource = editSource;
    this.root = root;
    this.onList = onList;
    this.attach = hooks.attach;
    this.publish = hooks.publish;
    this.remote = hooks.remote ?? (() => []);
    this.moreRemote = hooks.moreRemote ?? (async () => false);
    this.hasMoreRemote = hooks.hasMoreRemote ?? (() => false);
    this.publishing = new Set();
    this.linked = null;
    this.view = root.querySelector('xxii-recordings-library');
    this.list = this.view.list;
    this.more = button(t('recording.showMore'), () => this.showMore());
    this.more.hidden = true;
    this.list.after(this.more);
    this.storage = this.view.storage;
    this.status = this.view.status;
    this.repairStatus = this.view.repairStatus;
    this.player = this.view.player;
    this.selected = '';
    this.revision = 0;
    this.isChanging = false;
    this.importing = 0;
    this.cards = new WeakMap();
    this.editor = null;
    this.editorLayers = overlay.layers;
    this.menu = createCardMenu(overlay);
    const picker = root.querySelector('#recordings-files');
    const importer = root.querySelector('#recordings-import');
    importer.hidden = !navigator.storage?.getDirectory;
    importer.onclick = () => picker.click();
    picker.onchange = () => {
      const files = Array.from(picker.files);
      picker.value = '';
      if (files.length) this.importFiles(files, importer);
    };
    this.view.enableGestures();
    this.view.addEventListener('xxii-recording-close', () => {
      this.closePreview();
    });
    this.view.addEventListener('xxii-recording-action', ({ detail }) => {
      this.perform(detail);
    });
    this.view.addEventListener(
      'xxii-recordings-selection-action',
      ({ detail }) => this.performSelection(detail),
    );
    this.view.addEventListener('xxii-recording-rename', ({ detail }) => {
      const card = this.cardById(detail.id);
      if (card) this.renameTo(card, detail.title);
    });
    const openAt = ({ detail }) => {
      const card = this.cardById(detail.id);
      if (!card) return;
      this.openMenu(card.row, { point: { x: detail.x, y: detail.y } });
    };
    this.view.addEventListener('xxii-recording-menu', openAt);
    this.view.addEventListener('xxii-recording-hold', openAt);
    const canBroadcast = typeof BroadcastChannel === 'function';
    this.repairChannel = canBroadcast
      ? new BroadcastChannel(REPAIR_CHANNEL)
      : null;
    this.repairChannel?.addEventListener('message', onRepair);
    this.player.addEventListener('error', () => {
      if (this.selected && this.player.error) {
        const isRemote = this.selected.startsWith('remote-');
        this.setStatus(
          isRemote ? t('recording.play.remote') : t('recording.play.failed'),
        );
      }
    });
  }

  showMore() {
    this.more.disabled = true;
    this.moreRemote()
      .catch(() => this.setStatus(t('recording.more.failed')))
      .finally(() => {
        this.more.disabled = false;
      });
  }

  setStatus(text) {
    this.status.textContent = text;
    this.status.classList.toggle('hidden', text === '');
  }

  async repair() {
    let writer = null;
    let notice = '';
    try {
      writer = new RecordingWriter();
      const { repaired, failed } = await writer.repair();
      if (repaired > 0) this.repairChannel?.postMessage('repaired');
      if (failed > 0) {
        notice = t('recording.repair.partial');
      }
    } catch (error) {
      notice = t('recording.repair.failed', { reason: shownError(error) });
    } finally {
      writer?.stop();
      this.repairStatus.textContent = notice;
      this.repairStatus.hidden = notice === '';
    }
  }

  async refresh() {
    const revision = ++this.revision;
    const storage = navigator.storage;
    if (!storage?.getDirectory) {
      this.setStatus(t('recording.storage.missing'));
      return;
    }
    const capacity = estimate(storage);
    try {
      const found = await listRecordings();
      const entries = sortRecordings(
        found.filter((entry) => !isExternalRecording(entry)),
      );
      if (revision !== this.revision) return;
      const shown = this.withRemote(entries);
      const isSelected = (item) => item.id === this.selected;
      if (this.selected && !shown.some(isSelected)) this.stopPlayback();
      this.view.replaceItems(shown.map((entry) => this.createRow(entry)));
      this.more.hidden = !this.hasMoreRemote();
      this.setStatus(shown.length > 0 ? '' : t('recording.empty'));
      this.onList?.(entries.filter(isFinishedRecording).map(({ id }) => id));
      this.showLinked();
      this.refreshStorage(capacity, revision);
    } catch {
      if (revision === this.revision) {
        this.setStatus(t('recording.read.failed'));
        this.refreshStorage(capacity, revision);
      }
    }
  }

  withRemote(entries) {
    const local = new Set(entries.map(({ id }) => id));
    const remote = this.remote().filter(({ key }) => !local.has(key));
    if (remote.length === 0) return entries;
    return sortRecordings([...entries, ...remote.map(remoteOf)]);
  }

  async refreshStorage(capacity, revision) {
    const info = await capacity;
    if (revision === this.revision) {
      this.storage.textContent = storageText(info);
    }
  }

  link(ids, { play = true } = {}) {
    this.linked = { ids, play };
  }

  showLinked() {
    if (!this.linked) return;
    const { ids, play } = this.linked;
    this.linked = null;
    const row = this.view.select(ids);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    const card = this.cards.get(row);
    if (play && this.view.selection.length === 1 && card.canPlay) {
      this.playCard(card);
    } else {
      row.focus({ preventScroll: true });
    }
  }

  close() {
    this.closeEditor();
    this.closeProperties();
    this.revision++;
    this.linked = null;
    this.menu.close();
    this.stopPlayback();
    this.view.replaceItems([]);
    this.setStatus('');
  }

  dismiss() {
    if (this.editor) {
      this.editor.requestClose();
      return true;
    }
    if (this.menu.dismiss('escape')) return true;
    if (this.selected) {
      this.closePreview();
      return true;
    }
    const form = this.list.querySelector('form:not(.hidden)');
    if (form) form.querySelector('.recording-cancel').click();
    else if (this.view.selection.length) this.view.select([]);
    else return false;
    return true;
  }

  closePreview() {
    const row = this.view.row(this.selected);
    this.stopPlayback();
    (row ?? this.list).focus({ preventScroll: true });
  }

  stopPlayback() {
    if (!this.selected) return;
    this.selected = '';
    this.view.useDownload('');
    this.player.classList.add('hidden');
    this.player.removeAttribute('src');
    this.player.removeAttribute('poster');
    delete this.player.dataset.duration;
    this.player.load();
  }

  async play(entry) {
    if (!navigator.serviceWorker?.controller) {
      this.setStatus(t('recording.play.unavailable'));
      return;
    }
    this.setStatus('');
    this.stopPlayback();
    this.selected = entry.id;
    const url =
      entry.remote?.url ??
      recordingUrlOf(entry.id, programFileOf(entry.extension));
    this.player.setAttribute('aria-label', labelsOf(entry).name);
    if (Number.isFinite(entry.duration) && entry.duration > 0) {
      this.player.dataset.duration = String(Math.round(entry.duration));
    } else {
      delete this.player.dataset.duration;
    }
    if (entry.posterUrl) this.player.poster = entry.posterUrl;
    this.player.src = url;
    this.view.useDownload(entry.id);
    this.player.classList.remove('hidden');
    this.player.focus();
    this.player.play().catch(() => {});
  }

  cardById(id) {
    const row = this.view.row(id);
    return row ? this.cards.get(row) : undefined;
  }

  perform({ id, action }) {
    const card = this.cardById(id);
    if (!card) return;
    if (action === 'play' || action === 'poster') {
      if (card.canPlay) this.playCard(card);
      return;
    }
    if (action === 'edit') return void this.openEditor(card);
    if (action === 'delete') return void this.deleteEntry(card.entry);
    if (action === 'more') this.toggleMenu(card);
  }

  performSelection(action) {
    const cards = this.view.selectedRows.map((row) => this.cards.get(row));
    if (!cards.length) return;
    if (action === 'delete' && cards.every((card) => card?.canDelete)) {
      return void this.deleteEntries(cards.map(({ entry }) => entry));
    }
    if (action === 'attach' && cards.every((card) => card?.canAttach)) {
      this.attachToChat(cards);
    }
  }

  addCard(card) {
    const row = this.view.createItem(modelOf(card));
    card.row = row;
    card.more = row.querySelector('.recording-more');
    this.cards.set(row, card);
    return row;
  }

  createRemoteRow(entry) {
    const labels = labelsOf(entry);
    const card = { entry, labels, exports: {}, canPlay: true };
    return this.addCard(card);
  }

  createRow(entry) {
    if (entry.remote) return this.createRemoteRow(entry);
    const labels = labelsOf(entry);
    const card = { entry, labels, exports: {} };
    const isFinished = isFinishedRecording(entry);
    const hasMedia = ['mp4', 'webm', 'mov', 'ogv', 'm4a'].includes(
      entry.extension,
    );
    card.canPlay = isFinished && hasMedia;
    card.canEdit =
      card.canPlay &&
      entry.size !== 0 &&
      !typeOf(entry.mime).startsWith('audio/') &&
      entry.extension !== 'm4a';
    card.canRename = isFinished;
    card.canDelete = isFinished;
    card.canAttach = Boolean(this.attach && card.canPlay);
    if (card.canPlay) {
      card.exports = this.fileExports(card);
    }
    return this.addCard(card);
  }

  playCard({ entry }) {
    return this.play(entry);
  }

  openEditor({ entry, labels }) {
    if (this.editor) return;
    this.stopPlayback();
    const details = publicationOf(entry.id)?.details;
    const initial = details ? { ...entry, videoDetails: details } : entry;
    const editor = new RecordingEditor(initial, {
      publish: this.publish
        ? (id) =>
            this.publishEdited(id).catch((error) =>
              this.setStatus(shownError(error)),
            )
        : null,
      name: trimmedOf(entry.title) || labels.name,
      library: () => this.editableSources(),
      importClip: (file, signal, onProgress) =>
        importClip(file, signal, onProgress),
      source: (part, signal, bytes) => this.editSource(part, signal, bytes),
      withSource: (parts, run) => withEditSources(parts, run),
      exportCopy: (id, extension, name, target) =>
        exportCopy(id, extension, name, target),
      close: () => {
        this.closeEditor();
        this.refresh();
      },
      saved: async (ids, status) => {
        if (this.editor === editor) this.closeEditor();
        if (!this.editor && this.root.isOpen) this.link(ids, { play: false });
        await this.refresh();
        if (status) this.setStatus(status);
      },
    });
    this.editor = editor;
    this.editorLayers?.push('recording-editor');
    editor.open();
  }

  editableSources() {
    const cards = Array.from(this.list.children, (row) => this.cards.get(row));
    return cards
      .filter((card) => card?.canEdit)
      .map(({ entry, labels }) => ({
        id: entry.id,
        name: trimmedOf(entry.title) || labels.name,
        entry,
      }));
  }

  async importFiles(files, button) {
    if (button.disabled) return;
    button.disabled = true;
    this.importing++;
    const ids = [];
    const errors = [];
    const opened = [];
    const signal = new AbortController().signal;
    try {
      for (const file of files) {
        try {
          const imported = await importVideo(file, signal);
          ids.push(imported.id);
          opened.push(imported.finish);
        } catch (error) {
          const message =
            error.name === 'QuotaExceededError'
              ? t('recording.import.full')
              : shownError(error);
          errors.push(
            t('recording.import.item', { name: file.name, reason: message }),
          );
        }
      }
      const shell = this.root.closest('xxii-app');
      const view = shell?.viewName ?? this.root.closest('.app')?.dataset.view;
      if (view === 'recordings') {
        if (ids.length) {
          this.stopPlayback();
          this.link(ids, { play: false });
        }
        await this.refresh();
        if (errors.length) this.setStatus(errors.join(' '));
      }
    } finally {
      for (const finish of opened) finish();
      this.importing--;
      button.disabled = false;
    }
  }

  attachToChat(cards) {
    this.attach?.(async () => {
      const signal = new AbortController().signal;
      const files = [];
      for (const { entry, labels } of cards) {
        const file = await this.editSource({ entry }, signal, true);
        const name = mediaNameOf(labels.name, entry.extension);
        const type = typeOf(entry.mime) || TYPES[entry.extension];
        files.push({ ...file, name, type });
      }
      return files;
    });
  }

  shareVideo({ entry, labels }) {
    const recording = entry.remote?.recording ?? entry.id;
    const { active } = captureLocalPreferences();
    try {
      const files = filesApi();
      openShareLinks(labels.name, {
        active,
        list: () => files.sharedLinks({ recording }),
        make: () => files.share({ recording }),
        show: (hash) => files.sharedLink({ hash }),
        withdraw: (hash) => files.unshare({ hash }),
      });
    } catch (error) {
      this.setStatus(shownError(error));
    }
  }

  async publishEdited(id) {
    const entry = await recordingApi().meta({ recording: id });
    if (entry) this.publishVideo({ entry, labels: labelsOf(entry) });
  }

  publishVideo({ entry, labels }) {
    const { storage, active } = captureLocalPreferences();
    const key = entry.id;
    if (this.publishing.has(key)) return;
    const scope = this.publish.destinations();
    if (!scope) return;
    const saved = publicationOf(key);
    const media = saved?.details ?? entry.videoDetails ?? {};
    const duration = entry.duration ?? 0;
    const name = saved?.name ?? labels.name;
    const shown = { ...scope, name, media: { ...media, duration } };
    publishDetails(shown, async ({ target, name, details }) => {
      if (!active() || this.publishing.has(key)) return;
      this.publishing.add(key);
      try {
        const { signal } = new AbortController();
        const source = await this.editSource({ entry }, signal, true);
        const mime = typeOf(entry.mime) || TYPES[entry.extension];
        const poster = await posterText(key, signal);
        if (!active()) {
          throw codedError(
            'recording.publish.account',
            'The publishing account changed.',
          );
        }
        writeJson(storage, PUBLICATIONS + key, { name, details });
        await this.publish.send(target, {
          ...source,
          name: mediaNameOf(name, entry.extension),
          type: mime,
          details: { ...details, name, mime, poster },
        });
      } catch (error) {
        this.setStatus(shownError(error));
      } finally {
        this.publishing.delete(key);
      }
    });
  }

  async showProperties(entry) {
    if (this.propertyDialog) return;
    const dialog = document.createElement('dialog');
    const header = document.createElement('header');
    const heading = document.createElement('h2');
    const body = document.createElement('dl');
    const status = document.createElement('p');
    const close = document.createElement('button');
    const control = new AbortController();
    const { signal } = control;
    dialog.className = 'confirm recording-properties';
    dialog.setAttribute('aria-label', t('recording.properties.title'));
    heading.textContent = t('recording.properties.title');
    status.textContent = t('recording.properties.reading');
    status.setAttribute('role', 'status');
    close.className = 'icon-btn';
    close.type = 'button';
    close.title = t('recording.properties.close');
    close.setAttribute('aria-label', close.title);
    close.append(createIcon('close'));
    close.onclick = () => dialog.close();
    header.append(heading, close);
    dialog.append(header, status, body);
    const outside = ({ target, clientX, clientY }) => {
      if (target !== dialog) return false;
      const { left, top, right, bottom } = dialog.getBoundingClientRect();
      return (
        clientX < left || clientX >= right || clientY < top || clientY >= bottom
      );
    };
    let fromBackdrop = false;
    dialog.addEventListener('pointerdown', (event) => {
      fromBackdrop = outside(event);
    });
    dialog.addEventListener('click', (event) => {
      if (fromBackdrop && outside(event)) dialog.close();
      fromBackdrop = false;
    });
    dialog.addEventListener(
      'close',
      () => {
        control.abort();
        dialog.remove();
        this.propertyDialog = null;
        this.editorLayers?.pop('recording-properties');
      },
      { once: true },
    );
    this.propertyDialog = dialog;
    document.body.append(dialog);
    this.editorLayers?.push('recording-properties');
    dialog.showModal();
    const source = () => this.editSource({ entry }, signal);
    try {
      const media = await withEditSource(entry, () =>
        videoProperties(source, signal),
      );
      const { size } = entry;
      const bitrate = Math.round((size * 8) / media.duration);
      const rows = [
        [t('recording.properties.file'), labelsOf(entry).name],
        [
          t('recording.properties.format'),
          typeOf(entry.mime) || TYPES[entry.extension],
        ],
        [t('recording.properties.duration'), timeText(media.duration)],
        [
          t('recording.properties.dimensions'),
          media.width
            ? t('recording.properties.frame', {
                width: `${media.width}`,
                height: `${media.height}`,
              })
            : t('recording.properties.audioOnly'),
        ],
        [
          t('recording.properties.size'),
          Number.isFinite(size) ? sizeText(size) : t('recording.unknown'),
        ],
        [
          t('recording.properties.bitrate'),
          bitrate
            ? t('recording.properties.kbps', { rate: bitrate })
            : t('recording.unknown'),
        ],
        [
          t('recording.properties.sound'),
          media.audio
            ? t('recording.properties.audioTrack')
            : t('recording.properties.silent'),
        ],
      ];
      status.hidden = true;
      body.replaceChildren(
        ...rows.map(([key, value]) => {
          const tile = document.createElement('div');
          const term = document.createElement('dt');
          const detail = document.createElement('dd');
          term.textContent = key;
          detail.textContent = value;
          tile.append(term, detail);
          return tile;
        }),
      );
    } catch (error) {
      if (!signal.aborted) status.textContent = shownError(error);
    }
  }

  closeProperties() {
    this.propertyDialog?.close();
  }

  requestEditorClose() {
    if (!this.editor) return true;
    this.editor.requestClose();
    return false;
  }

  closeEditor() {
    const editor = this.editor;
    if (!editor) return;
    this.editor = null;
    editor.close();
    this.editorLayers?.pop('recording-editor');
  }

  toggleMenu(card) {
    const isOwn = this.menu.isOpen && this.menu.target === card.entry.id;
    if (isOwn) return void this.menu.close();
    this.openMenu(card.row, { anchor: card.more });
  }

  openMenu(row, place) {
    const card = this.cards.get(row);
    if (!card) return;
    const { entry } = card;
    const anchor = place.anchor ?? null;
    this.menu.open({
      id: entry.id,
      items: this.menuItems(card),
      anchor,
      point: anchor ? null : place.point,
      trigger: anchor ?? card.more,
      label: t('recording.menu.actions'),
      select: (item) => this.choose(card, item),
    });
  }

  menuItems(card) {
    const { exports, entry } = card;
    const share = { action: 'share', label: t('recording.menu.share') };
    if (entry.remote) {
      const play = { action: 'play', label: t('recording.menu.play') };
      return entry.mime.startsWith('video/') ? [play, share] : [play];
    }
    const isSaving = card.row.dataset.saving !== undefined;
    const items = [
      {
        action: 'play',
        label: t('recording.menu.play'),
        disabled: !card.canPlay,
      },
    ];
    if (card.canEdit) {
      items.push({ action: 'edit', label: t('recording.menu.edit') });
      items.push(share);
      if (this.publish) {
        items.push({
          action: 'publish',
          label: t('recording.menu.publish'),
        });
      }
    }
    if (card.canPlay) {
      items.push({
        action: 'properties',
        label: t('recording.menu.properties'),
      });
      if (card.canAttach) {
        items.push({ action: 'attach', label: t('recording.menu.attach') });
      }
    }
    if (exports.download) {
      items.push({ action: 'download', label: t('recording.menu.download') });
    }
    if (exports.saveAs) {
      items.push({
        action: 'save-as',
        label: t('recording.menu.saveAs'),
        disabled: isSaving,
      });
    }
    const rename = { action: 'rename', label: t('recording.menu.rename') };
    const remove = { action: 'delete', label: t('recording.menu.delete') };
    items.push({ ...rename, disabled: !card.canRename });
    items.push({ ...remove, disabled: !card.canDelete });
    return items;
  }

  choose(card, item) {
    CARD_ACTIONS[item.action]?.(this, card, item);
  }

  fileExports(card) {
    const { entry, labels } = card;
    const { id, started, extension } = entry;
    const name = labels.isRenamed
      ? mediaNameOf(labels.name, extension)
      : exportNameOf(labels.chat, started, extension);
    const exports = {
      download: { href: downloadUrlOf(id, extension, name) },
    };
    const canWrite = globalThis.FileSystemFileHandle?.prototype.createWritable;
    if (!canWrite || !globalThis.TransformStream) return exports;
    const sourceFile = () => openSourceFile(entry);
    if (typeof globalThis.showSaveFilePicker === 'function') {
      exports.saveAs = {
        run: () =>
          this.save(card, async (progress, signal) => {
            const target = await pickExportFile(name, extension, entry.mime);
            if (!target || signal.aborted) return;
            await exportFile(await sourceFile(), target, progress, signal);
          }),
      };
    }
    return exports;
  }

  async save({ row, labels }, copy) {
    if (row.dataset.saving !== undefined) return;
    const progress = row.querySelector('.recording-export-progress');
    const control = new AbortController();
    const task = beginActivity({
      title: labels?.name || t('recording.save.title'),
      detail: t('recording.save.detail'),
      progress: 0,
      cancel: () => control.abort(),
    });
    this.setStatus('');
    row.dataset.saving = '';
    try {
      await copy((percent) => {
        if (control.signal.aborted) return;
        progress.value = percent;
        progress.hidden = false;
        task.update({ progress: percent / 100 });
      }, control.signal);
    } catch (error) {
      progress.hidden = true;
      if (error?.name !== 'AbortError') {
        this.setStatus(t('recording.save.failed'));
      }
    } finally {
      task.finish();
      delete row.dataset.saving;
    }
  }

  openRename(card) {
    this.view.beginRename(card.row, trimmedOf(card.entry.title));
  }

  async renameTo(card, title) {
    const { row, entry } = card;
    if (!title) {
      this.setStatus(t('recording.rename.empty'));
      this.view.focusRename(row);
      return;
    }
    const saved = await this.change('rename', () =>
      recordingApi().rename({ recording: entry.id, title }),
    );
    if (!saved) return;
    entry.title = title;
    card.labels = labelsOf(entry);
    card.exports = this.fileExports(card);
    this.view.paint(row, modelOf(card));
    if (this.selected === entry.id) {
      this.player.setAttribute('aria-label', card.labels.name);
    }
    this.view.finishRename(row);
  }

  async change(action, update) {
    if (this.isChanging) return false;
    this.isChanging = true;
    this.setStatus('');
    try {
      const changed = await update();
      if (!changed) this.setStatus(t('recording.inUse'));
      return changed;
    } catch {
      this.setStatus(t('recording.change.rename'));
      return false;
    } finally {
      this.isChanging = false;
    }
  }

  async removeAll() {
    if (this.isChanging) return { removed: 0, failed: 0 };
    this.isChanging = true;
    try {
      this.stopPlayback();
      return await removeRecordings(await removable());
    } finally {
      this.isChanging = false;
    }
  }

  deleteEntry(entry) {
    return this.deleteEntries([entry]);
  }

  async deleteEntries(entries) {
    if (this.isChanging) return;
    const many = entries.length > 1;
    const subject = many
      ? { count: entries.length }
      : { name: labelsOf(entries[0]).name };
    const form = many ? 'many' : 'one';
    this.isChanging = true;
    try {
      const links = await linkCountOf(entries).catch(() => 0);
      const allowed = await askConfirm({
        title: t(`recording.delete.title.${form}`, subject),
        lines: links > 0 ? [linkLineOf(links)] : [],
        action: t('recording.delete.action'),
      });
      if (!allowed) return;
      if (links > 0) await withdrawLinks(entries);
      if (entries.some(({ id }) => id === this.selected)) this.stopPlayback();
      const { removed, failed } = await removeRecordings(entries);
      if (!this.root.isOpen) return;
      if (removed) await this.refresh();
      if (failed && this.root.isOpen) {
        const message = many
          ? t('recording.delete.failedMany', {
              failed,
              count: entries.length,
            })
          : t('recording.inUse');
        this.setStatus(message);
      }
    } catch {
      if (this.root.isOpen) {
        this.setStatus(t(`recording.delete.failed.${form}`, subject));
      }
    } finally {
      this.isChanging = false;
    }
  }
}

export { Recordings, sortRecordings, labelsOf, storageText, linkLineOf };
export { measureRecordings };
