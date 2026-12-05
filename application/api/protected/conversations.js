({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.list(context.client, args),
});
