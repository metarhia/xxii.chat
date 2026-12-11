({
  fail(code, cause) {
    if (typeof cause === 'string' && cause !== '') {
      return new DomainError(code, { cause });
    }
    return new DomainError(code);
  },

  load(file) {
    const path = node.path.join(process.cwd(), 'application/static', file);
    return node.module.createRequire(path)(path);
  },
});
