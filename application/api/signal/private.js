({
  access: 'public',

  method: async (args) =>
    domain.presence.private(context.client, args?.message),
});
