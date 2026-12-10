({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.link(context.client, args),
});
