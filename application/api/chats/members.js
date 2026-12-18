({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.members(context.client, args),
});
