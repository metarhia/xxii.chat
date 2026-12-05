({
  access: 'public',

  errors: domain.protected.errors,

  method: async (args) => domain.protected.subscribe(context.client, args),
});
