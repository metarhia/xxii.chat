'use strict';

const { createLocks } = require('../fakes.js');

const library = () => import('../../application/static/globalstorage.js');

const productStorage = async (options = {}) => {
  const { open } = await library();
  const { productSchema } =
    await import('../../application/static/storage-schema.js');
  const storage = await open({
    memory: true,
    schema: productSchema,
    ...options,
  });
  await Promise.all(
    ['xxii-protected-state', 'xxii-protected-bodies'].map((id) =>
      storage.keys.loadOrCreate(id, 'data'),
    ),
  );
  return storage;
};

const identityEnvironment = async (options = {}, open = {}) => {
  const { createMemoryFiles } = await library();
  const files = options.files ?? createMemoryFiles();
  const storage = await productStorage({ files, ...open });
  const locks = createLocks();
  const { createMembershipSource } =
    await import('../../application/static/membership-storage.js');
  const membership = createMembershipSource({ storage, locks });
  return {
    storage,
    files,
    locks,
    membership,
    persist: async () => true,
    ...options,
  };
};

const installation = async (storage) => {
  const { items } = await storage.query({
    entity: 'installation',
    scope: 'local:installation',
    limit: 1,
  });
  return items[0];
};

module.exports = { productStorage, identityEnvironment, installation };
