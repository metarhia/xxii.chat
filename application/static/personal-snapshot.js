import { b64u, fail, hex, unb64u, utf8 } from './canonical.js';
import { hash } from './suite.js';
import { randomId } from './ids.js';
import { isDelta } from './globalstorage.js';
import {
  digestOf,
  openOperation,
  readOperation,
  sealOperation,
} from './protected-operation.js';

const VERSION = 1;
const MANIFEST = 'snapshot';
const PART = 'snapshot-part';
const PART_BYTES = 30000;
const MAX_PARTS = 128;
const MAX_ENTRIES = 65536;

const decoder = new TextDecoder('utf-8', { fatal: true });

const lineOf = ([deviceId, opId, digest]) => `${deviceId}/${opId}/${digest}`;

const rootOf = async (entries) =>
  hex(await hash('snapshot-ops', utf8(entries.map(lineOf).join('\n'))));

const docHashOf = async (bytes) => hex(await hash('snapshot-state', bytes));

const sortEntries = (ops) =>
  ops
    .map((item) => [item.deviceId, item.opId, item.digest])
    .sort((x, y) => (lineOf(x) < lineOf(y) ? -1 : 1));

const deltaIdOf = (opId) => `p-${opId}`;

const buildDocument = (ops, deltas) => {
  const entries = sortEntries(ops);
  const known = new Set(entries.map((item) => deltaIdOf(item[1])));
  const kept = deltas
    .filter((delta) => known.has(delta.id))
    .sort((x, y) => (x.id < y.id ? -1 : 1));
  const bytes = utf8(
    JSON.stringify({ v: VERSION, ops: entries, deltas: kept }),
  );
  return { entries, bytes };
};

const jsonOf = (value) => utf8(JSON.stringify(value));

const createSnapshot = async (options) => {
  const { scope, state, deviceId, signPrivate, keyring, ref, ctr } = options;
  const { ops, deltas, covered } = options;
  if (ops.length > MAX_ENTRIES) fail('snapshot/too-large');
  const { entries, bytes } = buildDocument(ops, deltas);
  const count = Math.ceil(bytes.length / PART_BYTES);
  if (count > MAX_PARTS) fail('snapshot/too-large');
  const manifestId = randomId();
  const common = { keyring, scope, state, deviceId, signPrivate, ref };
  const parts = [];
  const texts = [];
  for (let i = 0; i < count; i++) {
    const chunk = bytes.slice(i * PART_BYTES, (i + 1) * PART_BYTES);
    const plaintext = jsonOf({ snapshot: manifestId, i, data: b64u(chunk) });
    const sealed = await sealOperation({
      ...common,
      type: PART,
      plaintext,
      ctr: await ctr(),
    });
    parts.push({ opId: sealed.opId, digest: sealed.digest });
    texts.push(sealed.text);
  }
  const manifest = {
    v: VERSION,
    count: entries.length,
    covered,
    opsRoot: await rootOf(entries),
    docHash: await docHashOf(bytes),
    size: bytes.length,
    parts,
  };
  const sealed = await sealOperation({
    ...common,
    type: MANIFEST,
    plaintext: jsonOf(manifest),
    ctr: await ctr(),
    opId: manifestId,
  });
  return {
    texts: [sealed.text, ...texts],
    manifest,
    opId: manifestId,
    header: sealed.header,
    entries,
  };
};

const refuse = (code) => fail(code);

const openAll = async (texts, context) => {
  const opened = [];
  for (const text of texts) {
    const done = await openOperation({ ...context, text });
    if (!done.ok) {
      const error = new Error(`snapshot/${done.code}`);
      error.code =
        done.disposition === 'defer' ? done.code : 'snapshot/refused';
      error.reason = done.code;
      throw error;
    }
    opened.push(done);
  }
  return opened;
};

const parseJson = (bytes) => {
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    return refuse('snapshot/shape');
  }
};

const isEntry = (item) =>
  Array.isArray(item) &&
  item.length === 3 &&
  item.every((value) => typeof value === 'string');

const checkDocument = (doc, manifest) => {
  const isShape =
    doc?.v === VERSION && Array.isArray(doc.ops) && Array.isArray(doc.deltas);
  if (!isShape || !doc.ops.every(isEntry)) refuse('snapshot/shape');
  if (doc.ops.length !== manifest.count) refuse('snapshot/count');
  const known = new Set(doc.ops.map((item) => deltaIdOf(item[1])));
  const seen = new Set();
  for (const delta of doc.deltas) {
    const { id, entity, target, data } = delta ?? {};
    const isNames = [id, entity, target].every((v) => typeof v === 'string');
    if (!isNames || !isDelta(data)) refuse('snapshot/delta');
    if (!known.has(id) || seen.has(id)) refuse('snapshot/delta');
    seen.add(id);
  }
};

const verifySnapshot = async (options) => {
  const { texts, context, scope, userId } = options;
  const isList = Array.isArray(texts) && texts.length > 0;
  if (!isList || texts.length > MAX_PARTS + 1) refuse('snapshot/shape');
  const opened = await openAll(texts, context);
  const [head, ...rest] = opened;
  const { header } = head;
  const isManifest = header.type === MANIFEST;
  const isScope = header.scope === scope && header.userId === userId;
  if (!isManifest || !isScope) refuse('snapshot/scope');
  const manifest = parseJson(head.plaintext);
  const isShape =
    manifest.v === VERSION &&
    Array.isArray(manifest.parts) &&
    manifest.parts.length === rest.length;
  if (!isShape) refuse('snapshot/shape');
  const chunks = [];
  for (let i = 0; i < rest.length; i++) {
    const part = rest[i];
    const { opId, digest } = manifest.parts[i];
    const same = part.header.opId === opId;
    const text = texts[i + 1];
    const actual = await digestOf(text);
    const binds = actual === digest;
    const isOwn =
      part.header.deviceId === header.deviceId &&
      part.header.membershipHead === header.membershipHead &&
      part.header.keyId === header.keyId &&
      part.header.scope === scope &&
      part.header.type === PART;
    if (!same || !binds || !isOwn) refuse('snapshot/part');
    const body = parseJson(part.plaintext);
    const isMine = body.snapshot === header.opId && body.i === i;
    if (!isMine || typeof body.data !== 'string') refuse('snapshot/part');
    chunks.push(unb64u(body.data));
  }
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  if (size !== manifest.size) refuse('snapshot/size');
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  const docHash = await docHashOf(bytes);
  if (docHash !== manifest.docHash) refuse('snapshot/hash');
  const doc = parseJson(bytes);
  checkDocument(doc, manifest);
  const root = await rootOf(doc.ops);
  if (root !== manifest.opsRoot) refuse('snapshot/root');
  const isCovered = Number.isSafeInteger(manifest.covered);
  if (!isCovered || manifest.covered < manifest.count) {
    refuse('snapshot/covered');
  }
  const { sender } = head;
  return { header, manifest, ops: doc.ops, deltas: doc.deltas, texts, sender };
};

const coverageOf = async (snapshot, fetched) => {
  const digests = new Map(
    snapshot.ops.map((item) => [`${item[0]}/${item[1]}`, item[2]]),
  );
  const bad = [];
  for (const text of fetched) {
    let key = 'unreadable';
    let digest = null;
    try {
      const { header } = readOperation(text);
      key = `${header.deviceId}/${header.opId}`;
      digest = digests.get(key);
    } catch {
      bad.push(key);
      continue;
    }
    const actual = await digestOf(text);
    if (digest !== actual) bad.push(key);
  }
  return bad;
};

export {
  VERSION,
  MANIFEST,
  PART,
  PART_BYTES,
  MAX_PARTS,
  rootOf,
  createSnapshot,
  verifySnapshot,
  coverageOf,
};
