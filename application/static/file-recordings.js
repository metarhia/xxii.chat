import { typeOf } from './recording-files.js';
import { sha256Hex } from './hash.js';
import { utf8 } from './canonical.js';
import { randomId } from './ids.js';
import { findProductRecord, productData, productId } from './storage-schema.js';
import {
  TYPES,
  EDIT_PREFIX,
  isExternalRecording,
  isPendingEdit,
} from './recording-files.js';

const ENTITY = 'recording-publication';
const CONSENT = 'recording-publisher';
const MAX_NAME = 160;
const SYNCED = ['recording', 'video'];

const scopeOf = ({ userId }) => `local:recording-publication:${userId}`;
const consentId = ({ userId }) => `${CONSENT}:${userId}`;
const keyOf = async (own, recording) => {
  const digest = await sha256Hex(utf8(JSON.stringify([own.userId, recording])));
  return `${ENTITY}:${digest}`;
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

const createRecordingSync = (options) => {
  const { service, storage, source, account, identity } = options;
  const { report = () => {} } = options;
  let running = null;

  const check = async (own) => {
    const current = await identity();
    if (current?.userId !== own.userId || current.deviceId !== own.deviceId) {
      throw new Error('Recording publisher account changed');
    }
  };

  const allow = async (own) => {
    const signal = identity.signal?.();
    await check(own);
    const target = consentId(own);
    const scope = scopeOf(own);
    const id = productId(CONSENT, scope, target);
    return storage.set(id, productData(CONSENT, target, { enabled: true }), {
      entity: CONSENT,
      scope,
      sync: 'local',
      signal,
    });
  };

  const allowed = async (own) => {
    const record = await findProductRecord(storage, consentId(own), {
      entity: CONSENT,
      scope: scopeOf(own),
    });
    return (
      record?.entity === CONSENT &&
      record.scope === scopeOf(own) &&
      record.data.enabled === true
    );
  };

  const save = async (own, recording, { fileId, length }) => {
    const signal = identity.signal?.();
    const target = await keyOf(own, recording);
    const scope = scopeOf(own);
    const id = productId(ENTITY, scope, target);
    await check(own);
    await storage.set(
      id,
      productData(ENTITY, target, { recording, fileId, length }),
      {
        entity: ENTITY,
        scope,
        sync: 'local',
        signal,
      },
    );
  };

  const sourceOf = async (own, fileId) => {
    const { items } = await storage.query({
      entity: ENTITY,
      scope: scopeOf(own),
      where: { fileId },
      limit: 1,
    });
    return items[0]?.data.recording;
  };

  const isAllowed = (kind) => {
    const { publish } = service.settings();
    return kind === 'recording' ? publish.recordings : publish.media;
  };

  const run = async () => {
    const own = await account();
    const result = { added: 0, skipped: 0, failed: 0 };
    if (!own) return result;
    const canPublish = await allowed(own);
    if (!canPublish) return result;
    for (const entry of await source.list()) {
      const { id, meta } = entry;
      const kind = kindOf(id);
      const stored = await findProductRecord(storage, await keyOf(own, id), {
        entity: ENTITY,
        scope: scopeOf(own),
      });
      if (
        !isEligible(entry) ||
        !isAllowed(kind) ||
        Number.isSafeInteger(stored?.data?.length)
      ) {
        result.skipped++;
        continue;
      }
      try {
        await check(own);
        const fileId = stored?.data?.fileId ?? randomId();
        if (!stored) await save(own, id, { fileId, length: null });
        const file = await entry.open();
        const added = await service.add({
          expected: own,
          source: file.stream(),
          link: file.link,
          publication: fileId,
          name: nameOf(meta),
          mime: mimeOf(meta),
          kind,
          duration: Number.isFinite(meta.duration) ? meta.duration : undefined,
          size: file.size,
        });
        await save(own, id, added);
        result.added++;
      } catch (error) {
        result.failed++;
        report(error);
      }
    }
    return result;
  };

  const publish = () => {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };

  const remote = async () => {
    const own = await account();
    if (!own) return [];
    const { items: files } = await service.list();
    const found = [];
    for (const file of files) {
      if (!SYNCED.includes(file.kind)) continue;
      const local = await sourceOf(own, file.fileId);
      const isHeld = local === undefined ? false : await source.has(local);
      if (isHeld) continue;
      found.push(file);
    }
    return found;
  };

  return { allow, publish, remote };
};

export { kindOf, isEligible, createRecordingSync };
