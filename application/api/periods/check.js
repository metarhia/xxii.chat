({
  access: 'public',
  errors: domain.periods.errors,
  method: async () => domain.periods.check(context.client),
});
