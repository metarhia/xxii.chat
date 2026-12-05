({
  access: 'public',

  errors: domain.pairing.errors,

  method: async (args) => domain.pairing.confirm(context.client, args),
});
