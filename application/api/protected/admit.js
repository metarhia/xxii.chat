({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.admit(context.client, args),
});
