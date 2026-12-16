({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.leave(context.client, args),
});
