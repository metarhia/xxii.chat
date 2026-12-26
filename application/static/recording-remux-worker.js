import { recordingSource } from './recording-client.js';
import { planRemux, copyRemux } from './recording-remux.js';
import { smartRemux } from './recording-smart-cut.js';

let next;
const wait = (message, transfer = []) => {
  const ready = Promise.withResolvers();
  next = ready.resolve;
  self.postMessage(message, transfer);
  return ready.promise;
};

const run = async (input) => {
  const { recording, blob, extension, timeline, duration, smart } = input;
  const source = recording ? recordingSource(recording) : blob;
  const signal = new AbortController().signal;
  const exact = smart
    ? await smartRemux(source, extension, timeline, duration, signal).catch(
        (error) => ({ error }),
      )
    : null;
  const plan = exact?.parts
    ? exact
    : await planRemux(source, extension, timeline, duration, signal);
  await wait({
    timeline: plan.timeline,
    size: plan.size,
    smart: plan === exact,
    fallback: exact?.error?.message ?? null,
  });
  await copyRemux(
    source,
    plan,
    (chunk) => wait({ chunk }, [chunk.buffer]),
    signal,
  );
  self.postMessage({ done: true });
};
const failed = ({ message, code }) => {
  self.postMessage({ error: message, code });
};
self.onmessage = ({ data }) => {
  if (data.next) next();
  else run(data).catch(failed);
};
