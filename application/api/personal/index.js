({
  access: 'public',
  errors: domain.personal.errors,
  method: async (args) => domain.personal.index(context.client, args),
});
