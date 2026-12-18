({
  access: 'public',
  errors: domain.chats.errors,
  method: async (args) => domain.chats.roster(context.client, args),
});
