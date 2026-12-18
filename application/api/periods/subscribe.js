({
  access: 'public',
  errors: domain.periods.errors,
  method: async () => domain.periods.subscribe(context.client),
});
