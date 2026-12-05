import { listRecordings } from './recording-client.js';
import { isExternalRecording } from './recording-files.js';
import { plural } from './view.js';

const isFinished = (meta) =>
  !isExternalRecording(meta) &&
  (meta?.state === 'done' || meta?.state === 'interrupted');

const localIdsOf = async () => {
  const entries = await listRecordings();
  return new Set(entries.filter(isFinished).map(({ id }) => id));
};

const sameIds = (first, second) =>
  first.size === second.size && [...first].every((id) => second.has(id));

const linksOf = (items, local) => {
  const byCall = new Map();
  if (local.size === 0) return byCall;
  for (const item of items) {
    if (item.kind !== 'recording' || !local.has(item.id)) continue;
    if (!item.call) continue;
    const ids = byCall.get(item.call) ?? [];
    ids.push(item.id);
    byCall.set(item.call, ids);
  }
  return byCall;
};

const callLinkText = (count) => `▶ ${plural(count, 'recording', 'recordings')}`;

export { localIdsOf, sameIds, linksOf, callLinkText };
