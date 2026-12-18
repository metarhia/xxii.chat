({
  access: 'public',
  errors: domain.periods.errors,
  method: async () => domain.periods.state(context.client),
});
