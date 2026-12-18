({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.prove(context.client, args),
});
