import { POSTER_FILE, TYPES, typeOf } from './recording-files.js';
import { programFileOf, recordingUrlOf } from './recording-files.js';
import { dateText, isDated, titleOf } from './recording-files.js';
import { timeText, sizeText } from './recording-files.js';
import { isExternalRecording } from './recording-files.js';
import { recordingLockOf } from './recording-files.js';
import {
  listRecordings,
  recordingApi,
  recordingFile,
} from './recording-client.js';
import { exportNameOf, downloadUrlOf, exportFile } from './recording-export.js';
import { pickExportFile } from './recording-export.js';
import { mediaNameOf } from './recording-export.js';
import { trimmedOf } from './view.js';
import { createIcon } from './icons.js';
import { Menu } from './overlays.js';
import { RecordingWriter } from './recorder.js';
import { RecordingEditor } from './recording-editor.js';
import { importVideo, videoProperties } from './video-library.js';
import { VideoShares } from './video-share.js';
import { MAX_POSTER, publishDetails } from './video-metadata.js';
import { readJson, writeJson } from './view.js';
import { captureLocalPreferences, preferences } from './preferences.js';
import { estimate, usageText } from './storage-usage.js';
import { remoteRecordingOf, remoteLabelOf } from './file-client.js';
import './recordings-library.js';
import { beginActivity } from './activity.js';
import { askConfirm } from './confirm-dialog.js';

const CARD_ACTIONS = {
  play: (list, card) => list.playCard(card),
  edit: (list, card) => list.openEditor(card),
  share: (list, card) => list.shareVideo(card),
  publish: (list, card) => list.publishVideo(card),
  seed: (list, card) => list.resumeVideo(card),
  'stop-seed': (list, card) => list.stopVideo(card),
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
  recording: 'recording',
  paused: 'paused',
  interrupted: 'interrupted',
};
const UNEXPECTED_END = 'Recording ended unexpectedly';
const STORAGE_UNAVAILABLE = 'Browser storage estimate unavailable';
const REPAIR_CHANNEL = 'xxii-recording-repair';
const PUBLICATIONS = 'xxii:published-recordings:';

const publicationOf = (id) => readJson(preferences, PUBLICATIONS + id);

const seedingOf = (shares, key, saved) =>
  shares.isSeeding(key) || Boolean(saved?.url && shares.isPublished(saved.url));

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
      const image = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.65),
      );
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
  const chat = trimmedOf(meta.chatName) || trimmedOf(meta.chat) || 'No chat';
  const saved = trimmedOf(meta.title);
  const isDefault = hasDate && saved === titleOf(chat, started);
  const isRenamed = saved !== '' && !isDefault;
  const date = hasDate ? dateText(started, now) : 'Unknown date';
  const sizeLabel = Number.isFinite(size) ? sizeText(size) : 'Unknown size';
  const parts = isRenamed ? [chat, date, sizeLabel] : [date, sizeLabel];
  return {
    title: isRenamed ? saved : chat,
    chat,
    isRenamed,
    name: isRenamed ? saved : `${chat} ${date}`,
    date,
    duration: Number.isFinite(duration)
      ? timeText(duration)
      : 'Unknown duration',
    size: sizeLabel,
    meta: parts.join(' · '),
    badge: Object.hasOwn(BADGES, state) ? BADGES[state] : '',
  };
};

const storageText = (capacity) =>
  capacity && Number.isFinite(capacity.usage)
    ? usageText({ total: capacity.usage, quota: capacity.quota ?? 0 })
    : STORAGE_UNAVAILABLE;

const canChange = (meta) =>
  !isExternalRecording(meta) &&
  (meta?.state === 'done' || meta?.state === 'interrupted');

const removable = async () => (await listRecordings()).filter(canChange);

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

const modelOf = (card) => {
  const { entry, labels } = card;
  const isInterrupted = entry.state === 'interrupted';
  return {
    id: entry.id,
    title: labels.title,
    size: entry.size,
    meta: labels.meta,
    source: entry.remote ? remoteLabelOf(entry.remote) : '',
    duration: labels.duration,
    showDuration: Number.isFinite(entry.duration),
    badge: labels.badge,
    badgeTitle: isInterrupted ? UNEXPECTED_END : '',
    seeding: Boolean(card.seeding),
    playLabel: `Play ${labels.name}`,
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
  element.setAttribute('aria-label', 'Recording actions');
  document.body.append(element);
  return new Menu(element, overlay);
};

class Recordings {
  constructor(root, onRepair, overlay = {}, onList = null, hooks = {}) {
    this.root = root;
    this.onList = onList;
    this.attach = hooks.attach;
    this.publish = hooks.publish;
    this.remote = hooks.remote;
    this.publishing = new Set();
    this.linked = null;
    this.view = root.querySelector('xxii-recordings-library');
    this.list = this.view.list;
    this.storage = this.view.storage;
    this.status = this.view.status;
    this.repairStatus = this.view.repairStatus;
    this.player = this.view.player;
    this.selected = '';
    this.playRequest = 0;
    this.revision = 0;
    this.isChanging = false;
    this.importing = 0;
    this.cards = new WeakMap();
    this.editor = null;
    this.editorLayers = overlay.layers;
    this.shares = new VideoShares(overlay.layers);
    this.shares.onChange = () => this.paintSeeds();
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
          isRemote
            ? 'This recording is not available from your devices yet.'
            : 'Could not play this recording.',
        );
      }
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
        notice = 'Some interrupted recordings could not be repaired.';
      }
    } catch (error) {
      notice = `Recording repair could not run. ${error.message}.`;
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
      this.setStatus('Browser storage for recordings is unavailable.');
      return;
    }
    const capacity = estimate(storage);
    try {
      const found = await listRecordings();
      const entries = sortRecordings(
        found.filter((entry) => !isExternalRecording(entry)),
      );
      if (revision !== this.revision) return;
      const shown = await this.withRemote(entries);
      if (revision !== this.revision) return;
      if (this.selected && !shown.some((item) => item.id === this.selected)) {
        this.stopPlayback();
      }
      this.view.replaceItems(shown.map((entry) => this.createRow(entry)));
      this.setStatus(shown.length > 0 ? '' : 'No recordings yet.');
      this.onList?.(entries.filter(canChange).map(({ id }) => id));
      this.showLinked();
      this.refreshStorage(capacity, revision);
    } catch {
      if (revision === this.revision) {
        this.setStatus('Could not read the recordings in browser storage.');
        this.refreshStorage(capacity, revision);
      }
    }
  }

  async withRemote(entries) {
    if (!this.remote) return entries;
    try {
      const items = await this.remote.list();
      return sortRecordings([...entries, ...items.map(remoteRecordingOf)]);
    } catch {
      return entries;
    }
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
    this.shares.closeDialog();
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
    this.playRequest++;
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
      this.setStatus('Recording playback is unavailable. Reload to try again.');
      return;
    }
    this.setStatus('');
    this.stopPlayback();
    const request = this.playRequest;
    this.selected = entry.id;
    const isCurrent = () => request === this.playRequest;
    let url = recordingUrlOf(entry.id, programFileOf(entry.extension));
    if (entry.remote) {
      const { fileId } = entry.remote;
      const found = await this.remoteUrl(fileId);
      if (!isCurrent()) return;
      if (!found) return void this.stopPlayback();
      url = found;
    }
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

  async remoteUrl(fileId) {
    try {
      const reply = await this.remote.url(fileId);
      return reply.url;
    } catch {
      this.setStatus('This recording is not available from your devices yet.');
      return null;
    }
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
    const cards = this.view.selection.map((id) => this.cardById(id));
    if (!cards.length) return;
    if (action === 'delete' && cards.every((card) => card?.canDelete)) {
      return void this.deleteEntries(cards.map(({ entry }) => entry));
    }
    if (action === 'attach' && cards.every((card) => card?.canAttach)) {
      this.attachToChat(cards);
    }
  }

  createRemoteRow(entry) {
    const labels = labelsOf(entry);
    const card = { entry, labels, exports: {}, canPlay: true };
    this.markSeeding(card);
    const row = this.view.createItem(modelOf(card));
    card.row = row;
    card.more = row.querySelector('.recording-more');
    this.cards.set(row, card);
    return row;
  }

  createRow(entry) {
    if (entry.remote) return this.createRemoteRow(entry);
    const labels = labelsOf(entry);
    const card = { entry, labels, exports: {} };
    const isFinished = canChange(entry);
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
    this.markSeeding(card);
    const row = this.view.createItem(modelOf(card));
    card.row = row;
    card.more = row.querySelector('.recording-more');
    this.cards.set(row, card);
    return row;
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
              this.setStatus(error.message),
            )
        : null,
      name: trimmedOf(entry.title) || labels.name,
      library: () => this.editableSources(),
      importClip: (file, signal, onProgress) =>
        this.importClip(file, signal, onProgress),
      source: (part, signal, bytes) => this.editSource(part, signal, bytes),
      withSource: (parts, run) => this.withEditSources(parts, run),
      exportCopy: (id, extension, name, target) =>
        this.exportCopy(id, extension, name, target),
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

  async importClip(file, signal, onProgress) {
    const imported = await importVideo(file, signal, { onProgress });
    try {
      const entry = await recordingApi().meta({ recording: imported.id });
      if (!entry) throw new Error('Could not open the imported video.');
      return { entry, finish: imported.finish };
    } catch (error) {
      imported.finish();
      throw error;
    }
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
              ? 'Browser storage is full. Free some space and try again.'
              : error.message;
          errors.push(`${file.name}. ${message}`);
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

  withEditSources(parts, run) {
    const entries = new Map(
      parts.filter(({ entry }) => entry).map(({ entry }) => [entry.id, entry]),
    );
    const locks = [...entries.keys()].sort();
    const next = (i) =>
      i === locks.length
        ? run()
        : this.withEditSource(entries.get(locks[i]), () => next(i + 1));
    return next(0);
  }

  async withEditSource(entry, run) {
    if (!navigator.locks?.request) {
      throw new Error('Recording locks are unavailable.');
    }
    return withRecording(entry.id, { mode: 'shared' }, async (lock) => {
      if (!lock) throw new Error('The recording is still open.');
      if (!canChange(await recordingApi().meta({ recording: entry.id }))) {
        throw new Error('The recording is still open.');
      }
      return run();
    });
  }

  async editSource(part, signal, bytes = false) {
    signal.throwIfAborted();
    const { entry } = part;
    if (!bytes && navigator.serviceWorker?.controller) {
      return recordingUrlOf(entry.id, programFileOf(entry.extension));
    }
    return this.sourceFile(entry);
  }

  async exportCopy(id, extension, name, target) {
    if (target) {
      const file = await this.sourceFile({ id, extension });
      await exportFile(file, target, () => {});
      return;
    }
    const link = document.createElement('a');
    link.href = downloadUrlOf(id, extension, name);
    link.download = name;
    link.click();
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

  videoSource({ entry, labels }) {
    const { id: key, duration } = entry;
    const mime = typeOf(entry.mime) || TYPES[entry.extension];
    const source = (signal) => this.editSource({ entry }, signal, true);
    const poster = (signal) => sharePoster(key, signal);
    return { key, name: labels.name, mime, source, poster, duration };
  }

  shareVideo(card) {
    const video = this.videoSource(card);
    const saved = publicationOf(video.key);
    const details = saved?.details ?? card.entry.videoDetails;
    this.shares.open({ ...video, details });
  }

  async publishEdited(id) {
    const entry = await recordingApi().meta({ recording: id });
    if (entry) this.publishVideo({ entry, labels: labelsOf(entry) });
  }

  async publishVideo(card) {
    const { storage, active } = captureLocalPreferences();
    const video = this.videoSource(card);
    if (this.publishing.has(video.key)) return;
    const scope = this.publish.destinations();
    if (!scope) return;
    const saved = publicationOf(video.key);
    const media = saved?.details ?? card.entry.videoDetails ?? {};
    publishDetails(
      {
        ...scope,
        name: saved?.name ?? video.name,
        media: { ...media, duration: video.duration ?? 0 },
      },
      async ({ target, name, details }) => {
        if (!active() || this.publishing.has(video.key)) return;
        this.publishing.add(video.key);
        this.setStatus('Preparing video for peer-to-peer sharing…');
        try {
          const shared = await this.shares.publish({ ...video, name, details });
          if (!active()) throw new Error('The publishing account changed.');
          const saved = writeJson(storage, PUBLICATIONS + video.key, {
            name,
            ...shared,
          });
          if (!saved) throw new Error('Could not save publication details.');
          await this.publish.send(target, shared.url, name, shared.details);
          this.setStatus('Video published. This tab is seeding it.');
        } catch (error) {
          this.setStatus(error.message);
        } finally {
          this.publishing.delete(video.key);
        }
      },
    );
  }

  async resumeVideo(card) {
    const video = this.videoSource(card);
    const saved = publicationOf(video.key);
    if (!saved || this.publishing.has(video.key)) return;
    this.publishing.add(video.key);
    this.setStatus('Preparing video for peer-to-peer sharing…');
    try {
      await this.shares.publish({ ...video, ...saved });
      this.setStatus('This tab is seeding the published video.');
    } catch (error) {
      this.setStatus(error.message);
    } finally {
      this.publishing.delete(video.key);
    }
  }

  stopVideo(card) {
    const { key } = this.videoSource(card);
    const saved = publicationOf(key);
    let stopped = false;
    if (this.shares.isSeeding(key)) {
      this.shares.stop(key);
      stopped = true;
    }
    if (saved && this.shares.isPublished(saved.url)) {
      this.shares.stopPublished(saved.url);
      stopped = true;
    }
    if (stopped) this.setStatus('Stopped seeding from this tab.');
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
    dialog.setAttribute('aria-label', 'Media properties');
    heading.textContent = 'Media properties';
    status.textContent = 'Reading media…';
    status.setAttribute('role', 'status');
    close.className = 'icon-btn';
    close.type = 'button';
    close.title = 'Close media properties';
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
      const media = await this.withEditSource(entry, () =>
        videoProperties(source, signal),
      );
      const { size } = entry;
      const bitrate = Math.round((size * 8) / media.duration);
      const rows = [
        ['File', labelsOf(entry).name],
        ['Format', typeOf(entry.mime) || TYPES[entry.extension]],
        ['Duration', timeText(media.duration)],
        [
          'Dimensions',
          media.width ? `${media.width} × ${media.height}` : 'Audio only',
        ],
        ['Size', Number.isFinite(size) ? sizeText(size) : 'Unknown'],
        ['Average bitrate', bitrate ? `${bitrate} kbps` : 'Unknown'],
        ['Sound', media.audio ? 'Audio track' : 'Silent'],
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
      if (!signal.aborted) status.textContent = error.message;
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
      label: 'Recording actions',
      select: (item) => this.choose(card, item),
    });
  }

  menuItems(card) {
    const { exports, entry } = card;
    if (entry.remote) return [{ action: 'play', label: 'Play' }];
    const isSaving = card.row.dataset.saving !== undefined;
    const items = [{ action: 'play', label: 'Play', disabled: !card.canPlay }];
    if (card.canEdit) {
      items.push({ action: 'edit', label: 'Edit' });
      items.push({ action: 'share', label: 'Share video' });
      if (this.publish) {
        items.push({ action: 'publish', label: 'Publish to chat or feed…' });
      }
    }
    const { key } = this.videoSource(card);
    const saved = publicationOf(key);
    if (seedingOf(this.shares, key, saved)) {
      items.push({ action: 'stop-seed', label: 'Stop seeding' });
    } else if (saved && card.canEdit) {
      items.push({ action: 'seed', label: 'Resume seeding published video' });
    }
    if (card.canPlay) {
      items.push({ action: 'properties', label: 'Properties' });
      if (card.canAttach) {
        items.push({ action: 'attach', label: 'Attach to chat' });
      }
    }
    if (exports.download) items.push({ action: 'download', label: 'Download' });
    if (exports.saveAs) {
      items.push({ action: 'save-as', label: 'Save as…', disabled: isSaving });
    }
    const rename = { action: 'rename', label: 'Rename' };
    const remove = { action: 'delete', label: 'Delete' };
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
    const sourceFile = () => this.sourceFile(entry);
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

  async sourceFile(entry) {
    const current = await recordingApi().meta({ recording: entry.id });
    if (!canChange(current)) throw new Error('The recording is not available');
    return recordingFile(current);
  }

  async save({ row, labels }, copy) {
    if (row.dataset.saving !== undefined) return;
    const progress = row.querySelector('.recording-export-progress');
    const control = new AbortController();
    const task = beginActivity({
      title: labels?.name || 'Recording',
      detail: 'Saving',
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
        this.setStatus('Could not save this recording.');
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
      this.setStatus('Enter a title for the recording.');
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
    this.markSeeding(card);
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
      if (!changed) this.setStatus('The recording is in use or unavailable.');
      return changed;
    } catch {
      this.setStatus(`Could not ${action} this recording.`);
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
      ? `${entries.length} selected recordings`
      : `“${labelsOf(entries[0]).name}”`;
    this.isChanging = true;
    try {
      const allowed = await askConfirm({
        title: `Delete ${subject} from browser storage?`,
        lines: [],
        action: 'delete',
      });
      if (!allowed) return;
      if (entries.some(({ id }) => id === this.selected)) this.stopPlayback();
      const { removed, failed } = await removeRecordings(entries);
      if (!this.root.isOpen) return;
      if (removed) await this.refresh();
      if (failed && this.root.isOpen) {
        const message = many
          ? `Could not delete ${failed} of ${entries.length} recordings.`
          : 'The recording is in use or unavailable.';
        this.setStatus(message);
      }
    } catch {
      if (this.root.isOpen) {
        this.setStatus(`Could not delete ${subject}.`);
      }
    } finally {
      this.isChanging = false;
    }
  }

  markSeeding(card) {
    const { entry } = card;
    card.seeding = entry.remote
      ? false
      : seedingOf(this.shares, entry.id, publicationOf(entry.id));
  }

  paintSeeds() {
    for (const row of this.list.children) {
      const card = this.cards.get(row);
      if (!card) continue;
      this.markSeeding(card);
      this.view.paint(row, modelOf(card));
    }
  }
}

export { Recordings, sortRecordings, labelsOf, storageText, seedingOf };
export { measureRecordings };
