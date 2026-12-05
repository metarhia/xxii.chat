({
  lib: null,

  library() {
    if (domain.pair.lib !== null) return domain.pair.lib;
    const path = node.path.join(process.cwd(), 'application/static/pair.js');
    domain.pair.lib = node.module.createRequire(path)(path);
    return domain.pair.lib;
  },

  isPair(value) {
    return domain.pair.library().isPair(value);
  },

  includes(pair, id) {
    return domain.pair.library().includes(pair, id);
  },

  otherOf(pair, id) {
    return domain.pair.library().otherOf(pair, id);
  },
});
