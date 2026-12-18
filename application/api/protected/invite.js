({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.invite(context.client, args),
});
