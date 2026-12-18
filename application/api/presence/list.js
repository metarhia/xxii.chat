({
  access: 'public',
  errors: domain.presence.errors,
  method: async (args) => domain.presence.list(context.client, args),
});
