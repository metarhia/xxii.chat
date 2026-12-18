({
  access: 'public',
  errors: domain.personal.errors,
  method: async (args) => domain.personal.read(context.client, args),
});
