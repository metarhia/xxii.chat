({
  access: 'public',

  errors: domain.protected.errors,

  method: async (args) => domain.protected.push(context.client, args),
});
