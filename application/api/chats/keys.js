({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.keys(context.client, args),
});
