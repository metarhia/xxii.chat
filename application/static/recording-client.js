import { programFileOf, recordingUrlOf } from './recording-files.js';

let connection = null;

const bindRecordingStore = (metacom) => {
  connection = metacom;
};

const recordingApi = () => {
  const api = connection?.api.recordingstore;
  if (!api) throw new Error('Recording storage is unavailable');
  return api;
};

const recordingConnection = () => connection;

const listRecordings = async () => {
  const entries = [];
  let after;
  do {
    const page = await recordingApi().list({ after, limit: 100 });
    entries.push(...page.items);
    after = page.next ?? undefined;
  } while (after !== undefined);
  return entries;
};

const rangeResponse = async (url, size, start, end, signal) => {
  if (end === start) return new Response(new Uint8Array());
  const headers = { Range: `bytes=${start}-${end - 1}` };
  if (start === 0 && end === size) delete headers.Range;
  const response = await fetch(url, { headers, signal });
  if (!response.ok) throw new Error('Recording bytes are unavailable');
  const length = response.headers.get('Content-Length');
  if (length !== null && Number(length) !== end - start) {
    throw new Error('Recording range has an unexpected length');
  }
  return response;
};

const streamResponse = (response) => {
  let reader;
  return new ReadableStream({
    async pull(controller) {
      try {
        reader ??= (await response).body.getReader();
        const { value, done } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      reader ??= (await response).body?.getReader();
      await reader?.cancel(reason);
    },
  });
};

const recordingSource = (entry) => {
  const { id, extension, size, mime } = entry;
  const name = programFileOf(extension);
  const url = recordingUrlOf(id, name);
  return {
    recording: { id, extension, size, mime },
    name,
    url,
    type: mime,
    size,
    stream: () => streamResponse(rangeResponse(url, size, 0, size)),
    slice(start = 0, end = size) {
      const first = Math.min(
        size,
        Math.max(0, start < 0 ? size + start : start),
      );
      const last = Math.max(first, Math.min(size, end < 0 ? size + end : end));
      return {
        size: last - first,
        arrayBuffer: async (signal) =>
          (await rangeResponse(url, size, first, last, signal)).arrayBuffer(),
        stream: () => streamResponse(rangeResponse(url, size, first, last)),
      };
    },
  };
};

export {
  bindRecordingStore,
  recordingApi,
  recordingConnection,
  recordingSource,
  listRecordings,
};
