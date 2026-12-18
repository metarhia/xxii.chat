({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.confirm(context.client, args),
});
