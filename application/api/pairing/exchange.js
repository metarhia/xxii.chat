({
  access: 'public',

  errors: domain.pairing.errors,

  method: async (args) => domain.pairing.exchange(context.client, args),
});
