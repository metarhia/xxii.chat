({
  access: 'public',
  errors: domain.chats.errors,
  method: async () => domain.chats.subscribe(context.client),
});
