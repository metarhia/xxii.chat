({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.path(context.client, args),
});
