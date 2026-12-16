({
  access: 'public',

  errors: domain.blobs.errors,

  method: async (args) => domain.blobs.have(context.client, args),
});
