({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.append(context.client, args),
});
