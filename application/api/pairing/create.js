({
  access: 'public',

  errors: domain.pairing.errors,

  method: async (args) => domain.pairing.create(context.client, args),
});
