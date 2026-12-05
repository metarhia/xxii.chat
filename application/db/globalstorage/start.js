async () => {
  if (!config.server.api.ports.includes(application.server.port)) return;
  const { open, Permissions, registerStorage } = npm.globalstorage;
  const root = process.cwd();
  const { productSchema, productId, productRecord } =
    lib.shared.load('storage-schema.js');
  const { storageProducts } = lib.shared.load('storage-products.js');
  const chat = lib.shared.load('chat.js');
  const hostedSync = lib.shared.load('hosted-sync.js');
  const binaryIO = lib.shared.load('binary-io.js');
  const path = node.path.resolve(
    root,
    process.env.XXII_DATA ?? 'application/data',
    'globalstorage',
  );
  const limits = {};
  if (process.env.XXII_STORAGE_RECENT_SEGMENTS) {
    const segments = Number(process.env.XXII_STORAGE_RECENT_SEGMENTS);
    limits.journalEntries = segments * 64;
    limits.journalBytes =
      segments * Number(process.env.XXII_STORAGE_SEGMENT_BYTES ?? 65536);
  }
  if (process.env.XXII_STORAGE_RECENT_AGE_MS) {
    limits.journalAgeMs = Number(process.env.XXII_STORAGE_RECENT_AGE_MS);
  }
  const storage = await open({
    path,
    schema: productSchema,
    audit: domain['node-peer'].usesCheckpoints(),
    cacheEntries: Number(process.env.XXII_STORAGE_CACHE ?? 64),
    ...limits,
  });
  const database = db.globalstorage;
  const permissions = new Permissions();
  const products = storageProducts(storage);
  let service;
  try {
    Object.assign(database, {
      storage,
      permissions,
      products,
      productId,
      productRecord,
      chat,
      hostedSync,
      binaryIO,
    });
    const host = {
      register(unit, routes) {
        database.routes = routes;
      },
    };
    const publishBinary = (reference, context, read) =>
      domain.files.publishBinary(reference, context, read);
    const resolveCheckpointKey = (commitment, context) =>
      domain['node-peer'].checkpointIssuer(context.client, commitment);
    service = registerStorage(host, storage, {
      permissions,
      publishBinary,
      resolveCheckpointKey,
    });
    database.service = service;
    storage.on('error', (error) => console.error(error));
    storage.on('change', ({ entity }) => {
      if (entity === 'chat' || entity === 'feed' || entity === 'hosting') {
        domain.hosting.refreshPermissions();
      }
    });
    const id = chat.GENERAL;
    const scope = domain.hosting.scope('chat', id);
    const local =
      config.hosting.resources.includes(scope) &&
      !domain['node-peer'].mirrors(scope);
    if (local) {
      const record = await products.read(id, { entity: 'chat', scope });
      if (!record) {
        await products.set('chat', scope, id, {
          name: id,
          icon: chat.ICONS.chat,
          created: 0,
        });
      }
    }
    database.parent = domain['node-peer'].connect(storage, (error) =>
      console.error(error),
    );
  } catch (error) {
    service?.close();
    await storage.close();
    throw error;
  }
};
