({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.have(context.client, args),
});
