import { UPLOAD_BLOCK, assetFields, groupOf } from './studio-assets.js';
import { beginActivity } from './activity.js';
import { sendBlob } from './files.js';
import { t } from './locale.js';

const RETRIES = 3;
const UPLOAD_SHARE = 0.9;
const SEAL_PROGRESS = 0.94;
const OPEN_PROGRESS = 0.97;
let connection = null;

const bindStudioStore = (metacom) => {
  connection = metacom;
};

const studioApi = () => {
  const api = connection?.api.studiostore;
  if (!api) throw new Error('Studio storage is unavailable');
  return api;
};

const listAssets = async (api, owner) => {
  const assets = new Map();
  let after = null;
  do {
    const page = await api.assets({ owner, after });
    for (const asset of page.items) assets.set(asset.checksum, asset);
    after = page.cursor;
  } while (after !== null);
  return assets;
};

const readStudio = async ({ owner = null, assets = true } = {}) => {
  const api = studioApi();
  const settings = await api.settings();
  if (owner !== null && settings.owner !== owner) {
    throw new Error('Studio account changed');
  }
  return {
    ...settings,
    assets: assets ? await listAssets(api, settings.owner) : new Map(),
  };
};

const updateStudio = async (owner, change, options) => {
  const api = studioApi();
  for (let attempt = 1; ; attempt++) {
    const snapshot = await readStudio({ ...options, owner });
    const update = change(snapshot);
    if (!update) return snapshot;
    const { values, remove } = update;
    try {
      const result = await api.save({
        owner: snapshot.owner,
        revision: snapshot.revision,
        values,
        remove,
      });
      const assets = snapshot.assets;
      if (remove) {
        for (const [checksum, asset] of assets) {
          if (asset.id === remove) assets.delete(checksum);
        }
      }
      return {
        ...snapshot,
        ...result,
        values: { ...snapshot.values, ...values },
      };
    } catch (error) {
      if (error.code !== 409 || attempt === RETRIES) throw error;
    }
  }
};

const reportChunk = (task, progress, total, offset, count) => {
  const ratio = total > 0 ? (offset + count) / total : 1;
  const scaled = Math.min(UPLOAD_SHARE, ratio * UPLOAD_SHARE);
  const percent = Math.floor(scaled * 100);
  if (percent === progress.shown) return;
  progress.shown = percent;
  task.update({ progress: scaled });
};

const chunkProgress = (task, progress, total, offset) => (count) => {
  reportChunk(task, progress, total, offset, count);
};

const addAsset = async (owner, file) => {
  const api = studioApi();
  const fields = assetFields({
    name: file.name || 'file',
    type: file.type,
    size: file.size,
  });
  const metacom = connection;
  const { upload } = await api.begin({ owner, ...fields });
  const control = new AbortController();
  const task = beginActivity({
    title: file.name || 'File',
    detail: t('chat.files.uploading'),
    progress: 0,
    cancel: () => control.abort(),
  });
  const progress = { shown: -1 };
  try {
    for (let offset = 0; offset < file.size; offset += UPLOAD_BLOCK) {
      control.signal.throwIfAborted();
      const chunk = file.slice(offset, offset + UPLOAD_BLOCK);
      const onBytes = chunkProgress(task, progress, file.size, offset);
      await sendBlob(
        metacom,
        chunk,
        (id) => {
          const args = { owner, upload, id, offset };
          return api.append(args, { streams: [id] });
        },
        { quiet: true, signal: control.signal, onBytes },
      );
    }
    task.update({
      detail: t('studio.upload.sealing'),
      progress: UPLOAD_SHARE,
    });
    await api.finish({ owner, upload });
    task.update({ progress: SEAL_PROGRESS });
    const assets = await listAssets(api, owner);
    task.update({ progress: OPEN_PROGRESS });
    return { assets, finish: () => task.finish() };
  } catch (error) {
    task.finish();
    await api.cancel({ owner, upload }).catch(() => {});
    throw error;
  }
};

export { addAsset, bindStudioStore, groupOf, readStudio, updateStudio };
