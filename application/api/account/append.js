({
  access: 'public',
  errors: domain.accounts.errors,
  method: async (args) => domain.accounts.append(context.client, args),
});
