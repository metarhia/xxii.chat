({
  access: 'public',
  errors: domain.blobs.errors,
  method: async (args) => domain.blobs.copy(context.client, args),
});
