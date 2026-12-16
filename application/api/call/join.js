({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.join(context.client, args),
});
