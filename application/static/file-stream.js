import { entryOf, rangeOf } from './file-manifest.js';
import { openChunk } from './file-chunks.js';

const DEFAULT_AHEAD = 2;

const readFile = async function* (options) {
  const { fileKey, manifest, fetch, signal, ahead = DEFAULT_AHEAD } = options;
  const start = options.start ?? 0;
  const end = options.end ?? manifest.length;
  const parts = rangeOf(manifest, start, end);
  const queue = [];
  let next = 0;

  const launch = ({ index, from, to }) => {
    const { id } = entryOf(manifest, index);
    const run = async () => {
      const bytes = await fetch(index, id);
      const args = { fileKey, manifest, index, bytes };
      return (await openChunk(args)).subarray(from, to);
    };
    const promise = run();
    promise.catch(() => {});
    return promise;
  };

  const fill = () => {
    while (queue.length <= ahead && next < parts.length) {
      queue.push(launch(parts[next++]));
    }
  };

  fill();
  while (queue.length > 0) {
    signal?.throwIfAborted();
    const part = await queue.shift();
    fill();
    yield part;
  }
};

export { readFile };
