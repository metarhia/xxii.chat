({
  access: 'public',

  errors: domain.pairing.errors,

  method: async (args) => domain.pairing.cancel(context.client, args),
});
