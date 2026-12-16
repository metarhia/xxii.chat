({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.drop(context.client, args),
});
