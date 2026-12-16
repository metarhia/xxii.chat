import { TYPES, fileNameOf, safeChar, typeOf } from './recording-files.js';
import { programFileOf, recordingUrlOf, isDated } from './recording-files.js';

const exportNameOf = (chat, started, extension) =>
  isDated(started)
    ? fileNameOf(chat, started, extension)
    : programFileOf(extension);

const downloadUrlOf = (id, extension, name) => {
  const url = recordingUrlOf(id, programFileOf(extension));
  const query = new URLSearchParams({ download: '1', name });
  return `${url}?${query}`;
};

const mediaNameOf = (title, extension) => {
  const base = Array.from(title, safeChar)
    .join('')
    .trim()
    .replace(/[. ]+$/, '');
  return base ? `${base}.${extension}` : programFileOf(extension);
};

const pickExportFile = async (name, extension, mime = '') => {
  const accept = { [typeOf(mime) || TYPES[extension]]: [`.${extension}`] };
  try {
    return await globalThis.showSaveFilePicker({
      suggestedName: name,
      types: [{ accept }],
    });
  } catch (error) {
    if (error.name === 'AbortError') return null;
    throw error;
  }
};

const exportFile = async (file, target, progress, signal) => {
  let bytes = 0;
  let percent = 0;
  const { size } = file;
  progress(percent);
  const counter = new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      const next = Math.min(99, Math.floor((100 * bytes) / size));
      if (next > percent) {
        percent = next;
        progress(percent);
      }
      controller.enqueue(chunk);
    },
  });
  const writable = await target.createWritable();
  await file.stream().pipeThrough(counter).pipeTo(writable, { signal });
  progress(100);
};

export { exportNameOf, downloadUrlOf };
export { mediaNameOf };
export { pickExportFile, exportFile };
