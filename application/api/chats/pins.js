({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.pins(context.client, args),
});
