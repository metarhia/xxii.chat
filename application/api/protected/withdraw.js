({
  access: 'public',

  errors: domain.conversation.errors,

  method: async (args) => domain.conversation.withdraw(context.client, args),
});
