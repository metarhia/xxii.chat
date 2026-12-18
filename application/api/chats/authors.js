({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.authors(context.client, args),
});
