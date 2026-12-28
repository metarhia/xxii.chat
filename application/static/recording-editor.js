import { askConfirm } from './confirm-dialog.js';
import { createEditorView, cutRowOf, CLOSE } from './recording-editor-view.js';
import { createIcon } from './icons.js';
import { partitionPoint } from './metautil.js';
import {
  initialEdit,
  timelineOf,
  partsOf,
  segmentsOf,
  remapEdit,
} from './recording-edit-logic.js';
import {
  EditHistory,
  timeInputOf,
  timeFromInput,
} from './recording-edit-logic.js';
import { PartPlayer, readPart, playUntil } from './recording-edit-media.js';
import { editFormatOf, sameFormatOf } from './recording-edit-render.js';
import { openRemux } from './recording-remux-client.js';
import { saveEdit } from './recording-edit-save.js';
import {
  editOptionsOf,
  changedOptions,
  optionsError,
} from './video-edit-options.js';
import {
  outputFrameOf,
  drawVideoFrame,
  encodingOf,
} from './video-edit-options.js';
import { findSilentCuts, levelsOf } from './video-edit-silence.js';
import { AUDIO_WINDOW_MS } from './recording-audio-cache.js';
import { beginActivity, eachPercent } from './activity.js';
import { isVideoFile } from './video-library.js';
import { pickExportFile, mediaNameOf } from './recording-export.js';
import { timeText } from './recording-files.js';
import { inlineStep, paintRange, syncChildren } from './view.js';
import { RecordingTimeline } from './recording-timeline.js';
import { editChapters, remapTracks, detailsOf } from './video-metadata.js';
import { textError, shownError } from './coded-error.js';
import { plain, t } from './locale.js';
import { isLocking } from './session-client.js';

const TIME_KEYS = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
const CUT_MOVES = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};
const EDGES = ['start', 'end'];
const DEFAULT_CUT_MS = 1000;
const KEY_STEP_MS = 100;
const WAVEFORM_REFRESH_MS = 500;
const SAVE_SHARE = 0.9;
const SEAL_PROGRESS = 0.96;
const SOUND_REFUSED = 'recording.error.soundLayout';

const shown = (error) => {
  if (typeof error !== 'string') return shownError(error);
  return error.startsWith('recording.') ? t(error) : error;
};

const spanSaveStatus = (saved, total) =>
  saved < total
    ? t('recording.editor.spansSaved', { saved, count: total })
    : '';
const PICTURE_OPTIONS = [
  'aspect',
  'rotation',
  'mirror',
  'resolution',
  'cropLeft',
  'cropRight',
  'cropTop',
  'cropBottom',
];

const positioned = (node, start, end, duration) => {
  node.style.left = `${(100 * start) / duration}%`;
  if (end !== null) node.style.width = `${(100 * (end - start)) / duration}%`;
};

const descriptorOf = (entry) => ({
  index: 0,
  localIndex: 0,
  entry,
  key: crypto.randomUUID(),
  name: entry.title,
});

const optionValue = (input) => {
  if (input.type === 'checkbox') return input.checked;
  if (
    input.type === 'number' ||
    ['speed', 'rotation', 'resolution'].includes(input.dataset.option)
  ) {
    return Number(input.value);
  }
  return input.value;
};

class RecordingEditor {
  constructor(entry, hooks) {
    this.entry = entry;
    this.hooks = hooks;
    this.view = createEditorView();
    this.dialog = this.view.dialog;
    this.video = this.dialog.querySelector('video');
    this.player = new PartPlayer(this.video, hooks.source);
    this.handles = new Map();
    this.cutRows = [];
    this.waveforms = new Map();
    this.optionInputs = this.dialog.querySelectorAll('[data-option]');
    this.nodes = Object.fromEntries(
      [...this.dialog.querySelectorAll('[data-edit]')].map((node) => [
        node.dataset.edit,
        node,
      ]),
    );
    this.nodes.title.textContent = hooks.name;
    this.nodes['copy-title'].value = plain('recording.editor.editedName', {
      name: hooks.name,
    });
    this.lifetime = new AbortController();
    this.work = Promise.resolve();
    this.tab = 'cuts';
    this.time = 0;
    this.cutIndex = -1;
    this.saving = null;
    this.closed = false;
    this.finalizing = false;
    this.asking = false;
    this.timelineView = new RecordingTimeline(
      this.nodes,
      {
        seek: (time) => this.seek(time),
        range: (range, commit) => this.drawCut(range, commit),
      },
      this.lifetime.signal,
    );
    this.retry = () => this.load();
    this.setStatus(t('recording.editor.loading'));
    this.bind();
  }

  open() {
    this.view.open();
    this.load();
  }

  async load() {
    const signal = this.lifetime.signal;
    this.nodes.retry.hidden = true;
    this.setStatus(t('recording.editor.loading'));
    try {
      const parts = partsOf(
        await this.measure([descriptorOf(this.entry)], signal),
      );
      signal.throwIfAborted();
      this.original = parts;
      this.history = new EditHistory(initialEdit(parts.at(-1).end));
      this.nodes.body.hidden = false;
      this.setStatus('');
      this.paint();
      this.seek(0);
      this.loadWaveforms();
    } catch (error) {
      if (signal.aborted) return;
      this.player.clear();
      this.setStatus(shown(error));
      this.nodes.retry.hidden = false;
    }
  }

  async measure(descriptors, signal) {
    return this.hooks.withSource(descriptors, async () => {
      const probe = new PartPlayer(
        document.createElement('video'),
        this.hooks.source,
      );
      const measured = [];
      try {
        for (const part of descriptors) {
          measured.push(await readPart(probe, part, signal));
        }
        return measured;
      } finally {
        probe.clear();
      }
    });
  }

  stopWaveforms() {
    this.waveformJob?.controller.abort();
    return this.waveformJob?.done;
  }

  loadWaveforms() {
    if (this.lifetime.signal.aborted || this.tool || this.saving) return;
    const previous = this.stopWaveforms();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const done = Promise.resolve(previous).then(() =>
      this.paintWaveforms(signal),
    );
    this.waveformJob = { controller, done };
  }

  async paintWaveforms(signal) {
    if (signal.aborted) return;
    const { parts, waveforms, timelineView } = this;
    const keys = new Set(parts.map(({ key }) => key));
    for (const key of waveforms.keys()) {
      if (!keys.has(key)) waveforms.delete(key);
    }
    timelineView.setWaveform(parts, waveforms);
    for (const part of parts) {
      if (signal.aborted) return;
      if (!part.audio || waveforms.has(part.key)) continue;
      let last = 0;
      const sampled = (levels) => {
        const time = (levels.length / 2) * AUDIO_WINDOW_MS;
        if (signal.aborted || time - last < WAVEFORM_REFRESH_MS) return;
        last = time;
        timelineView.setWaveform(parts, waveforms, { key: part.key, levels });
      };
      try {
        const levels = await this.hooks.withSource([part], () =>
          levelsOf(
            part,
            this.hooks.source,
            signal,
            (time) => {
              if (this.silenceProgress) this.showToolProgress(time);
            },
            sampled,
          ),
        );
        if (signal.aborted) return;
        waveforms.set(part.key, levels);
      } catch {
        if (signal.aborted) return;
      }
      timelineView.setWaveform(parts, waveforms);
    }
  }

  get draft() {
    return this.history.draft;
  }

  get parts() {
    return this.history?.draft.sourceParts ?? this.original;
  }

  get duration() {
    return this.parts?.at(-1)?.end ?? 0;
  }

  get chapterMarks() {
    return this.draft.chapterMarks;
  }

  get dirty() {
    if (!this.history) return false;
    const { start, end, cuts } = this.draft;
    return (
      start !== 0 ||
      end !== this.duration ||
      this.clipsChanged ||
      changedOptions(editOptionsOf(this.draft)) ||
      Boolean(cuts.length || this.chapterMarks)
    );
  }

  get clipsChanged() {
    return (
      this.parts.length !== this.original.length ||
      this.parts.some(({ key }, index) => key !== this.original[index]?.key)
    );
  }

  bind() {
    const { nodes, view } = this;
    const actions = {
      retry: () => this.retry(),
      play: () => this.play(),
      'new-cut': () => this.newCut(),
      undo: () => this.restore('undo'),
      redo: () => this.restore('redo'),
      discard: () => this.discard(),
      save: () => this.save(),
      'save-spans': () => this.save({ spans: true }),
      publish: () => this.save({ publish: true }),
      chapters: () => this.openChapters(),
      'save-as': () => this.save({ toFile: true }),
      'add-videos': () => nodes['video-files'].click(),
      'add-recording': () => this.addRecording(),
      silence: () => this.cutSilence(),
      'cancel-save': () => (this.saving ?? this.tool)?.abort(),
    };
    for (const [name, action] of Object.entries(actions)) {
      nodes[name].onclick = action;
    }
    this.setPlaying(false);
    nodes.undo.append(createIcon('undo'));
    nodes.redo.append(createIcon('redo'));
    nodes['zoom-fit'].append(createIcon('fit'));
    nodes.scrub.oninput = () => {
      const time = Number(nodes.scrub.value);
      this.seek(time);
      this.timelineView.reveal(time);
    };
    nodes['cut-mode'].onchange = () => this.paintSave();
    nodes['copy-title'].oninput = () => this.paintSave();
    nodes.speed.oninput = () => this.paintSpeed();
    nodes['preview-speed'].onchange = () => {
      this.video.playbackRate = Number(nodes['preview-speed'].value);
    };
    nodes['video-files'].onchange = () => {
      const files = Array.from(nodes['video-files'].files);
      nodes['video-files'].value = '';
      if (files.length > 0) {
        this.importClips(files.filter(isVideoFile));
      }
    };
    for (const input of this.optionInputs) {
      input.onchange = () => this.updateOption(input);
    }
    nodes['add-recording'].disabled = !this.hooks.library().length;
    for (const edge of EDGES) this.bindHandle(edge);
    this.bindTabs();
    view.addEventListener(CLOSE, () => this.requestClose(), {
      signal: this.lifetime.signal,
    });
    window.addEventListener(
      'beforeunload',
      (event) => {
        if (!this.dirty && !this.saving) return;
        if (isLocking(document)) return;
        event.preventDefault();
        event.returnValue = true;
      },
      { signal: this.lifetime.signal },
    );
  }

  bindTabs() {
    const list = this.dialog.querySelector('[role="tablist"]');
    this.tabs = [...list.querySelectorAll('[role="tab"]')];
    for (const tab of this.tabs) {
      tab.onclick = () => {
        this.tab = tab.dataset.editorTab;
        this.paintTabs();
      };
    }
    list.onkeydown = (event) => {
      const tabs = this.tabs;
      const index = tabs.indexOf(event.target);
      if (index === -1) return;
      const step = inlineStep(list, 1);
      const destinations = {
        ArrowLeft: (index - step + tabs.length) % tabs.length,
        ArrowRight: (index + step + tabs.length) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const target = tabs[destinations[event.key]];
      if (!target) return;
      event.preventDefault();
      target.click();
      target.focus();
    };
  }

  paintTabs() {
    for (const tab of this.tabs) {
      const name = tab.dataset.editorTab;
      const selected = name === this.tab;
      const panel = this.dialog.querySelector(`#recording-panel-${name}`);
      tab.classList.toggle('open', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
  }

  updateOption(input) {
    const options = {
      ...editOptionsOf(this.draft),
      [input.dataset.option]: optionValue(input),
    };
    this.history.apply({ ...this.draft, options });
    this.paint();
    this.seek(this.time);
  }

  paintSpeed() {
    const { speed } = this.nodes;
    const value = Number(speed.value);
    paintRange(speed);
    speed.setAttribute(
      'aria-valuetext',
      t('recording.editor.speedAria', { speed: value }),
    );
    this.nodes['speed-value'].value = t('recording.editor.speedValue', {
      speed: value,
    });
  }

  addRecording() {
    const recordings = this.hooks.library();
    if (!recordings.length) return;
    const dialog = this.nodes['insert-dialog'];
    this.nodes['insert-list'].replaceChildren(
      ...recordings.map(({ id, name, entry }) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'link-btn';
        button.dataset.id = id;
        button.textContent = name;
        button.onclick = () => {
          dialog.close();
          this.runTool(t('recording.editor.readingClip'), (signal) =>
            this.addParts([descriptorOf(entry)], signal),
          );
        };
        item.append(button);
        return item;
      }),
    );
    dialog.showModal();
  }

  async runTool(title, run, useWaveforms = false) {
    if (this.tool || this.saving) return;
    this.commitFocusedCut();
    const waveform = useWaveforms
      ? this.waveformJob?.done
      : this.stopWaveforms();
    const control = new AbortController();
    const signal = AbortSignal.any([control.signal, this.lifetime.signal]);
    this.tool = control;
    this.silenceProgress = useWaveforms;
    if (useWaveforms) {
      control.signal.addEventListener('abort', () => this.stopWaveforms(), {
        once: true,
      });
    }
    this.playback?.abort();
    this.setPlaying(false);
    this.nodes.body.disabled = true;
    this.nodes['save-status'].hidden = false;
    this.nodes['cancel-save'].disabled = false;
    const bar = this.nodes.progress;
    if (useWaveforms) {
      bar.removeAttribute('value');
    } else {
      bar.max = 1;
      bar.value = 0;
    }
    this.setStatus(title);
    try {
      await Promise.all([waveform, this.work]);
      signal.throwIfAborted();
      await run(signal);
    } catch (error) {
      if (!this.lifetime.signal.aborted) {
        this.setStatus(
          signal.aborted ? t('recording.editor.canceled') : shown(error),
        );
      }
    } finally {
      this.tool = null;
      this.silenceProgress = false;
      this.nodes.body.disabled = false;
      this.nodes['save-status'].hidden = true;
      this.paintSave();
      this.loadWaveforms();
    }
  }

  showToolProgress(time) {
    this.nodes.progress.max = this.duration;
    this.nodes.progress.value = time;
  }

  showUpload(ratio) {
    const bar = this.nodes.progress;
    bar.max = 1;
    bar.value = ratio;
  }

  importClips(files) {
    if (!files.length) {
      this.setStatus(t('recording.editor.chooseVideo'));
      return;
    }
    this.runTool(t('recording.editor.importing'), async (signal) => {
      const descriptors = [];
      const opened = [];
      try {
        for (const file of files) {
          this.showUpload(0);
          const imported = await this.hooks.importClip(file, signal, (ratio) =>
            this.showUpload(ratio),
          );
          opened.push(imported.finish);
          const entry = imported.entry;
          descriptors.push({ ...descriptorOf(entry), name: file.name });
        }
        await this.addParts(descriptors, signal);
        await this.work;
      } finally {
        for (const finish of opened) finish();
      }
    });
  }

  async addParts(descriptors, signal) {
    const parts = await this.measure(descriptors, signal);
    signal.throwIfAborted();
    this.replaceParts([...this.parts, ...parts]);
  }

  replaceParts(items) {
    this.playback?.abort();
    const parts = partsOf(items);
    const draft = remapEdit(this.draft, this.parts, parts);
    this.history.apply({ ...draft, sourceParts: parts });
    this.resetCuts();
    this.seek(0);
    if (!this.tool) this.loadWaveforms();
  }

  cutSilence() {
    const controls = this.nodes['pause-controls'];
    if (controls.hidden) return;
    const minimum = Number(this.nodes['pause-minimum'].value);
    this.runTool(
      t('recording.editor.detecting'),
      async (signal) => {
        const cuts = await this.hooks.withSource(this.parts, () =>
          findSilentCuts(
            this.parts,
            this.hooks.source,
            minimum,
            signal,
            (time) => this.showToolProgress(time),
            this.waveforms,
          ),
        );
        signal.throwIfAborted();
        controls.hidden = true;
        const combined = [...this.draft.cuts, ...cuts];
        const draft = { ...this.draft, cuts: combined };
        const next = timelineOf(this.duration, draft);
        if (
          !cuts.length ||
          next.error ||
          next.duration === timelineOf(this.duration, this.draft).duration
        ) {
          this.setStatus(t('recording.editor.noSilence'));
          return;
        }
        this.history.apply(draft);
        this.cutIndex = -1;
        this.paint();
        this.setStatus(
          t('recording.editor.silenceMarked', { count: cuts.length }),
        );
      },
      true,
    );
  }

  bindHandle(edge) {
    const handle = this.dialog.querySelector(`[data-handle="cut-${edge}"]`);
    handle.setAttribute('role', 'slider');
    this.handles.set(edge, handle);
    handle.onkeydown = (event) => {
      const direct = TIME_KEYS[event.key];
      if (!direct && !['Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const cut = this.draft.cuts[this.cutIndex];
      const move = cut[edge] + direct * (event.shiftKey ? 1000 : KEY_STEP_MS);
      const boundary = event.key === 'Home' ? 0 : this.duration;
      const time = direct ? move : boundary;
      this.moveEdge(edge, this.clampTime(cut, edge, time));
    };
    this.timelineView.bindDrag(handle, () => {
      handle.focus({ preventScroll: true });
      const cut = this.draft.cuts[this.cutIndex];
      this.drag = { edge, time: cut[edge] };
      const move = (time) => {
        this.drag.time = this.clampTime(cut, edge, time);
        this.paintRanges();
        this.seek(this.drag.time);
      };
      const end = (time, commit) => {
        this.drag = null;
        if (commit) this.moveEdge(edge, this.clampTime(cut, edge, time));
        else this.paintRanges();
      };
      return { move, end };
    });
  }

  clampTime({ start, end }, edge, time) {
    if (edge === 'start') return Math.max(0, Math.min(end - 1, time));
    return Math.max(start + 1, Math.min(this.duration, time));
  }

  moveEdge(edge, time) {
    const index = this.cutIndex;
    const row = this.cutRows[index];
    row[edge].value = timeInputOf(time);
    this.applyCutInput(row, edge);
  }

  applyCutInput(row, edge) {
    const index = this.cutRows.indexOf(row);
    const start = timeFromInput(row.start.value);
    const end = timeFromInput(row.end.value);
    const validStart = Number.isSafeInteger(start) && start < this.duration;
    const validEnd =
      Number.isSafeInteger(end) && end > 0 && end <= this.duration;
    const reversed = validStart && validEnd && start >= end;
    row.invalid = !validStart || !validEnd || reversed;
    row.start.setAttribute('aria-invalid', String(!validStart || reversed));
    row.end.setAttribute('aria-invalid', String(!validEnd || reversed));
    this.paintCutStatus();
    if (row.invalid) {
      if (this.playing) this.seek(this.time);
      this.paintSave();
      return;
    }
    this.applyCut(index, { start, end });
    const time = edge === 'start' ? start : end;
    this.seek(time);
    this.timelineView.reveal(time);
  }

  paintCutStatus() {
    this.setStatus(
      this.cutRows.some(({ invalid }) => invalid)
        ? t('recording.editor.range')
        : '',
    );
  }

  commitFocusedCut() {
    const input = document.activeElement;
    if (this.nodes.cuts.contains(input) && input.matches('input')) {
      input.blur();
    }
  }

  applyCut(index, cut) {
    const cuts = this.draft.cuts.slice();
    cuts[index] = cut;
    this.history.apply({ ...this.draft, cuts });
    const isEarlier = (item) => item.end < cut.start;
    this.cutIndex = partitionPoint(this.draft.cuts, isEarlier);
    const row = this.cutRows[index];
    if (row) row.cut = this.draft.cuts[this.cutIndex];
    this.paint();
  }

  newCut(range) {
    this.commitFocusedCut();
    const { duration, time } = this;
    const start =
      time === duration ? Math.max(0, duration - DEFAULT_CUT_MS) : time;
    const cut = range ?? {
      start,
      end: Math.min(duration, start + DEFAULT_CUT_MS),
    };
    if (this.playing) this.seek(time);
    this.applyCut(this.draft.cuts.length, cut);
    this.openCut(this.cutRows[this.cutIndex]);
  }

  drawCut(range, commit) {
    this.drawnCut = commit ? null : range;
    if (commit && range && range.end > range.start) this.newCut(range);
    else this.paintRanges();
  }

  openCut(row, cell = 'start') {
    this.commitFocusedCut();
    if (!row.element.isConnected) return;
    this.tab = 'cuts';
    this.paintTabs();
    row.element.scrollIntoView({ block: 'nearest' });
    if (document.activeElement === row[cell]) {
      this.timelineView.revealCut(row.cut);
    } else {
      row[cell].focus({ preventScroll: true });
    }
  }

  removeCut(row) {
    const index = this.cutRows.indexOf(row);
    this.history.apply({
      ...this.draft,
      cuts: this.draft.cuts.toSpliced(index, 1),
    });
    if (this.cutIndex === index) this.cutIndex = -1;
    else if (this.cutIndex > index) this.cutIndex--;
    this.paint();
    this.paintCutStatus();
    const next = this.cutRows[index] ?? this.cutRows.at(-1);
    (next?.select ?? this.nodes['new-cut']).focus();
  }

  resetCuts() {
    this.cutIndex = -1;
    for (const row of this.cutRows) row.invalid = false;
    this.paintCutStatus();
    this.paint();
  }

  restore(action) {
    this.commitFocusedCut();
    const previous = this.parts;
    this.history[action]();
    this.resetCuts();
    this.seek(this.time);
    if (this.parts !== previous) this.loadWaveforms();
  }

  async discard() {
    const confirmed = await this.confirmDiscard(false);
    if (!confirmed) return;
    this.time = 0;
    const previous = this.parts;
    this.history = new EditHistory(initialEdit(this.original.at(-1).end));
    this.resetCuts();
    this.seek(0);
    if (this.parts !== previous) this.loadWaveforms();
  }

  runPlayback(retry, run) {
    this.playback?.abort();
    if (!this.nodes.retry.hidden) this.setStatus('');
    this.nodes.retry.hidden = true;
    const control = new AbortController();
    this.playback = control;
    const signal = AbortSignal.any([control.signal, this.lifetime.signal]);
    this.work = this.work.then(async () => {
      if (signal.aborted) return;
      try {
        await run(signal);
      } catch (error) {
        if (!signal.aborted) {
          this.setStatus(shown(error));
          this.nodes.retry.hidden = false;
          this.retry = retry;
        }
      }
    });
  }

  seek(time) {
    this.paintTime(time);
    const part =
      this.parts.find(({ end }) => this.time < end) ?? this.parts.at(-1);
    const offset = this.time - part.start;
    this.runPlayback(
      () => this.seek(this.time),
      async (signal) => {
        await this.player.seek(part, offset, signal);
        this.paintFrame();
      },
    );
    this.setPlaying(false);
  }

  setPlaying(playing) {
    if (this.playing === playing) return;
    this.playing = playing;
    const button = this.nodes.play;
    const label = playing
      ? t('recording.editor.pause')
      : t('recording.editor.play');
    button.replaceChildren(createIcon(playing ? 'pause' : 'play'));
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  play() {
    if (this.playing) {
      return void this.seek(this.time);
    }
    if (this.nodes.play.disabled) return;
    const segments = segmentsOf(this.parts, this.timeline.kept);
    const first = segments.findIndex(
      ({ part, end }) => part.start + end > this.time,
    );
    const elapsed = first < 0 ? 0 : this.time;
    const { output } = this.options;
    const run = async (signal) => {
      this.video.muted = output === 'mute';
      let callback = null;
      const frame = () => {
        this.paintFrame();
        callback = this.video.requestVideoFrameCallback(frame);
      };
      if (this.video.requestVideoFrameCallback) frame();
      try {
        for (const { part, start, end } of segments.slice(Math.max(0, first))) {
          const from = Math.max(start, elapsed - part.start);
          await this.player.seek(part, from, signal);
          this.video.playbackRate = Number(this.nodes['preview-speed'].value);
          this.paintTime(part.start + from, true);
          this.paintFrame();
          await playUntil(this.video, end, signal, null, (time) => {
            this.paintTime(part.start + time, true);
          });
        }
      } finally {
        if (callback !== null) this.video.cancelVideoFrameCallback(callback);
        if (!signal.aborted) this.setPlaying(false);
      }
    };
    this.setPlaying(true);
    this.runPlayback(() => this.play(), run);
  }

  paintTime(value, follow = false) {
    const duration = this.duration;
    this.time = Math.min(duration, Math.max(0, Math.round(value)));
    this.nodes.scrub.value = this.time;
    paintRange(this.nodes.scrub);
    const time = timeInputOf(this.time);
    this.nodes.time.textContent = t('recording.editor.time', {
      time,
      duration: timeInputOf(duration),
    });
    this.nodes.scrub.setAttribute('aria-valuetext', time);
    this.timelineView.setTime(this.time, follow);
  }

  paintRanges() {
    const { cutRows, cutIndex, drag, drawnCut, duration, nodes } = this;
    for (const [index, cut] of this.draft.cuts.entries()) {
      const { marker, select } = cutRows[index];
      const selected = index === cutIndex;
      const start = selected && drag?.edge === 'start' ? drag.time : cut.start;
      const end = selected && drag?.edge === 'end' ? drag.time : cut.end;
      const range = `${timeInputOf(start)}–${timeInputOf(end)}`;
      marker.title = t('recording.editor.cutMarker', {
        index: index + 1,
        range,
      });
      marker.setAttribute('aria-pressed', String(selected));
      select.setAttribute('aria-pressed', String(selected));
      positioned(marker, start, end, duration);
    }
    if (drawnCut) {
      this.drawMarker ??= document.createElement('span');
      this.drawMarker.className = 'recording-edit-cut-range pending';
      positioned(this.drawMarker, drawnCut.start, drawnCut.end, duration);
      nodes['cut-lane'].append(this.drawMarker);
    } else {
      this.drawMarker?.remove();
    }
    const cut = this.draft.cuts[cutIndex];
    for (const [edge, handle] of this.handles) {
      handle.hidden = !cut;
      if (!cut) continue;
      const time = drag?.edge === edge ? drag.time : cut[edge];
      const text = timeInputOf(time);
      positioned(handle, time, null, duration);
      handle.title = text;
      handle.setAttribute(
        'aria-valuemin',
        String(edge === 'start' ? 0 : cut.start + 1),
      );
      handle.setAttribute(
        'aria-valuemax',
        String(edge === 'end' ? duration : cut.end - 1),
      );
      handle.setAttribute('aria-valuenow', String(time));
      handle.setAttribute('aria-valuetext', text);
    }
  }

  bindCutRow(cut) {
    const row = cutRowOf();
    row.cut = cut;
    row.select.onclick = () => this.openCut(row, 'select');
    row.marker.onclick = () => this.openCut(row);
    row.remove.onclick = () => this.removeCut(row);
    row.element.addEventListener('focusin', (event) => {
      this.cutIndex = this.cutRows.indexOf(row);
      this.paintRanges();
      if (event.target !== row.remove) this.timelineView.revealCut(row.cut);
    });
    row.element.onkeydown = (event) => {
      const move = CUT_MOVES[event.key];
      if (
        !move ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      event.preventDefault();
      const [vertical, horizontal] = move;
      const index = this.cutRows.indexOf(row);
      const column = Array.from(row.element.children).indexOf(event.target);
      const aside = inlineStep(row.element, horizontal);
      this.cutRows[index + vertical]?.element.children[column + aside]?.focus();
    };
    for (const edge of EDGES) {
      const input = row[edge];
      input.onchange = () => this.applyCutInput(row, edge);
      input.onkeydown = (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        input.blur();
        this.cutRows[this.cutIndex][edge].focus({ preventScroll: true });
      };
    }
    return row;
  }

  paintCuts() {
    const { cuts } = this.draft;
    if (this.renderedCuts !== cuts) {
      const rows = new Map(this.cutRows.map((row) => [row.cut, row]));
      this.cutRows = cuts.map((cut) => rows.get(cut) ?? this.bindCutRow(cut));
      syncChildren(
        this.nodes.cuts,
        this.cutRows.map((row) => row.element),
      );
      syncChildren(
        this.nodes['cut-lane'],
        this.cutRows.map((row) => row.marker),
      );
      this.renderedCuts = cuts;
    }
    this.cutRows.forEach((row, index) => {
      row.select.textContent = `#${index + 1}`;
      row.select.setAttribute(
        'aria-label',
        t('recording.editor.selectCut', { index: index + 1 }),
      );
      row.marker.textContent = t('recording.editor.cutName', {
        index: index + 1,
      });
      row.remove.setAttribute(
        'aria-label',
        t('recording.editor.removeCut', { index: index + 1 }),
      );
      for (const edge of EDGES) {
        const input = row[edge];
        input.setAttribute(
          'aria-label',
          t('recording.editor.cutEdge', {
            index: index + 1,
            edge: t(`recording.editor.edge.${edge}`),
          }),
        );
        if (row.invalid) continue;
        const value = timeInputOf(row.cut[edge]);
        if (input.value !== value) input.value = value;
        input.removeAttribute('aria-invalid');
      }
    });
    this.paintRanges();
  }

  paint() {
    const { nodes, draft } = this;
    this.options = editOptionsOf(draft);
    this.timeline = timelineOf(this.duration, draft);
    if (!this.timeline.error) {
      this.timeline.duration = Math.max(
        1,
        Math.round(this.timeline.duration / this.options.speed),
      );
      this.timeline.changed ||=
        this.clipsChanged || changedOptions(this.options);
    }
    this.paintCuts();
    nodes.boundaries.replaceChildren(
      ...this.parts.slice(1).map(({ index, start }) => {
        const mark = document.createElement('span');
        mark.textContent = this.clipsChanged
          ? t('recording.editor.clip', { index: index + 1 })
          : t('recording.editor.part', { index: index + 1 });
        positioned(mark, start, null, this.duration);
        return mark;
      }),
    );
    nodes.scrub.max = this.duration;
    this.timelineView.setDuration(this.duration);
    this.paintTime(this.time);
    this.paintTabs();
    nodes.undo.disabled = !this.history.canUndo;
    nodes.redo.disabled = !this.history.canRedo;
    nodes.discard.disabled = !this.dirty;
    this.paintClips();
    for (const input of this.optionInputs) {
      const value = this.options[input.dataset.option];
      if (input.type === 'checkbox') input.checked = value;
      else if (input.value !== String(value)) input.value = value;
    }
    this.paintSpeed();
    this.paintSave();
    this.paintFrame();
  }

  paintClips() {
    this.nodes.clips.replaceChildren(
      ...this.parts.map((part, index) => {
        const item = document.createElement('li');
        const name = document.createElement('span');
        name.textContent =
          part.name ||
          part.entry?.title ||
          t('recording.editor.clip', { index: index + 1 });
        const button = (text, title, disabled, action) => {
          const node = document.createElement('button');
          node.type = 'button';
          node.className = 'link-btn';
          node.textContent = text;
          node.setAttribute(
            'aria-label',
            t('recording.editor.clipAction', {
              action: title,
              name: name.textContent,
            }),
          );
          node.disabled = disabled;
          node.onclick = action;
          return node;
        };
        const move = (step) => {
          const parts = this.parts.toSpliced(index, 1);
          parts.splice(index + step, 0, part);
          this.replaceParts(parts);
        };
        item.append(
          name,
          button('↑', t('recording.editor.moveUp'), index === 0, () =>
            move(-1),
          ),
          button(
            '↓',
            t('recording.editor.moveDown'),
            index === this.parts.length - 1,
            () => move(1),
          ),
          button(
            '×',
            t('recording.editor.remove'),
            this.parts.length === 1,
            () => this.replaceParts(this.parts.toSpliced(index, 1)),
          ),
        );
        return item;
      }),
    );
  }

  paintFrame() {
    const canvas = this.nodes.frame;
    const visual = this.video.parentElement;
    const edited =
      this.frame &&
      this.video.videoWidth &&
      this.options.output !== 'audio' &&
      PICTURE_OPTIONS.some((key) => this.options[key]);
    canvas.hidden = !edited;
    visual.dataset.edited = String(Boolean(edited));
    if (!edited) return;
    const { width, height } = this.frame;
    const scale = Math.min(1, 960 / Math.max(width, height));
    const w = Math.max(2, Math.round(width * scale));
    const h = Math.max(2, Math.round(height * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const context = canvas.getContext('2d');
    if (context) drawVideoFrame(context, this.video, this.options);
  }

  outputOf(timeline) {
    const segments = timeline.kept ? segmentsOf(this.parts, timeline.kept) : [];
    const { output } = this.options;
    const audio = output !== 'mute' && segments.some(({ part }) => part.audio);
    const audioOnly = output === 'audio';
    const entry = this.parts[0]?.entry;
    const cutOnly =
      this.parts.length === 1 &&
      !changedOptions(this.options) &&
      ['mp4', 'webm', 'mov'].includes(entry?.extension);
    const mode = this.nodes['cut-mode'].value;
    const lossless = cutOnly && mode !== 'encode';
    const smart = lossless && mode === 'smart';
    const encodeFormat = editFormatOf(audio, undefined, output);
    const format = lossless
      ? {
          extension: entry.extension === 'webm' ? 'webm' : 'mp4',
          mime: entry.extension === 'webm' ? 'video/webm' : 'video/mp4',
        }
      : encodeFormat;
    const smartFormat = smart ? sameFormatOf(audio, format.extension) : null;
    const validation = shown(optionsError(this.options));
    const frame =
      !validation && segments.length
        ? outputFrameOf(segments[0].part, this.options)
        : null;
    const encoding =
      frame && encodingOf(frame, timeline.duration, this.options, audio);
    const encodingError = encoding?.error ? shown(encoding.error) : '';
    const picture =
      this.video.requestVideoFrameCallback &&
      globalThis.HTMLCanvasElement?.prototype.captureStream;
    const canEncode = Boolean(
      (audioOnly || picture) &&
      (!audio || globalThis.AudioContext) &&
      encodeFormat,
    );
    const canRender = lossless || canEncode;
    const error =
      shown(timeline.error) ||
      validation ||
      encodingError ||
      (audioOnly && !audio && t('recording.editor.noAudio')) ||
      (!canRender && t('recording.editor.cannotRender'));
    return {
      cutOnly,
      smart,
      lossless,
      smartFormat,
      format,
      frame,
      canRender,
      canEncode,
      error,
    };
  }

  paintSave() {
    const { nodes, timeline } = this;
    const output = this.outputOf(timeline);
    const { cutOnly, smart, lossless, format, frame, canRender, error } =
      output;
    this.frame = frame;
    nodes['cut-mode-label'].hidden = !cutOnly;
    const audioOnly = this.options.output === 'audio';
    const invalidCut = this.cutRows.some(({ invalid }) => invalid);
    for (const [index, { start, end }] of this.draft.cuts.entries()) {
      const row = this.cutRows[index];
      row.length.textContent = row.invalid
        ? '—'
        : timeInputOf(end - start, false);
    }
    nodes.play.disabled = Boolean(timeline.error || invalidCut);
    nodes.validation.textContent = error || '';
    nodes.validation.hidden = !error;
    const properties = canRender ? [format.extension.toUpperCase()] : [];
    if (frame && !audioOnly) {
      properties.push(`${frame.width} × ${frame.height}`);
    }
    if (smart) {
      properties.push(t('recording.editor.tracksSmart'));
    } else if (lossless) {
      properties.push(t('recording.editor.tracksCopy'));
    }
    nodes.format.textContent = properties.join(' · ');
    const blocked = Boolean(
      invalidCut ||
      !nodes['copy-title'].value.trim() ||
      this.saving ||
      this.tool,
    );
    nodes.save.disabled =
      blocked || Boolean(error) || !(timeline.changed || this.chapterMarks);
    nodes['save-spans'].disabled = blocked || !this.draft.cuts.length;
    nodes['save-as'].disabled = nodes.save.disabled;
    nodes.publish.disabled =
      nodes.save.disabled || audioOnly || !this.hooks.publish;
    nodes.chapters.disabled =
      !this.duration || Boolean(this.saving || this.tool);
  }

  sourceTracks() {
    const initial = this.entry.videoDetails ?? {};
    const position = new Map(this.parts.map((part) => [part.key, part.start]));
    const cues = this.original.flatMap((part) => {
      const at = position.get(part.key);
      if (at === undefined) return [];
      const span = [{ start: part.start, end: part.end }];
      return remapTracks({ cues: initial.cues }, span).cues.map(
        ({ start, end, text }) => ({ start: at + start, end: at + end, text }),
      );
    });
    const chapters =
      this.chapterMarks ??
      (initial.chapters ?? []).flatMap((chapter) => {
        const part = this.original.find(
          ({ start, end }) => chapter.at >= start && chapter.at < end,
        );
        return part
          ? [{ ...chapter, key: part.key, at: chapter.at - part.start }]
          : [];
      });
    return {
      cues,
      chapters: chapters.flatMap(({ at, key, title }) =>
        position.has(key) ? [{ at: position.get(key) + at, title }] : [],
      ),
    };
  }

  openChapters() {
    if (!this.parts) return;
    this.playback?.abort();
    this.setPlaying(false);
    editChapters(
      this.sourceTracks().chapters,
      this.time,
      this.duration,
      (chapters) => {
        const chapterMarks = chapters.map(({ at, title }) => {
          const part = this.parts.find(
            ({ start, end }) => at >= start && at < end,
          );
          return { at: at - part.start, key: part.key, title };
        });
        this.history.apply({ ...this.draft, chapterMarks });
        this.paint();
      },
    );
  }

  async saveCopy({ title, timeline, output, span }, signal, events) {
    let { format } = output;
    const { lossless, smart, smartFormat, canEncode } = output;
    const canReencode = Boolean(smartFormat && canEncode);
    const exactSpan = span && canReencode;
    let remux;
    try {
      if (lossless) {
        const part = this.parts[0];
        this.setStatus(
          smart
            ? t('recording.editor.reencoding')
            : t('recording.editor.keyframes'),
        );
        try {
          remux = await this.hooks.withSource([part], async () =>
            openRemux(
              await this.hooks.source(part, signal, true),
              {
                extension: format.extension,
                timeline,
                duration: part.duration,
                smart,
              },
              signal,
            ),
          );
        } catch (error) {
          signal.throwIfAborted();
          if (!canReencode) {
            if (!canEncode || error.code !== SOUND_REFUSED) throw error;
            const mode = t('recording.editor.cut.encode');
            throw textError('recording.error.needsEncoding', { mode });
          }
          format = smartFormat;
        }
      }
      if (exactSpan && remux && remux.timeline.duration !== timeline.duration) {
        remux.close();
        remux = null;
        format = smartFormat;
      }
      if (remux) {
        if (remux.timeline.duration !== timeline.duration) {
          const length = timeText(remux.timeline.duration);
          const lines = [t('recording.editor.savedLength', { length })];
          if (smart) lines.unshift(t('recording.editor.cutsMove'));
          const confirmed = await askConfirm({
            title: t('recording.editor.saveTitle'),
            lines,
            action: t('recording.editor.saveAction'),
          });
          if (!confirmed) return null;
        }
        timeline = remux.timeline;
        this.setStatus(t('recording.editor.copying'));
      }
      const tracks = remapTracks(
        this.sourceTracks(),
        timeline.kept,
        this.options.speed,
      );
      const videoDetails = detailsOf({
        description: this.entry.videoDetails?.description,
        ...tracks,
      });
      if (!videoDetails) {
        throw textError('recording.editor.detailsLimit');
      }
      return await this.hooks.withSource(this.parts, () =>
        saveEdit({
          remux,
          signal,
          title,
          entry: this.entry,
          parts: this.parts,
          timeline,
          options: this.options,
          format,
          videoDetails,
          source: this.hooks.source,
          progress: (time) => events.progress(time / timeline.duration),
          finalizing: events.finalizing,
        }),
      );
    } finally {
      remux?.close();
    }
  }

  async save({ toFile = false, publish = false, spans = false } = {}) {
    this.commitFocusedCut();
    const { nodes } = this;
    const button = spans ? nodes['save-spans'] : nodes.save;
    if (this.saving || this.tool || button.disabled) return;
    const title = nodes['copy-title'].value.trim();
    const timelines = spans
      ? this.draft.cuts.map(({ start, end }) => ({
          kept: [{ start, end, output: 0 }],
          duration: Math.max(1, Math.round((end - start) / this.options.speed)),
        }))
      : [this.timeline];
    const copies = timelines.map((timeline, index) => ({
      title: spans
        ? plain('recording.editor.spanName', { title, index: index + 1 })
        : title,
      timeline,
      output: this.outputOf(timeline),
      span: spans,
    }));
    const invalid = copies.find(({ output }) => output.error);
    if (invalid) {
      this.setStatus(
        t('recording.editor.invalidSpan', {
          title: invalid.title,
          reason: invalid.output.error,
        }),
      );
      return;
    }
    const waveform = this.stopWaveforms();
    const { format } = copies[0].output;
    const name = mediaNameOf(title, format.extension);
    this.playback?.abort();
    this.setPlaying(false);
    const control = new AbortController();
    this.saving = control;
    const task = beginActivity({
      title: spans ? title : name || t('recording.editor.editedVideo'),
      detail: t('recording.editor.savingDetail'),
      progress: 0,
      cancel: () => {
        if (this.finalizing) return;
        control.abort();
      },
    });
    nodes.body.disabled = true;
    nodes.retry.hidden = true;
    nodes['save-status'].hidden = false;
    nodes['cancel-save'].disabled = false;
    nodes.progress.value = 0;
    nodes.progress.max = 1;
    this.setStatus(
      spans ? t('recording.editor.savingSpans') : t('recording.editor.saving'),
    );
    const ids = [];
    try {
      const pick =
        toFile && typeof globalThis.showSaveFilePicker === 'function';
      const target = pick
        ? await pickExportFile(name, format.extension, format.mime)
        : null;
      if (pick && !target) {
        this.setStatus('');
        return;
      }
      await Promise.all([waveform, this.work]);
      const signal = AbortSignal.any([control.signal, this.lifetime.signal]);
      for (const [index, copy] of copies.entries()) {
        signal.throwIfAborted();
        if (spans) {
          this.setStatus(
            t('recording.editor.savingSpan', {
              index: index + 1,
              count: copies.length,
            }),
          );
        }
        const show = eachPercent((progress) => {
          const detail = t('recording.editor.savingDetail');
          task.update({ detail, progress });
        });
        const progress = (ratio) =>
          ((index + Math.min(1, ratio)) / copies.length) * SAVE_SHARE;
        const id = await this.saveCopy(copy, signal, {
          progress: (ratio) => {
            const scaled = progress(ratio);
            nodes.progress.value = scaled;
            show(scaled);
          },
          finalizing: () => {
            this.finalizing = true;
            nodes['cancel-save'].disabled = true;
            nodes.progress.value = progress(1);
            const detail = t('recording.editor.finalizing');
            this.setStatus(t('recording.editor.finalizingStatus', { detail }));
            task.update({
              detail,
              progress: progress(1),
              canCancel: false,
            });
          },
        });
        if (!id) break;
        ids.push(id);
        if (index + 1 < copies.length) {
          this.finalizing = false;
          nodes['cancel-save'].disabled = false;
          task.update({ canCancel: true });
        }
      }
      if (!ids.length) {
        this.setStatus('');
        return;
      }
      nodes.progress.value = SEAL_PROGRESS;
      task.update({ progress: SEAL_PROGRESS });
      let status = spanSaveStatus(ids.length, copies.length);
      if (toFile) {
        try {
          await this.hooks.exportCopy(ids[0], format.extension, name, target);
        } catch {
          status = t('recording.editor.downloadFailed');
        }
      }
      await this.hooks.saved(ids, status);
      if (publish) this.hooks.publish(ids[0]);
    } catch (error) {
      const message = control.signal.aborted
        ? t('recording.editor.saveCanceled')
        : shown(error) || t('recording.editor.saveFailed');
      if (ids.length && ids.length < copies.length) {
        const status = spanSaveStatus(ids.length, copies.length);
        await this.hooks.saved(ids, `${status} ${message}`);
      } else if (this.view.isConnected && !this.lifetime.signal.aborted) {
        this.setStatus(message);
      }
    } finally {
      const closed = !this.view.isConnected;
      this.saving = null;
      this.finalizing = false;
      task.finish();
      if (closed) {
        this.release();
      } else {
        nodes.body.disabled = false;
        nodes['save-status'].hidden = true;
        this.paintSave();
        this.loadWaveforms();
      }
    }
  }

  setStatus(text) {
    this.nodes.status.textContent = text;
  }

  async confirmDiscard(closing) {
    if (this.asking || this.finalizing) return false;
    if (!this.dirty && !this.saving) return true;
    this.asking = true;
    try {
      return await askConfirm({
        title: t('recording.editor.discardTitle'),
        lines: [
          closing
            ? t('recording.editor.discardClose')
            : t('recording.editor.discardReset'),
        ],
        action: t('recording.editor.discardAction'),
      });
    } finally {
      this.asking = false;
    }
  }

  async requestClose() {
    const picker = this.nodes['insert-dialog'];
    if (picker.open) {
      picker.close();
      return;
    }
    if (this.saving) {
      this.hooks.close();
      return;
    }
    if (await this.confirmDiscard(true)) this.hooks.close();
  }

  release() {
    this.lifetime.abort();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopWaveforms();
    this.waveforms.clear();
    this.player.clear();
    this.view.close();
    if (this.saving) return;
    this.release();
  }
}

export { RecordingEditor };
