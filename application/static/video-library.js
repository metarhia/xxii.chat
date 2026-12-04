import {
  EDIT_PREFIX,
  TYPES,
  createMeta,
  extensionOf,
  typeOf,
} from './recording-files.js';
import { RecordingWriter } from './recorder.js';
import { PartPlayer, readPart } from './recording-edit-media.js';
import { posterOf } from './recording-edit-render.js';

const VIDEO_TYPES = new Map([
  ['video/mp4', 'mp4'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov'],
  ['video/ogg', 'ogv'],
  ['video/x-m4v', 'mp4'],
]);
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'ogv', 'm4v'];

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

const importVideo = async (file, signal, chat = {}) => {
  const isAudio = extensionOf(file.name) === 'm4a';
  const extension = isAudio ? 'm4a' : videoExtension(file);
  if (!extension) {
    throw new Error('Choose an MP4, WebM, MOV, Ogg, or M4A file.');
  }
  signal.throwIfAborted();
  const id = EDIT_PREFIX + crypto.randomUUID();
  const mime = TYPES[extension];
  const { duration, width, height, audio, poster } = await videoProperties(
    () => file,
    signal,
    !isAudio,
  );
  const title = file.name.replace(/\.[^.]+$/, '').trim() || 'Imported video';
  const meta = createMeta({
    id,
    title,
    ...chat,
    started: Date.now(),
    mime,
    extension,
  });
  const writer = new RecordingWriter();
  try {
    await writer.open(id, { ...meta, width, height, audio, imported: true });
    const block = 4 * 1024 * 1024;
    for (let offset = 0; offset < file.size; offset += block) {
      signal.throwIfAborted();
      await writer.write(id, file.slice(offset, offset + block), duration);
    }
    if (poster) await writer.poster(id, poster);
    signal.throwIfAborted();
    await writer.close(id, duration, [], mime);
    return id;
  } catch (error) {
    await writer.discardEdit(id).catch(() => {});
    throw error;
  } finally {
    writer.stop();
  }
};

export { isVideoFile, videoProperties, importVideo };
