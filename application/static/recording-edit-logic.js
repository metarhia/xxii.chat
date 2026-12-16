const validTime = (time) => Number.isSafeInteger(time) && time >= 0;

const validRange = ({ start, end }, duration) =>
  validTime(start) && validTime(end) && start < end && end <= duration;

const initialEdit = (duration) => ({ start: 0, end: duration, cuts: [] });

const normalizeEdit = (draft) => {
  const { cuts } = draft;
  if (cuts.every((cut, i) => i === 0 || cuts[i - 1].end < cut.start)) {
    return draft;
  }
  const merged = [];
  for (const cut of cuts.toSorted((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (!last || last.end < cut.start) {
      merged.push(cut);
    } else if (cut.end > last.end) {
      merged[merged.length - 1] = { start: last.start, end: cut.end };
    }
  }
  return { ...draft, cuts: merged };
};

const timelineOf = (duration, draft) => {
  if (!validRange(draft, duration)) return { error: 'Check the trim times.' };
  const { start, end, cuts } = draft;
  if (cuts.some((cut) => !validRange(cut, duration))) {
    return { error: 'A cut must start before it ends, within the recording.' };
  }
  const kept = [];
  let cursor = start;
  let output = 0;
  const keep = (stop) => {
    kept.push({ start: cursor, end: stop, output });
    output += stop - cursor;
  };
  for (const cut of normalizeEdit(draft).cuts) {
    if (cut.end <= start) continue;
    if (cut.start >= end) break;
    if (cursor < cut.start) keep(cut.start);
    cursor = cut.end;
  }
  if (cursor < end) keep(end);
  if (!output) return { error: 'Keep at least one part of the recording.' };
  return { kept, duration: output, changed: output !== duration };
};

const partsOf = (parts) => {
  let start = 0;
  return parts.map((part, index) => {
    const end = start + part.duration;
    const span = { ...part, index, start, end };
    start = end;
    return span;
  });
};

const segmentsOf = (parts, kept, speed = 1) => {
  const segments = [];
  let index = 0;
  for (const range of kept) {
    while (parts[index].end <= range.start) index++;
    for (let i = index; i < parts.length && parts[i].start < range.end; i++) {
      const part = parts[i];
      const start = Math.max(range.start, part.start);
      const end = Math.min(range.end, part.end);
      const segment = {
        part,
        start: start - part.start,
        end: end - part.start,
        output: (range.output + start - range.start) / speed,
      };
      if (speed !== 1) segment.speed = speed;
      segments.push(segment);
    }
  }
  return segments;
};

const remapEdit = (draft, before, after) => {
  const removed = [
    { start: 0, end: draft.start },
    ...draft.cuts,
    { start: draft.end, end: before.at(-1).end },
  ];
  const previous = new Map(before.map((part) => [part.key, part]));
  const cuts = [];
  for (const part of after) {
    const old = previous.get(part.key);
    if (!old) continue;
    for (const cut of removed) {
      const start = Math.max(old.start, cut.start);
      const end = Math.min(old.end, cut.end);
      if (end > start) {
        cuts.push({
          start: part.start + start - old.start,
          end: part.start + end - old.start,
        });
      }
    }
  }
  return normalizeEdit({ ...draft, start: 0, end: after.at(-1).end, cuts });
};

const timeInputOf = (time, showHours = true) => {
  const seconds = Math.floor(time / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const pad = (value) => String(value).padStart(2, '0');
  const fraction = String(time % 1000).padStart(3, '0');
  const clock = `${pad(minutes % 60)}:${pad(seconds % 60)}.${fraction}`;
  return showHours || hours > 0 ? `${pad(hours)}:${clock}` : clock;
};

const timeFromInput = (text) => {
  const match = /^(?:(\d+):)?([0-5]?\d):([0-5]?\d)(?:\.(\d{1,3}))?$/.exec(
    text.trim(),
  );
  if (!match) return NaN;
  const [, hours = '0', minutes, seconds, ms = '0'] = match;
  return (
    ((+hours * 60 + +minutes) * 60 + +seconds) * 1000 +
    Number(ms.padEnd(3, '0'))
  );
};

class EditHistory {
  #undo = [];
  #redo = [];

  constructor(draft) {
    this.draft = normalizeEdit(draft);
  }

  get canUndo() {
    return this.#undo.length > 0;
  }

  get canRedo() {
    return this.#redo.length > 0;
  }

  apply(next) {
    const draft = normalizeEdit(next);
    if (JSON.stringify(draft) === JSON.stringify(this.draft)) return false;
    this.#undo.push(this.draft);
    this.#redo.length = 0;
    this.draft = draft;
    return true;
  }

  undo() {
    if (!this.canUndo) return;
    this.#redo.push(this.draft);
    this.draft = this.#undo.pop();
  }

  redo() {
    if (!this.canRedo) return;
    this.#undo.push(this.draft);
    this.draft = this.#redo.pop();
  }
}

const lowerBound = (list, test) => {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (test(list[middle])) high = middle;
    else low = middle + 1;
  }
  return low;
};

export { initialEdit, timelineOf, partsOf, segmentsOf };
const AVC_LEVELS = [
  [3600, '1f'],
  [8192, '28'],
  [22080, '32'],
  [36864, '33'],
];

const avcOf = ({ width, height }) => {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const level = AVC_LEVELS.find(([max]) => blocks <= max)?.[1] ?? '34';
  return `avc1.6400${level}`;
};

export { remapEdit, lowerBound, avcOf };
export { timeInputOf, timeFromInput, EditHistory };
