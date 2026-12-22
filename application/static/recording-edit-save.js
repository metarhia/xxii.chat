import { EDIT_PREFIX, createMeta, spaceOf } from './recording-files.js';
import { recordingApi } from './recording-client.js';
import { programFileOf, recordingUrlOf } from './recording-files.js';
import { RecordingWriter } from './recorder.js';
import { renderEdit, posterOf } from './recording-edit-render.js';
import { codecEdit, canRetry } from './recording-edit-codec.js';
import { PartPlayer, readPart } from './recording-edit-media.js';
import { segmentsOf } from './recording-edit-logic.js';
import { prepareWaveform } from './video-edit-silence.js';
import { codedError } from './coded-error.js';

const publishedEdit = async (id) => {
  try {
    const entry = await recordingApi().meta({ recording: id });
    return entry?.state === 'done' ? entry : null;
  } catch {
    return null;
  }
};

const verifyEdit = async (id, config) => {
  const { format, parts, timeline, signal, options } = config;
  const name = programFileOf(format.extension);
  const url = `${recordingUrlOf(id, name)}?preview=1`;
  const video = document.createElement('video');
  const player = new PartPlayer(video, () => url);
  try {
    const audioOnly = options?.output === 'audio';
    const output = await readPart(player, { index: 0 }, signal, audioOnly);
    const segments = segmentsOf(parts, timeline.kept);
    if (
      options?.output !== 'mute' &&
      !output.audio &&
      segments.some(({ part }) => part.audio)
    ) {
      throw codedError(
        'recording.error.audioLost',
        'The encoder did not preserve the audio in this edit.',
      );
    }
    return output;
  } finally {
    player.clear();
  }
};

const copyEdit = async (options, write) => {
  const { parts, source, signal, remux, timeline, format, progress } = options;
  const player = new PartPlayer(document.createElement('video'), source);
  let poster;
  try {
    await player.seek(parts[0], timeline.kept[0].start, signal);
    const canvas = document.createElement('canvas');
    const factor = Math.min(1, 480 / Math.max(parts[0].width, parts[0].height));
    canvas.width = Math.max(1, Math.round(parts[0].width * factor));
    canvas.height = Math.max(1, Math.round(parts[0].height * factor));
    canvas
      .getContext('2d')
      .drawImage(player.video, 0, 0, canvas.width, canvas.height);
    poster = await posterOf(canvas);
  } finally {
    player.clear();
  }
  await remux.copy(write, progress);
  return { poster, mime: format.mime };
};

const encodeEdit = async (options) => {
  const encoded = options.codec === false ? null : await codecEdit(options);
  return encoded ?? renderEdit(options);
};

const saveWith = async (options) => {
  const { title, entry, format, timeline, signal } = options;
  signal.throwIfAborted();
  const estimate = await navigator.storage.estimate?.();
  if (
    spaceOf(estimate) === 'full' ||
    options.remux?.size > estimate?.quota - estimate?.usage
  ) {
    throw codedError(
      'recording.error.editSpace',
      'There is too little browser storage for an edited copy.',
    );
  }
  signal.throwIfAborted();
  const id = EDIT_PREFIX + crypto.randomUUID();
  const meta = createMeta({
    id,
    title,
    chat: entry.chat,
    chatName: entry.chatName,
    started: Date.now(),
    mime: format.mime,
    extension: format.extension,
    videoDetails: options.videoDetails,
  });
  const writer = new RecordingWriter();
  let saved = false;
  try {
    await writer.open(id, meta);
    const write = (chunk, duration) => writer.write(id, chunk, duration);
    const { poster, mime } = options.remux
      ? await copyEdit(options, write)
      : await encodeEdit({ ...options, write });
    signal.throwIfAborted();
    if (poster) await writer.poster(id, await poster.arrayBuffer());
    await writer.finishEdit(id, timeline.duration);
    const { duration, audio } = await verifyEdit(id, options);
    signal.throwIfAborted();
    options.finalizing?.();
    let finished;
    try {
      finished = await writer.close(id, duration, [], mime);
    } catch (error) {
      finished = await publishedEdit(id);
      if (!finished) throw error;
    }
    saved = true;
    prepareWaveform(finished, audio && options.options?.output !== 'mute');
    return id;
  } finally {
    if (!saved) await writer.discardEdit(id).catch(() => {});
    writer.stop();
  }
};

const saveEdit = async (options) => {
  try {
    return await saveWith(options);
  } catch (error) {
    if (options.signal.aborted || !canRetry(error)) throw error;
    return saveWith({ ...options, codec: false });
  }
};

export { saveEdit };
