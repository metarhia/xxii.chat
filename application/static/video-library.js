import {
  EDIT_PREFIX,
  TYPES,
  createMeta,
  extensionOf,
  typeOf,
} from './recording-files.js';
import { RecordingWriter, TRANSFER_BYTES } from './recorder.js';
import { beginActivity } from './activity.js';
import { PartPlayer, readPart } from './recording-edit-media.js';
import { posterOf } from './recording-edit-render.js';
import { prepareWaveform } from './video-edit-silence.js';
import { textError } from './coded-error.js';
import { t } from './locale.js';

const VIDEO_TYPES = new Map([
  ['video/mp4', 'mp4'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov'],
  ['video/ogg', 'ogv'],
  ['video/x-m4v', 'mp4'],
]);
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'ogv', 'm4v'];
const UPLOAD_SHARE = 0.9;
const PREVIEW_PROGRESS = 0.93;
const SEAL_PROGRESS = 0.96;

const videoExtension = ({ name, type, mime }) => {
  const content = typeOf(type ?? mime);
  if (content && content !== 'application/octet-stream') {
    return VIDEO_TYPES.get(content) ?? '';
  }
  const extension = extensionOf(name ?? '');
  if (extension === 'm4v') return 'mp4';
  return VIDEO_EXTENSIONS.includes(extension) ? extension : '';
};

const isVideoFile = (file) =>
  Boolean(
    videoExtension(file) || typeOf(file.type ?? file.mime).startsWith('video/'),
  );

const videoProperties = async (source, signal, makePoster = false) => {
  const video = document.createElement('video');
  video.preload = 'auto';
  const player = new PartPlayer(video, source);
  try {
    const part = await readPart(player, { index: 0 }, signal, !makePoster);
    if (!makePoster) return part;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 480 / Math.max(part.width, part.height));
    canvas.width = Math.max(1, Math.round(part.width * scale));
    canvas.height = Math.max(1, Math.round(part.height * scale));
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { ...part, poster: await posterOf(canvas) };
  } finally {
    player.clear();
  }
};

const importVideo = async (file, signal, options = {}) => {
  const { chat, chatName, onProgress } = options;
  const isAudio = extensionOf(file.name) === 'm4a';
  const extension = isAudio ? 'm4a' : videoExtension(file);
  if (!extension) {
    throw textError('error.watch.importType');
  }
  const control = new AbortController();
  const task = beginActivity({
    title: file.name || t('watch.import.video'),
    detail: t('watch.import.preparing'),
    progress: 0,
    cancel: () => control.abort(),
  });
  const active = signal
    ? AbortSignal.any([signal, control.signal])
    : control.signal;
  const finish = () => task.finish();
  let shown = -1;
  const report = (ratio) => {
    const next = Math.min(1, Math.max(0, ratio));
    const percent = Math.floor(next * 100);
    if (percent === shown && next < 1) return;
    shown = percent;
    task.update({ progress: next });
    onProgress?.(next);
  };
  const place = {};
  if (chat) place.chat = chat;
  if (chatName) place.chatName = chatName;
  const id = EDIT_PREFIX + crypto.randomUUID();
  let writer = null;
  let opened = false;
  try {
    active.throwIfAborted();
    const mime = TYPES[extension];
    const measured = await videoProperties(() => file, active, !isAudio);
    const { duration, width, height, audio, poster } = measured;
    const title =
      file.name.replace(/\.[^.]+$/, '').trim() || t('watch.import.untitled');
    const meta = createMeta({
      id,
      title,
      ...place,
      started: Date.now(),
      mime,
      extension,
    });
    writer = new RecordingWriter();
    await writer.open(id, { ...meta, width, height, audio, imported: true });
    opened = true;
    task.update({ detail: t('watch.import.uploading') });
    for (let offset = 0; offset < file.size; offset += TRANSFER_BYTES) {
      active.throwIfAborted();
      const part = file.slice(offset, offset + TRANSFER_BYTES);
      await writer.write(id, part, duration, {
        signal: active,
        onBytes: (count) => {
          const ratio = file.size > 0 ? (offset + count) / file.size : 1;
          report(ratio * UPLOAD_SHARE);
        },
      });
    }
    report(UPLOAD_SHARE);
    if (poster) {
      task.update({ detail: t('watch.import.preview') });
      await writer.poster(id, poster, { signal: active });
      report(PREVIEW_PROGRESS);
    }
    active.throwIfAborted();
    task.update({ detail: t('watch.import.finalizing'), canCancel: false });
    const entry = await writer.close(id, duration, [], mime);
    prepareWaveform(entry, audio);
    report(SEAL_PROGRESS);
    return { id, finish };
  } catch (error) {
    finish();
    if (opened) await writer.discardEdit(id).catch(() => {});
    throw error;
  } finally {
    writer?.stop();
  }
};

export { isVideoFile, videoProperties, importVideo };
