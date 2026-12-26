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
  const signer = { keyId: config.periods.keyId };
  // The keys of the present admin devices, asked when they are needed
  const admin = () => domain.periods.adminKeys();
  const storage = await open({
    path,
    schema: productSchema,
    periods: { signer, admin },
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
    await storage.keys.loadOrCreate(signer.keyId, 'sign');
    Object.assign(database, {
      path,
      storage,
      retention,
      permissions,
      products,
      productId,
      productRecord,
    });
    service = registerStorage(application, storage, {
      permissions,
      binaryOnly: true,
      methods: {
        manifest: 'public',
        prepare: 'public',
        readRanges: 'public',
        writeRanges: 'public',
        finish: 'public',
      },
    });
    database.service = service;
    storage.on('error', (error) => console.error(error));
    storage.on('clock', (state) => {
      const { clock, trusted } = state;
      const times = `${new Date(trusted)} to ${new Date(clock)}`;
      console.warn(`Clock moved from ${times}: periods wait for confirm`);
      domain.periods.held(state);
    });
    storage.on('periods', (records) => domain.periods.announce(records));
    storage.on('rollback', (record) => domain.periods.rollback(record));
    storage.on('superseded', ({ opening }) => {
      console.error(`Another opening ${opening} of ${path} closes periods`);
    });
    retention.start();
    domain.chats.begin();
    await domain.accounts.begin();
    await domain.ice.begin();
    await domain.periods.loadAdmins();
    domain.periods.begin();
  } catch (error) {
    await retention.stop();
    await service?.close();
    await storage.close();
    throw error;
  }
};
