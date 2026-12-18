({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.restarts(context.client, args),
});
