async () => {
  const { port } = application.server;
  const ports = config.server.api.ports;
  if (!ports.includes(port)) return;
  const { Replica, SyncService, assign, materialize } = npm.globalstorage;
  const root = process.cwd();
  const chatPath = node.path.join(root, 'application/static/chat.js');
  const chat = node.module.createRequire(chatPath)(chatPath);
  const syncPath = node.path.join(root, 'application/static/hosted-sync.js');
  const hostedSync = node.module.createRequire(syncPath)(syncPath);
  const dataPath = process.env.XXII_DATA ?? 'application/data';
  const path = node.path.resolve(root, dataPath, 'globalstorage');
  const cacheSize = Number(process.env.XXII_STORAGE_CACHE ?? 64);
  const setting = (name) => {
    const value = process.env[name];
    return value === undefined ? undefined : Number(value);
  };
  const recent = {
    segments: setting('XXII_STORAGE_RECENT_SEGMENTS'),
    segmentBytes: setting('XXII_STORAGE_SEGMENT_BYTES'),
    ageMs: setting('XXII_STORAGE_RECENT_AGE_MS'),
  };
  const strategy = { 'attachment-bytes': 'immutable' };
  const validate = (record) => {
    const { id, entity, scope, state, deleted } = record;
    if (entity === 'attachment-bytes') {
      return domain.files.validBytes(record, state);
    }
    const data = materialize(state);
    if (entity === 'opaque-blob') return domain.blobs.validRecord(record, data);
    if (entity === 'opaque-operation' || entity === 'opaque-envelope') {
      return domain.protected.validRecord(record, data);
    }
    if (entity === 'conversation-evidence') {
      return domain.conversation.validRecord(record, data);
    }
    if (entity === 'opaque-scope') {
      return (
        config.protected.persist &&
        !deleted &&
        scope === 'local:opaque-scopes' &&
        /^opaque-scope-[a-f0-9]{64}$/.test(id) &&
        data.registered === true &&
        Object.keys(data).length === 1
      );
    }
    if (entity === 'hosting') {
      const parts = /^hosting:hosted:(chat|feed):([a-z0-9-]{1,64})$/.exec(id);
      return (
        !deleted &&
        scope === 'local:hosting' &&
        parts !== null &&
        typeof data.enabled === 'boolean' &&
        Object.keys(data).length === 1
      );
    }
    if (entity === chat.PROFILE_PHOTO) {
      const valid = chat.validate({ entity, target: id, data: state });
      return valid && chat.isProfilePhotoReference(record, data);
    }
    if (data.fileId !== undefined || data.length !== undefined) return false;
    const type = entity === 'chat' || entity === 'feed' ? entity : 'chat';
    const channel = type === entity ? id : data.chat;
    const expected =
      entity === 'post'
        ? domain.hosting.scope('feed', data.feed)
        : domain.hosting.scope(type, channel);
    const attached =
      entity === 'file' || entity === 'vote' || entity === 'reaction';
    const feedComment = entity === 'message' && chat.isFeedComment(data);
    const another =
      attached || feedComment ? domain.hosting.scope('feed', data.chat) : null;
    const canonical = scope === expected || scope === another;
    return canonical && chat.validate({ entity, target: id, data: state });
  };
  const replica = new Replica({
    path,
    cacheSize,
    recent,
    strategy,
    validate,
  });
  replica.on('error', (error) => console.error(error));
  try {
    await replica.open();
    const id = chat.GENERAL;
    const scope = domain.hosting.scope('chat', id);
    const local =
      config.hosting.resources.includes(scope) &&
      !domain['node-peer'].mirrors(scope);
    const general = await replica.read(id);
    if (local && general === null) {
      const stamp = { time: 0, replica: id };
      const delta = assign(
        { name: id, icon: chat.ICONS.chat, created: 0 },
        stamp,
      );
      await replica.mutate([
        { op: 'join', entity: 'chat', id, scope, sync: true, delta },
      ]);
    }
    const service = new SyncService(replica, {
      unit: 'sync',
      relay: true,
      session: async (context, lifetime) => {
        const grant = await domain.hosting.syncSession(context, lifetime);
        return grant ?? domain['node-peer'].syncSession(context, lifetime);
      },
      validate: (record, previous) =>
        domain.hosting.validateWrite(record, previous),
    });
    const report = (error) => console.error(error);
    Object.assign(db.globalstorage, { replica, service, chat, hostedSync });
    db.globalstorage.parent = domain['node-peer'].connect(replica, report);
  } catch (error) {
    await replica.close().catch((cause) => console.error(cause));
    throw error;
  }
};
