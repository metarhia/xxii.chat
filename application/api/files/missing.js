({
  access: 'public',

  method: async (args) => domain.files.missing(context.client, args),
});
