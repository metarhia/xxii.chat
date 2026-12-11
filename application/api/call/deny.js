({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.deny(context.client, args),
});
