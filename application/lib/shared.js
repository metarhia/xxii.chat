const { ipNetwork } = metarhia.metautil;

const loaded = new Map();

({
  fail(code, cause) {
    if (typeof cause === 'string' && cause !== '') {
      return new DomainError(code, { cause });
    }
    return new DomainError(code);
  },

  isFailure(value) {
    return value instanceof DomainError;
  },

  recover(error, code) {
    if (error instanceof DomainError) return error;
    if (error?.name !== 'AbortError') console.error(error);
    return lib.shared.fail(code);
  },

  load(file) {
    const path = node.path.join(process.cwd(), 'application/static', file);
    const known = loaded.get(path);
    if (known !== undefined) return known;
    const found = node.module.createRequire(path)(path);
    loaded.set(path, found);
    return found;
  },

  emit(client, name, data) {
    try {
      client.emit(name, data);
    } catch {
      return false;
    }
    return true;
  },

  // The address that limits count: an IPv4 address or an IPv6 /64
  sourceOf(client) {
    return ipNetwork(`${client?.source ?? ''}`);
  },
});
