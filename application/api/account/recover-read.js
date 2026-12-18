({
  access: 'public',
  errors: domain.accounts.errors,
  method: async (args) => domain.accounts.recoverRead(context.client, args),
});
