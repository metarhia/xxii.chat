({
  access: 'public',

  errors: domain.blobs.errors,

  method: async (args) => domain.blobs.remove(context.client, args),
});
