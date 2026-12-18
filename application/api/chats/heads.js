({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.heads(context.client, args),
});
