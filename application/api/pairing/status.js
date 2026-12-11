({
  access: 'public',

  errors: domain.pairing.errors,

  method: async (args) => domain.pairing.status(context.client, args),
});
