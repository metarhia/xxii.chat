({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.confirmations(context.client, args),
});
