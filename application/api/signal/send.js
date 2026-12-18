({
  access: 'public',
  errors: domain.presence.errors,
  method: async (args) => domain.presence.signal(context.client, args),
});
