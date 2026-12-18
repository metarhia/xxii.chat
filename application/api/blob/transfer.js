({
  access: 'public',
  errors: domain.blobs.errors,
  method: async (args) =>
    domain.blobs.transfer(context.client, args, context.signal),
});
