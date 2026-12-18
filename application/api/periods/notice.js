({
  access: 'public',
  errors: domain.periods.errors,
  method: async (args) => domain.periods.notice(context.client, args),
});
