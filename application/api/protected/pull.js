({
  access: 'public',

  errors: domain.protected.errors,

  method: async (args) => domain.protected.pull(context.client, args),
});
