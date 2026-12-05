({
  access: 'public',

  errors: domain.call.errors,

  method: async (args) => domain.call.handoff(context.client, args),
});
