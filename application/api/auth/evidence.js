({
  access: 'public',

  errors: domain.guests.errors,

  method: async (args) => domain.guests.evidence(context.client, args),
});
