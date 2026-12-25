const DEFAULT_MIME = 'application/octet-stream';

const holdFile = async (metacom, blob, meta) => {
  const { sendBlob } = await import('./files.js');
  const { chat, task = null, signal = null } = meta;
  const files = metacom.api.protectedfiles;
  const { size } = blob;
  const hold = (stream) =>
    files.hold({ stream, chat, size }, { streams: [stream] });
  const { local } = await sendBlob(metacom, blob, hold, { task, signal });
  const name = meta.name ?? (blob.name || 'file');
  const mime = meta.mime ?? (blob.type || DEFAULT_MIME);
  return { local, name, mime, size };
};

export { holdFile };
