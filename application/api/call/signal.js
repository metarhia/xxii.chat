({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.signal(context.client, args),
});
