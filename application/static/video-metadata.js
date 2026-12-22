import { timeFromInput, timeInputOf } from './recording-edit-logic.js';
import { timeText } from './recording-files.js';
import { openCollection } from './collection-dialog.js';
import { button, element, isText, optionOf } from './view.js';
import { textError, shownError } from './coded-error.js';
import { t } from './locale.js';

const MAX_DETAILS = 64 * 1024;
const MAX_POSTER = 24 * 1024;
const CHECKSUM = /^[0-9a-f]{64}$/;
const MAX_CHAPTERS = 100;
const MAX_CUES = 10000;
const MAX_TIME = 1000 * 60 * 60 * 48;
const MAX_TITLE = 160;
const MAX_DESCRIPTION = 2000;
const encoder = new TextEncoder();

const isTime = (time) =>
  Number.isSafeInteger(time) && time >= 0 && time <= MAX_TIME;

const cleanTracks = ({ chapters = [], cues = [] }) => {
  if (!Array.isArray(chapters) || !Array.isArray(cues)) return null;
  if (chapters.length > MAX_CHAPTERS || cues.length > MAX_CUES) return null;
  if (
    chapters.some(
      (chapter) =>
        !chapter ||
        !isTime(chapter.at) ||
        !isText(chapter.title, MAX_TITLE) ||
        !chapter.title.trim(),
    )
  ) {
    return null;
  }
  if (
    cues.some(
      (cue) =>
        !cue ||
        !isTime(cue.start) ||
        !isTime(cue.end) ||
        cue.start >= cue.end ||
        !isText(cue.text, 1200) ||
        !cue.text.trim(),
    )
  ) {
    return null;
  }
  return {
    chapters: chapters
      .map(({ at, title }) => ({ at, title }))
      .sort((a, b) => a.at - b.at),
    cues: cues
      .map(({ start, end, text }) => ({ start, end, text }))
      .sort((a, b) => a.start - b.start),
  };
};

const posterDescriptor = (value) => {
  const { size, checksum } = value ?? {};
  if (
    !Number.isSafeInteger(size) ||
    size < 3 ||
    size > MAX_POSTER ||
    typeof checksum !== 'string' ||
    !CHECKSUM.test(checksum)
  ) {
    return null;
  }
  return { size, checksum };
};

const detailsOf = (value) => {
  if (!value || typeof value !== 'object') return null;
  const { duration = 0, description = '', poster = null } = value;
  if (!isTime(duration) || !isText(description, MAX_DESCRIPTION)) return null;
  const image = poster === null ? null : posterDescriptor(poster);
  if (poster !== null && !image) return null;
  const tracks = cleanTracks(value);
  if (!tracks) return null;
  const details = { duration, description, poster: image, ...tracks };
  return encoder.encode(JSON.stringify(details)).length <= MAX_DETAILS
    ? details
    : null;
};

const readChapters = (text) =>
  text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const match = /^(\S+)\s+(.+)$/.exec(line.trim());
      const at = match ? timeFromInput(match[1]) : null;
      if (!match || !isTime(at)) {
        throw textError('error.watch.chaptersFormat');
      }
      return { at, title: match[2].trim() };
    });

const chapterText = ({ at, title }) => `${timeInputOf(at)} ${title}`;

const captionCues = (text) => {
  const plain = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = plain.trim().split(/\n[ \t]*\n+/);
  const cues = [];
  for (const block of blocks) {
    if (/^(?:WEBVTT|NOTE(?:\s|$)|STYLE\b|REGION\b)/.test(block)) continue;
    const lines = block.split('\n');
    const index = lines.findIndex((line) => line.includes('-->'));
    if (index < 0 || index > 1) continue;
    const [first, last] = lines[index].split('-->');
    const toTime = (time) =>
      timeFromInput(time.trim().replace(',', '.').split(/\s+/)[0]);
    const start = toTime(first);
    const end = toTime(last);
    const text = lines
      .slice(index + 1)
      .join('\n')
      .replace(/<[^>]*>/g, '')
      .replace(
        /&(amp|lt|gt|nbsp);/g,
        (entity) =>
          ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' })[entity],
      );
    if (isTime(start) && isTime(end) && start < end && text.trim()) {
      cues.push({ start, end, text: text.trim() });
    }
  }
  if (cues.length === 0) {
    throw textError('error.watch.captionsMissing');
  }
  return cues;
};

const vttOf = (cues) => {
  const escape = (text) =>
    text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replace(/\n[ \t]*\n/g, '\n');
  const blocks = cues.map(
    ({ start, end, text }) =>
      `${timeInputOf(start)} --> ${timeInputOf(end)}\n${escape(text)}`,
  );
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
};

const remapTracks = ({ chapters = [], cues = [] }, kept, speed = 1) => {
  const output = { chapters: [], cues: [] };
  let at = 0;
  for (const { start, end } of kept) {
    const base = at - start;
    const toOutput = (time) => Math.round((base + time) / speed);
    for (const chapter of chapters) {
      if (chapter.at >= start && chapter.at < end) {
        output.chapters.push({
          at: toOutput(chapter.at),
          title: chapter.title,
        });
      }
    }
    for (const cue of cues) {
      const first = Math.max(start, cue.start);
      const last = Math.min(end, cue.end);
      if (first >= last) continue;
      const startAt = toOutput(first);
      const endAt = toOutput(last);
      if (startAt < endAt) {
        output.cues.push({ start: startAt, end: endAt, text: cue.text });
      }
    }
    at += end - start;
  }
  return output;
};

const addLabel = (parent, text, input) => {
  const label = element('label', 'collection-field', text);
  label.append(input);
  parent.append(label);
};

const chapterField = (body, chapters, at) => {
  const field = element('textarea');
  field.rows = 4;
  field.maxLength = 20000;
  field.placeholder = t('watch.chapters.example');
  field.value = chapters.map(chapterText).join('\n');
  addLabel(body, t('watch.chapters.label'), field);
  if (Number.isFinite(at)) {
    body.append(
      button(t('watch.chapters.add'), () => {
        field.value += `${field.value.trim() ? '\n' : ''}${timeInputOf(at)} `;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }),
    );
  }
  return field;
};

const checkedChapters = (text, duration) => {
  const chapters = readChapters(text);
  if (
    chapters.length > MAX_CHAPTERS ||
    chapters.some(
      ({ at, title }) =>
        !title || title.length > MAX_TITLE || (duration > 0 && at >= duration),
    )
  ) {
    throw textError('error.watch.chaptersLimit');
  }
  return chapters;
};

const editChapters = (chapters, at, duration, save) =>
  openCollection(t('watch.chapters.dialog'), (body, close) => {
    const field = chapterField(body, chapters, at);
    const status = element('p', 'muted');
    status.setAttribute('role', 'status');
    body.append(
      status,
      button(t('watch.chapters.apply'), () => {
        try {
          save(checkedChapters(field.value, duration));
          close();
        } catch (error) {
          status.textContent = shownError(error);
        }
      }),
    );
  });

const publishDetails = ({ name, media, destinations, current }, publish) =>
  openCollection(t('watch.publish.dialog'), (body, close) => {
    const title = element('input');
    title.value = name.slice(0, MAX_TITLE);
    title.maxLength = MAX_TITLE;
    const targets = element('select');
    for (const { id, label } of destinations) {
      targets.append(optionOf(id, label));
    }
    if (destinations.some(({ id }) => id === current)) targets.value = current;
    const description = element('textarea');
    description.rows = 2;
    description.maxLength = MAX_DESCRIPTION;
    description.value = media.description || '';
    addLabel(body, t('watch.publish.postTo'), targets);
    addLabel(body, t('watch.publish.title'), title);
    addLabel(body, t('watch.publish.description'), description);
    const chapters = chapterField(body, media.chapters ?? []);
    const captions = element('input');
    captions.type = 'file';
    captions.accept = '.vtt,.srt,text/vtt';
    addLabel(body, t('watch.publish.captions'), captions);
    const status = element('p', 'muted');
    status.setAttribute('role', 'status');
    let cues = media.cues ?? [];
    let reading = 0;
    const submit = button(t('watch.publish.submit'), () => {
      try {
        const target = targets.value;
        if (!target || !title.value.trim()) {
          throw textError('error.watch.publishMissing');
        }
        const details = detailsOf({
          ...media,
          description: description.value,
          cues,
          chapters: checkedChapters(chapters.value, media.duration),
        });
        if (!details) throw textError('error.watch.detailsLimit');
        close();
        publish({ target, name: title.value.trim(), details });
      } catch (error) {
        status.textContent = shownError(error);
      }
    });
    const remove = button(t('watch.publish.removeCaptions'), () => {
      reading++;
      cues = [];
      captions.value = '';
      status.textContent = t('watch.publish.captionsRemoved');
      remove.hidden = true;
      submit.disabled = false;
    });
    remove.hidden = cues.length === 0;
    captions.onchange = async () => {
      const file = captions.files[0];
      if (!file) return;
      const revision = ++reading;
      submit.disabled = true;
      try {
        if (file.size > MAX_DETAILS) {
          throw textError('error.watch.captionSize');
        }
        const loaded = captionCues(await file.text());
        if (revision !== reading) return;
        if (!detailsOf({ cues: loaded })) {
          throw textError('error.watch.captionLimit');
        }
        cues = loaded;
        status.textContent = t('watch.publish.captionsLoaded', {
          count: cues.length,
        });
        remove.hidden = false;
      } catch (error) {
        if (revision === reading) status.textContent = shownError(error);
      } finally {
        if (revision === reading) submit.disabled = false;
      }
    };
    body.append(remove, status, submit);
  });

const renderTracks = (video, body, details) => {
  const { chapters, cues, description } = details;
  body.replaceChildren();
  body.hidden = !description && chapters.length === 0 && cues.length === 0;
  if (description) body.append(element('p', 'video-description', description));
  const seek = (time) => {
    if (video.readyState > 0) video.currentTime = time / 1000;
  };
  const timeButton = (time, title) =>
    button(`${timeText(time)} ${title}`, () => seek(time));
  if (chapters.length) {
    const section = element('section', 'video-chapters');
    section.setAttribute('aria-label', t('watch.chapters.label'));
    section.append(element('h2', '', t('watch.chapters.label')));
    for (const { at, title } of chapters) section.append(timeButton(at, title));
    body.append(section);
  }
  if (!cues.length) return () => {};
  const source = URL.createObjectURL(
    new Blob([vttOf(cues)], { type: 'text/vtt' }),
  );
  const track = element('track');
  track.kind = 'captions';
  track.label = t('watch.track.captions');
  track.src = source;
  video.append(track);
  const panel = element('section', 'video-transcript');
  panel.append(element('h2', '', t('watch.track.transcript')));
  const search = element('input');
  search.type = 'search';
  search.placeholder = t('watch.track.search');
  search.setAttribute('aria-label', search.placeholder);
  const list = element('div', 'video-transcript-list');
  const paint = () => {
    const query = search.value.trim().toLowerCase();
    const matches = cues.filter(({ text }) =>
      text.toLowerCase().includes(query),
    );
    list.replaceChildren(
      ...matches.map(({ start, text }) => timeButton(start, text)),
    );
    if (!matches.length) {
      list.append(element('p', 'muted', t('watch.track.none')));
    }
  };
  search.oninput = paint;
  paint();
  panel.append(search, list);
  body.append(panel);
  return () => {
    track.remove();
    URL.revokeObjectURL(source);
  };
};

export { MAX_POSTER, detailsOf, captionCues, vttOf, remapTracks, editChapters };
export { publishDetails, renderTracks };
