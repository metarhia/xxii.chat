({
  access: 'public',

  method: async ({ host }) => domain.ice.serversFor(context.client, host),
});
