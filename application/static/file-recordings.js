import { typeOf } from './recording-files.js';
import { sha256Hex } from './hash.js';
import { utf8 } from './canonical.js';
import { personalScope } from './scopes.js';
import { targetOf } from './personal-merge.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import {
  TYPES,
  EDIT_PREFIX,
  isExternalRecording,
  isPendingEdit,
} from './recording-files.js';

const ENTITY = 'recording-publication';
const RECORDING = 'local-recording';
const RECORDINGS = 'recordings';
const MAX_NAME = 160;
const PAGE = 64;

const scopeOf = ({ userId }) => `local:recording-publication:${userId}`;
const sourceScope = ({ userId }) => `local:recordings:${userId}`;
const bindingOf = ({ userId, deviceId }) => ({
  scope: personalScope(userId),
  deviceId,
});

const localIdOf = async (own, recording) => {
  const scope = sourceScope(own);
  const key = await sha256Hex(utf8(`${scope}/${recording}`));
  return productId(RECORDING, scope, `recording-${key}`);
};

const kindOf = (id) => (id.startsWith(EDIT_PREFIX) ? 'video' : 'recording');

const isEligible = (entry) => {
  const { id, meta } = entry;
  if (typeof meta?.state !== 'string' || meta.state !== 'done') return false;
  if (isPendingEdit(id, meta)) return false;
  return !isExternalRecording(meta) && typeof meta.extension === 'string';
};

const nameOf = (meta) => {
  const title = `${meta.title ?? ''}`.trim() || 'Recording';
  return Array.from(title.normalize('NFC')).slice(0, MAX_NAME).join('');
};

const mimeOf = (meta) => {
  const mime = typeOf(meta.mime);
  if (/^[a-z]+\/[a-z0-9.+-]+$/.test(mime)) return mime;
  return TYPES[meta.extension] ?? 'application/octet-stream';
};

const durationOf = (meta) => {
  const duration = Math.round(meta.duration);
  return Number.isSafeInteger(duration) && duration > 0 ? duration : 0;
};

const atOf = (meta) =>
  Number.isSafeInteger(meta.started) ? meta.started : Date.now();

const createRecordingSync = (options) => {
  const { personal, files, storage, source, account, identity } = options;
  const { report = () => {} } = options;
  let running = null;

  const check = async (own) => {
    const current = await identity();
    if (current?.userId !== own.userId || current.deviceId !== own.deviceId) {
      throw new Error('Recording publisher account changed');
    }
  };

  const keep = async (own, entity, target, data) => {
    const signal = identity.signal?.();
    await check(own);
    const scope = scopeOf(own);
    const id = productId(entity, scope, target);
    const value = productData(entity, target, data);
    const sync = 'local';
    return storage.set(id, value, { entity, scope, sync, signal });
  };

  const find = (own, entity, target) =>
    findProductRecord(storage, target, { entity, scope: scopeOf(own) });

  const isAllowed = async (kind) => {
    const { publish } = await files.settings();
    return kind === 'recording' ? publish.recordings : publish.media;
  };

  const valueOf = async (own, target) => {
    const expected = bindingOf(own);
    const args = { entity: RECORDINGS, target, expected };
    const { items } = await personal.query(args);
    return items[0]?.value ?? null;
  };

  const write = async (own, target, fields) => {
    await check(own);
    const expected = bindingOf(own);
    await personal.mutate({ entity: RECORDINGS, target, fields, expected });
  };

  const upload = async (own, entry, target) => {
    const { id, meta } = entry;
    const file = await entry.open();
    const chat = personalScope(own.userId);
    const { size } = file;
    const { local } = await files.hold({ chat, size }, file.stream());
    const name = nameOf(meta);
    const mime = mimeOf(meta);
    await write(own, target, {
      name,
      kind: kindOf(id),
      file: { local, name, mime, size },
      duration: durationOf(meta),
      at: atOf(meta),
    });
  };

  const publishOne = async (own, entry, isAsked = false) => {
    const target = targetOf(RECORDINGS, entry.id);
    const value = await valueOf(own, target);
    const name = nameOf(entry.meta);
    if (value?.file !== undefined) {
      if (value.name !== name) await write(own, target, { name });
      return false;
    }
    if (!isEligible(entry)) return false;
    if (!isAsked) {
      const isWanted = await isAllowed(kindOf(entry.id));
      if (!isWanted) return false;
    }
    const local = await localIdOf(own, entry.id);
    await keep(own, ENTITY, local, { recording: entry.id });
    await upload(own, entry, target);
    return true;
  };

  const unpublish = async (own, local) => {
    const record = await find(own, ENTITY, local);
    const recording = record?.data.recording;
    if (typeof recording !== 'string') return;
    const target = targetOf(RECORDINGS, recording);
    const expected = bindingOf(own);
    await check(own);
    await personal.mutate({ entity: RECORDINGS, target, gone: true, expected });
    const { scope, revision } = record;
    await storage.delete(record.recordId, { entity: ENTITY, scope, revision });
  };

  const run = async () => {
    const own = await account();
    const result = { added: 0, skipped: 0, failed: 0 };
    if (!own) return result;
    let after;
    do {
      const page = await source.list({ after, limit: PAGE });
      for (const entry of page.items) {
        try {
          if (await publishOne(own, entry)) result.added++;
          else result.skipped++;
        } catch (error) {
          result.failed++;
          report(error);
        }
      }
      after = page.next ?? undefined;
    } while (after !== undefined);
    return result;
  };

  const publish = () => {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };

  const changedOne = async (event) => {
    const own = await account();
    if (!own || event.scope !== sourceScope(own)) return;
    if (event.deleted) {
      await unpublish(own, event.id);
      return;
    }
    const data = await storage.get(event.id);
    if (typeof data?.recording !== 'string') return;
    const entry = await source.entry(data.recording);
    if (entry !== null) await publishOne(own, entry);
  };

  const isRelevant = (event) => {
    if (event?.entity !== RECORDING || event.origin === 'evict') return false;
    const meta = event.delta?.meta;
    return event.deleted || meta?.state === 'done' || 'title' in (meta ?? {});
  };

  const changed = (event) => {
    if (isRelevant(event)) changedOne(event).catch(report);
  };

  // An explicit request puts one recording into the list, whatever the
  // settings say
  const keepOne = async (recording) => {
    const own = await account();
    const entry = own ? await source.entry(recording) : null;
    if (entry === null) return false;
    const value = await valueOf(own, targetOf(RECORDINGS, entry.id));
    if (value?.file !== undefined) return true;
    return publishOne(own, entry, true);
  };

  return { changed, publish, keep: keepOne };
};

export { createRecordingSync };
