({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.ping(context.client, args),
});
