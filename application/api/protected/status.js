({
  access: 'public',

  method: async () => ({ persist: config.protected.persist === true }),
});
