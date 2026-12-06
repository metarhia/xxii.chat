const DEFAULT_MIME = 'application/octet-stream';

const addProtectedFile = async (metacom, blob, meta = {}) => {
  const { sendBlob } = await import('./files.js');
  const name = meta.name ?? blob.name ?? 'file';
  const mime = meta.mime ?? (blob.type || DEFAULT_MIME);
  const { files = metacom.api.protectedfiles } = meta;
  const input = { ...meta, name, mime, size: blob.size };
  delete input.files;
  delete input.task;
  delete input.signal;
  return sendBlob(metacom, blob, (stream) => files.add({ ...input, stream }), {
    task: meta.task ?? null,
    signal: meta.signal ?? null,
  });
};

const remoteRecordingOf = (item) => ({
  id: `remote-${item.fileId}`,
  title: item.name,
  chatName: 'Synced',
  state: 'done',
  started: item.at,
  stopped: item.at,
  duration: item.duration,
  size: item.length,
  mime: item.mime,
  extension: '',
  folder: '',
  remote: {
    fileId: item.fileId,
    status: item.status,
    present: item.present,
    chunks: item.chunks,
    kind: item.kind,
  },
  posterUrl: '',
});

const remoteLabelOf = ({ status, present, chunks }) => {
  if (status === 'complete') return 'On this device';
  if (status === 'fetching') return 'Fetching';
  if (status === 'unavailable' || status === 'quota') return 'Not available';
  const percent = chunks > 0 ? Math.floor((present / chunks) * 100) : 0;
  return present > 0 ? `On another device · ${percent}%` : 'On another device';
};

const createRemote = (loadApi) => ({
  list: async () => {
    const api = loadApi();
    if (!api?.recordings) return [];
    const { items } = await api.recordings();
    return items;
  },
  url: async (fileId) => loadApi().url({ fileId }),
});

export { addProtectedFile, remoteRecordingOf, remoteLabelOf, createRemote };
