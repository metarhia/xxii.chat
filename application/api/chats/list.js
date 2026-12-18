({
  access: 'public',
  errors: domain.catalogue.errors,
  method: async (args) => domain.catalogue.list(context.client, args),
});
