({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.policy(context.client, args),
});
