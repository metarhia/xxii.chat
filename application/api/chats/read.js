({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.read(context.client, args),
});
