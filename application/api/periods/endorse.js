({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.endorse(context.client, args),
});
