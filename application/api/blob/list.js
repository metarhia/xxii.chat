({
  access: 'public',

  errors: domain.blobs.errors,

  method: async (args) => domain.blobs.list(context.client, args),
});
