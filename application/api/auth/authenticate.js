({
  access: 'public',

  errors: domain.auth.errors,

  method: async (args) => domain.auth.authenticate(context.client, args),
});
