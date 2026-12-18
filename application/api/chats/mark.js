({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.mark(context.client, args),
});
