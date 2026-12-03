({
  access: 'public',

  method: async (args) => domain['hosted-peer'].approve(context.client, args),
});
