({
  access: 'public',

  errors: domain.pairing.errors,

  method: async (args) => domain.pairing.join(context.client, args),
});
