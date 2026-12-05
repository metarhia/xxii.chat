({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.accept(context.client, args),
});
