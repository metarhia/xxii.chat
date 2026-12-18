({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.find(context.client, args),
});
