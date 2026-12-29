({
  access: 'public',

  errors: domain.auth.errors,

  method: async (args) => domain.auth.challenge(context.client, args),
});
