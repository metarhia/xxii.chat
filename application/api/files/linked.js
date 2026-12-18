({
  access: 'public',
  errors: domain.links.errors,
  method: async (args) =>
    domain.links.linked(context.client, args, context.signal),
});
