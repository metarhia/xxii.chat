async () => {
  if (!application.worker.owner) return;
  application.setProtection({
    identity: async () => {
      const { storage } = db.globalstorage;
      const keys = await storage.keys.loadOrCreate(
        'xxii-node-identity',
        'sign',
      );
      return { publicKey: keys.publicKey, privateKey: keys.privateKey };
    },
  });
  const { open, Permissions, registerStorage } = npm.globalstorage;
  const root = process.cwd();
  const { productSchema, productId, productRecord } =
    lib.shared.load('storage-schema.js');
  const { storageProducts } = lib.shared.load('storage-products.js');
  const { createRetention } = lib.shared.load('storage-retention.js');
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
  }).catch((error) => {
    const unsupported =
      error.code === 'ECORRUPT' &&
      error.message === 'Unsupported storage metadata';
    if (unsupported) {
      const text = 'uses an unsupported format; remove it to start fresh';
      console.error(`Storage at ${path} ${text}`, error);
    }
    throw error;
  });
  const database = db.globalstorage;
  const permissions = new Permissions();
  const products = storageProducts(storage);
  const retention = createRetention({
    storage,
    report: (error) => console.error(error),
  });
  let service;
  try {
    Object.assign(database, {
      storage,
      retention,
      permissions,
      products,
      productId,
      productRecord,
      chat,
      hostedSync,
      binaryIO,
    });
    const publishBinary = (reference, context, read) =>
      domain.files.publishBinary(reference, context, read);
    const resolveCheckpointKey = (commitment, context) =>
      domain['node-peer'].checkpointIssuer(context.client, commitment);
    const methods = {
      release: 'public',
      manifest: 'public',
      prepare: 'public',
      readRanges: 'public',
      writeRanges: 'public',
      finish: 'public',
      boundary: 'public',
      confirmed: 'public',
      exportPage: 'public',
      importPage: 'public',
      anchor: 'public',
      editing: 'public',
    };
    service = registerStorage(application, storage, {
      permissions,
      methods,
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
    retention.start();
  } catch (error) {
    await retention.stop();
    await service?.close();
    await storage.close();
    throw error;
  }
};
