({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.restart(context.client, args),
});
