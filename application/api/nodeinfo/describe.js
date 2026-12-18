({
  access: 'public',

  method: async (args) => domain.auth.nodeInfo(context.client, args),
});
