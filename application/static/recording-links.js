import { listRecordings } from './recording-client.js';
import { isFinishedRecording } from './recording-files.js';
import { t } from './locale.js';

const localIdsOf = async () => {
  const entries = await listRecordings();
  return new Set(entries.filter(isFinishedRecording).map(({ id }) => id));
};

const sameIds = (first, second) =>
  first.size === second.size && [...first].every((id) => second.has(id));

const linksOf = (items, local, localOf = (id) => id) => {
  const byCall = new Map();
  if (local.size === 0) return byCall;
  for (const item of items) {
    if (item.kind !== 'recording' || !item.call) continue;
    const id = localOf(item.id);
    if (!local.has(id)) continue;
    const ids = byCall.get(item.call) ?? [];
    ids.push(id);
    byCall.set(item.call, ids);
  }
  return byCall;
};

const callLinkText = (count) => t('recording.call.links', { count });

export { localIdsOf, sameIds, linksOf, callLinkText };
