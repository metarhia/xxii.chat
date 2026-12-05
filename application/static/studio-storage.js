import { UPLOAD_BLOCK, assetFields, groupOf } from './studio-assets.js';

const RETRIES = 3;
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

const addAsset = async (owner, file) => {
  const api = studioApi();
  const fields = assetFields({
    name: file.name || 'file',
    type: file.type,
    size: file.size,
  });
  const metacom = connection;
  const { sendBlob } = await import('./files.js');
  const { upload } = await api.begin({ owner, ...fields });
  try {
    for (let offset = 0; offset < file.size; offset += UPLOAD_BLOCK) {
      const chunk = file.slice(offset, offset + UPLOAD_BLOCK);
      await sendBlob(metacom, chunk, (id) =>
        api.append({ owner, upload, id, offset }),
      );
    }
    await api.finish({ owner, upload });
  } catch (error) {
    await api.cancel({ owner, upload }).catch(() => {});
    throw error;
  }
  return listAssets(api, owner);
};

export { addAsset, bindStudioStore, groupOf, readStudio, updateStudio };
