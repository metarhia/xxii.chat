({
  access: 'public',

  method: async () => {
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
    const endpoint = parse(config.nodeinfo.origin);
    if (!endpoint) return new DomainError('nodeinfo/unavailable');
    const parent = parse(db.globalstorage.parent?.endpoint ?? '');
    return { endpoint, parent: parent === endpoint ? null : parent };
  },
});
