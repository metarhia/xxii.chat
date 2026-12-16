({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.request(context.client, args),
});
