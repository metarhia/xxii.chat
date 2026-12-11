({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.end(context.client, args),
});
