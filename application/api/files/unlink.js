({
  access: 'public',
  errors: domain.links.errors,
  method: async (args) => domain.links.unlink(context.client, args),
});
