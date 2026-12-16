({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.admit(context.client, args),
});
