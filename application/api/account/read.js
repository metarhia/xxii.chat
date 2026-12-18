({
  access: 'public',
  errors: domain.accounts.errors,
  method: async (args) => domain.accounts.read(context.client, args),
});
