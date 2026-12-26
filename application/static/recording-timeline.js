import { timeInputOf } from './recording-edit-logic.js';
import { t } from './locale.js';
import { AUDIO_WINDOW_MS } from './recording-audio-cache.js';

const MAX_ZOOM = 128;
const MIN_TICK_WIDTH = 72;
const SCROLL_EDGE = 32;
const DRAG_DISTANCE = 4;
const WAVEFORM_BLOCK = 16;
const TICK_STEPS = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000,
  60000, 120000, 300000, 600000, 900000, 1800000, 3600000, 7200000, 18000000,
];

const scaleStep = (duration, width) => {
  const minimum = (duration * MIN_TICK_WIDTH) / width;
  return (
    TICK_STEPS.find((step) => step >= minimum) ??
    Math.ceil(minimum / 3600000) * 3600000
  );
};

const centered = (x, left, width) => Math.max(left, Math.min(left + width, x));

const timeAt = (x, { left, width }, duration) =>
  Math.round(((centered(x, left, width) - left) / width) * duration);

const tickText = (time, step) => {
  const text = timeInputOf(time);
  if (step < 1000) return text;
  if (text.startsWith('00:')) return text.slice(3, -4);
  return text.slice(0, -4);
};

const energyAt = (levels, sums, at) => {
  const sample = Math.floor(at);
  const block = Math.floor(sample / WAVEFORM_BLOCK);
  let energy = sums[block];
  for (let i = block * WAVEFORM_BLOCK; i < sample; i++) {
    energy += levels[i * 2] ** 2;
  }
  if (sample < at) energy += (at - sample) * levels[sample * 2] ** 2;
  return energy;
};

class RecordingTimeline {
  constructor(nodes, hooks, signal) {
    this.nodes = nodes;
    this.hooks = hooks;
    this.duration = 0;
    this.zoom = 1;
    this.time = 0;
    this.parts = [];
    this.summaries = new WeakMap();
    this.tickFrame = null;
    const { viewport, ruler, track } = nodes;
    nodes['zoom-in'].onclick = () => this.setZoom(this.zoom * 2);
    nodes['zoom-out'].onclick = () => this.setZoom(this.zoom / 2);
    nodes['zoom-fit'].onclick = () => this.setZoom(1);
    viewport.addEventListener('scroll', () => this.update(), { signal });
    viewport.addEventListener('wheel', (event) => this.wheel(event), {
      passive: false,
      signal,
    });
    window.addEventListener('resize', () => this.update(), { signal });
    signal.addEventListener(
      'abort',
      () => {
        if (this.tickFrame !== null) {
          globalThis.cancelAnimationFrame(this.tickFrame);
        }
      },
      { once: true },
    );
    this.signal = signal;
    this.bindDrag(ruler, (time, event) => {
      if (event.pointerType === 'touch') {
        return {
          end: (point, commit) => {
            if (commit) this.hooks.seek(point);
          },
        };
      }
      this.hooks.seek(time);
      return { move: this.hooks.seek };
    });
    this.bindDrag(track, (start, event) => {
      if (event.target.closest('button')) return null;
      const x = event.clientX;
      let range = null;
      const move = (end, point) => {
        if (Math.abs(point - x) < DRAG_DISTANCE && !range) return;
        range = {
          start: Math.min(start, end),
          end: Math.max(start, end),
        };
        this.hooks.range(range, false);
      };
      const end = (time, commit, point) => {
        if (range) {
          if (commit) move(time, point);
          this.hooks.range(commit ? range : null, commit);
        } else if (commit) {
          this.hooks.seek(time);
        }
      };
      return { move, end };
    });
  }

  summarize(levels) {
    const { buffer } = levels;
    if (!this.summaries.has(buffer)) {
      const capacity = Math.floor(buffer.byteLength / 8 / WAVEFORM_BLOCK);
      this.summaries.set(buffer, {
        sums: new Float64Array(capacity + 1),
        full: 0,
      });
    }
    const summary = this.summaries.get(buffer);
    const count = Math.floor(levels.length / 2 / WAVEFORM_BLOCK);
    for (let i = summary.full; i < count; i++) {
      const start = i * WAVEFORM_BLOCK * 2;
      const end = start + WAVEFORM_BLOCK * 2;
      let energy = summary.sums[i];
      for (let j = start; j < end; j += 2) {
        const value = levels[j];
        if (Number.isFinite(value)) energy += value * value;
      }
      summary.sums[i + 1] = energy;
    }
    summary.full = count;
    return summary.sums;
  }

  setDuration(duration) {
    this.duration = duration;
    this.updateControls();
    this.update();
  }

  setWaveform(parts, levels, preview) {
    this.parts = parts;
    this.levels = levels;
    this.preview = preview;
    this.update(false);
  }

  pointTime(x) {
    return timeAt(x, this.nodes.track.getBoundingClientRect(), this.duration);
  }

  screenPoint(time) {
    const { left, width } = this.nodes.track.getBoundingClientRect();
    return left + (time / this.duration) * width;
  }

  setTime(time, follow = false) {
    this.time = time;
    if (!this.duration) return;
    this.nodes.playhead.style.left = `${(100 * time) / this.duration}%`;
    if (follow) this.reveal(time);
  }

  reveal(time) {
    if (this.zoom === 1) return;
    const viewport = this.nodes.viewport;
    const box = viewport.getBoundingClientRect();
    const x = this.screenPoint(time);
    if (x < box.left + 10 || x > box.right - 10) {
      viewport.scrollLeft += x - box.left - box.width / 2;
    }
  }

  revealCut({ start, end }) {
    if (this.zoom === 1) return;
    const { viewport, track } = this.nodes;
    const view = viewport.getBoundingClientRect();
    const { left, width } = track.getBoundingClientRect();
    const scale = width / this.duration;
    const x = left + start * scale;
    if (x < view.right && left + end * scale > view.left) return;
    viewport.scrollLeft += x - view.left - 16;
  }

  setZoom(value, x = null) {
    const { viewport, strip } = this.nodes;
    const zoom = Math.max(1, Math.min(MAX_ZOOM, value));
    if (!this.duration || zoom === this.zoom) return;
    const box = viewport.getBoundingClientRect();
    const playhead = this.screenPoint(this.time);
    const anchor =
      x ??
      (playhead >= box.left && playhead <= box.right
        ? playhead
        : box.left + box.width / 2);
    const time = this.pointTime(anchor);
    this.zoom = zoom;
    strip.style.width = `${zoom * 100}%`;
    if (zoom === 1) viewport.scrollLeft = 0;
    else viewport.scrollLeft += this.screenPoint(time) - anchor;
    this.updateControls();
    this.update();
  }

  updateControls() {
    const nodes = this.nodes;
    nodes['zoom-in'].disabled = this.zoom === MAX_ZOOM;
    nodes['zoom-fit'].disabled = this.zoom === 1;
    nodes['zoom-out'].disabled = this.zoom === 1;
    nodes['zoom-level'].textContent = t('recording.editor.zoomLevel', {
      zoom: this.zoom,
    });
  }

  wheel(event) {
    const { viewport } = this.nodes;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      this.setZoom(this.zoom * (event.deltaY < 0 ? 2 : 0.5), event.clientX);
    } else if (
      event.shiftKey &&
      event.deltaY &&
      viewport.scrollWidth > viewport.clientWidth
    ) {
      event.preventDefault();
      viewport.scrollLeft += event.deltaY;
    }
  }

  update(ticks = true) {
    this.ticksDirty ||= ticks;
    if (this.tickFrame !== null || this.signal.aborted) return;
    this.tickFrame = requestAnimationFrame(() => {
      this.tickFrame = null;
      if (this.ticksDirty) this.paintTicks();
      this.ticksDirty = false;
      this.paintWaveform();
    });
  }

  paintTicks() {
    const { ruler, viewport } = this.nodes;
    const width = ruler.clientWidth;
    if (!width || !this.duration) return;
    const step = scaleStep(this.duration, width);
    const { left, right } = viewport.getBoundingClientRect();
    const first = Math.floor(this.pointTime(left) / step) * step;
    const last = Math.min(this.duration, this.pointTime(right) + step);
    const ticks = [];
    for (let time = first; time <= last; time += step) {
      const tick = document.createElement('span');
      tick.style.left = `${(time * 100) / this.duration}%`;
      tick.textContent = tickText(time, step);
      ticks.push(tick);
    }
    ruler.replaceChildren(...ticks);
  }

  paintWaveform() {
    const { viewport, track, waveform } = this.nodes;
    const view = viewport.getBoundingClientRect();
    const box = track.getBoundingClientRect();
    const offset = Math.max(0, view.left - box.left);
    const width = Math.min(box.width, view.right - box.left) - offset;
    if (width <= 0 || !this.duration) return;
    const scale = Math.min(2, window.devicePixelRatio);
    waveform.style.left = `${offset}px`;
    waveform.style.width = `${width}px`;
    const pixels = Math.ceil(width * scale);
    const height = Math.ceil(box.height * scale);
    if (waveform.width !== pixels) waveform.width = pixels;
    if (waveform.height !== height) waveform.height = height;
    const context = waveform.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, pixels, height);
    const pixelsPerMs = (box.width * scale) / this.duration;
    const from = (offset * scale) / pixelsPerMs;
    const to = from + waveform.width / pixelsPerMs;
    if (this.bars?.length !== pixels) this.bars = new Float32Array(pixels);
    const bars = this.bars.fill(-1);
    for (const part of this.parts) {
      if (part.end <= from || part.start >= to) continue;
      const preview =
        this.preview?.key === part.key ? this.preview.levels : null;
      const levels = this.levels.get(part.key) ?? preview;
      if (!levels?.length) continue;
      const sums = this.summarize(levels);
      const count = Math.min(
        levels.length / 2,
        part.duration / AUDIO_WINDOW_MS,
      );
      const start = Math.max(from, part.start);
      const end = Math.min(to, part.start + count * AUDIO_WINDOW_MS);
      const left = Math.floor((start - from) * pixelsPerMs);
      const right = Math.min(pixels, Math.ceil((end - from) * pixelsPerMs));
      const first = (from - part.start) / AUDIO_WINDOW_MS;
      const perPixel = 1 / (pixelsPerMs * AUDIO_WINDOW_MS);
      for (let x = left; x < right; x++) {
        const a = Math.max(0, first + x * perPixel);
        const b = Math.min(count, first + (x + 1) * perPixel);
        if (a >= b) continue;
        const mean =
          (energyAt(levels, sums, b) - energyAt(levels, sums, a)) / (b - a);
        bars[x] = Math.max(bars[x], Math.sqrt(Math.max(0, mean)));
      }
    }
    const middle = height / 2;
    context.fillStyle = getComputedStyle(waveform).color;
    for (const [x, level] of bars.entries()) {
      if (level < 0) continue;
      const bar = Math.max(1, middle * 0.9 * Math.sqrt(Math.min(1, level)));
      context.fillRect(x, middle - bar, 1, bar * 2);
    }
  }

  bindDrag(target, begin) {
    let pointer = null;
    let action = null;
    let frame = null;
    let point = 0;
    const move = () => action.move(this.pointTime(point), point);
    const scroll = () => {
      frame = null;
      const viewport = this.nodes.viewport;
      const box = viewport.getBoundingClientRect();
      const left = point - box.left;
      const right = box.right - point;
      let delta = 0;
      if (left < SCROLL_EDGE) {
        delta = -Math.min(18, (SCROLL_EDGE - left) / 2);
      } else if (right < SCROLL_EDGE) {
        delta = Math.min(18, (SCROLL_EDGE - right) / 2);
      }
      const before = viewport.scrollLeft;
      viewport.scrollLeft += delta;
      if (before === viewport.scrollLeft) return;
      move();
      frame = requestAnimationFrame(scroll);
    };
    const stopScroll = () => {
      if (frame !== null) globalThis.cancelAnimationFrame(frame);
      frame = null;
    };
    const finish = (event, commit) => {
      if (event.pointerId !== pointer) return;
      pointer = null;
      stopScroll();
      action.end?.(this.pointTime(event.clientX), commit, event.clientX);
      action = null;
    };
    const options = { signal: this.signal };
    target.addEventListener(
      'pointerdown',
      (event) => {
        if (
          pointer !== null ||
          event.button !== 0 ||
          target.closest('fieldset:disabled')
        ) {
          return;
        }
        action = begin(this.pointTime(event.clientX), event);
        if (!action) return;
        event.preventDefault();
        pointer = event.pointerId;
        target.setPointerCapture(pointer);
      },
      options,
    );
    target.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== pointer || !action.move) return;
        point = event.clientX;
        move();
        if (frame === null) frame = requestAnimationFrame(scroll);
      },
      options,
    );
    target.addEventListener(
      'pointerup',
      (event) => finish(event, true),
      options,
    );
    target.addEventListener(
      'pointercancel',
      (event) => finish(event, false),
      options,
    );
    target.addEventListener(
      'lostpointercapture',
      (event) => {
        finish(event, false);
      },
      options,
    );
    this.signal.addEventListener('abort', stopScroll, { once: true });
  }
}

export { RecordingTimeline };
