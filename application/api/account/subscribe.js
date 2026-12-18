({
  access: 'public',
  errors: domain.accounts.errors,
  method: async (args) => domain.accounts.subscribe(context.client, args),
});
