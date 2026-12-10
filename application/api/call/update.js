({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.update(context.client, args),
});
