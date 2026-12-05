import { fail, unb64u } from './canonical.js';
import { sealManifest, MAX_LENGTH } from './file-manifest.js';
import { createFileWriter } from './file-stream.js';
import { fileMutation, FILE_TYPE } from './file-operation.js';
import { randomId } from './ids.js';

const encoder = new TextEncoder();

const mediaOf = (input) => {
  const { name, mime, kind = 'file', width, height, duration } = input;
  const media = { name, mime, kind };
  if (width !== undefined) media.width = width;
  if (height !== undefined) media.height = height;
  if (duration !== undefined) media.duration = duration;
  return media;
};

const commitManifest = async (session, manifest) => {
  const { keyring } = session;
  const sealed = await sealManifest({ keyring, manifest });
  return { sealed, bytes: encoder.encode(sealed.text) };
};

const publish = async (
  session,
  blobs,
  manifest,
  signal = session.signal,
  transfer,
  link,
) => {
  signal?.throwIfAborted();
  const { sealed, bytes } = await commitManifest(session, manifest);
  if (manifest.state === 'final') {
    if (link) {
      await session.bodies.link(sealed.id, manifest, link);
    } else {
      await session.bodies.complete(transfer, manifest, { id: sealed.id });
    }
  }
  await blobs.put(sealed.id, bytes, { verify: false });
  const ref = { fileId: manifest.fileId, rev: manifest.rev };
  const mutation = fileMutation({ ...ref, manifest: sealed.id });
  signal?.throwIfAborted();
  await session.store.commit(mutation, FILE_TYPE);
  session.kick?.();
  return sealed.id;
};

const nativeSource = async function* (source, bodies, id, signal) {
  const limit = 4 * 1024 * 1024;
  for await (const part of source) {
    signal?.throwIfAborted();
    const bytes = part instanceof Uint8Array ? part : new Uint8Array(part);
    for (let at = 0; at < bytes.length; at += limit) {
      await bodies.append(id, bytes.subarray(at, at + limit));
    }
    yield bytes;
  }
};

const ingest = async (task) => {
  const { session, blobs, source, input, signal, onProgress } = task;
  const { chunkSize, base = null, link, publication } = task;
  const { scope, userId, keyring } = session;
  if (input.size !== undefined && input.size > MAX_LENGTH) {
    fail('file/too-large');
  }
  const options = { keyring, scope, owner: userId, media: mediaOf(input) };
  if (chunkSize !== undefined) options.chunkSize = chunkSize;
  if (publication !== undefined) options.fileId = publication;
  if (base !== null) {
    options.fileId = base.manifest.fileId;
    options.salt = unb64u(base.manifest.salt);
    options.rev = base.manifest.rev + 1;
    options.parent = base.id;
  }
  const writer = createFileWriter(options);
  const transfer = link ? null : randomId();
  if (transfer) await session.bodies.begin(transfer);
  const stream = transfer
    ? nativeSource(source, session.bodies, transfer, signal)
    : source;
  let bytes = 0;
  try {
    for await (const chunk of writer.write(stream)) {
      signal?.throwIfAborted();
      bytes += chunk.length;
      onProgress?.({ count: writer.count(), bytes });
    }
    const manifest = await writer.finish();
    await blobs.flush();
    const manifestId = await publish(
      session,
      blobs,
      manifest,
      signal,
      transfer,
      link,
    );
    await blobs.flush();
    session.indexManifest?.(manifestId, manifest);
    return { manifest, manifestId };
  } catch (error) {
    if (transfer) await session.bodies.evict(transfer).catch(() => {});
    throw error;
  }
};

export { mediaOf, publish, ingest };
