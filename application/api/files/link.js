({
  access: 'public',
  errors: domain.links.errors,
  method: async (args) => domain.links.link(context.client, args),
});
