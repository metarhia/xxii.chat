({
  fail(code, cause) {
    if (typeof cause === 'string' && cause !== '') {
      return new DomainError(code, { cause });
    }
    return new DomainError(code);
  },

  recover(error, code) {
    if (error instanceof DomainError) return error;
    if (error?.name !== 'AbortError') console.error(error);
    return lib.shared.fail(code);
  },

  load(file) {
    const path = node.path.join(process.cwd(), 'application/static', file);
    return node.module.createRequire(path)(path);
  },
});
