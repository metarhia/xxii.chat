({
  access: 'public',

  method: async () => domain.auth.session(context.client),
});
