({
  access: 'public',
  errors: domain.periods.errors,
  method: async () => domain.periods.clock(context.client),
});
