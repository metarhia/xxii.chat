({
  access: 'public',
  errors: domain.links.errors,
  method: async (args) => domain.links.links(context.client, args),
});
