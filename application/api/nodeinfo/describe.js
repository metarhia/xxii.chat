({
  access: 'public',

  method: async (args = {}) => {
    const principal = domain.auth.principal(context.client);
    if (!principal) return new DomainError('auth/required');
    const parse = (text) => {
      try {
        const url = new node.url.URL(text);
        const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
        const secure =
          url.protocol === 'https:' || (local && url.protocol === 'http:');
        if (
          !secure ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          url.pathname !== '/'
        ) {
          return null;
        }
        return url.origin;
      } catch {
        return null;
      }
    };
    const endpoint = parse(config.nodeinfo.origin || args.endpoint);
    if (!endpoint) return new DomainError('nodeinfo/unavailable');
    const parent = parse(db.globalstorage.parent?.endpoint ?? '');
    const description = {
      endpoint,
      parent: parent === endpoint ? null : parent,
    };
    if (args.nonce === undefined) return description;
    const { nonce } = args;
    if (
      typeof nonce !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(nonce) ||
      endpoint !== args.endpoint
    ) {
      return new DomainError('nodeinfo/invalid');
    }
    const audience = await domain.auth.library().auth.originAudience(endpoint);
    if (principal.audience !== audience) return new DomainError('auth/origin');
    const { storage } = db.globalstorage;
    const { publicKey, privateKey } = await storage.keys.loadOrCreate(
      'xxii-node-identity',
      'sign',
    );
    const sessionId = principal.sessionId;
    const proof = {
      ...description,
      replica: storage.replica,
      nonce,
      sessionId,
    };
    const { exportKey, sign } = npm.globalstorage;
    const pem = await exportKey(publicKey, 'pem');
    const signature = await sign(privateKey, 'xxii:node:descriptor:1', proof);
    if (domain.auth.principal(context.client)?.sessionId !== sessionId) {
      return new DomainError('auth/required');
    }
    return { ...proof, publicKey: pem, signature };
  },
});
