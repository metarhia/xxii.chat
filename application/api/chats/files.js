({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.files(context.client, args),
});
