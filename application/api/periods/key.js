({
  access: 'public',
  errors: domain.periods.errors,
  method: async () => domain.periods.key(context.client),
});
