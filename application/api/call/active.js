({
  access: 'public',

  method: async (args) => domain.call.active(context.client, args),
});
