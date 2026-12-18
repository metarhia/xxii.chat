({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.introduce(context.client, args),
});
