({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.open(context.client, args),
});
