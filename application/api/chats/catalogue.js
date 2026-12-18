({
  access: 'public',
  errors: domain.catalogue.errors,
  method: async (args) => domain.catalogue.catalogue(context.client, args),
});
