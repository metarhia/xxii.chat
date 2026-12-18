({
  access: 'public',
  errors: domain.accounts.errors,
  method: async (args) => domain.accounts.challenge(context.client, args),
});
