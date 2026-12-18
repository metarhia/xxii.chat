({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.state(context.client, args),
});
