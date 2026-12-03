({
  access: 'public',

  method: async ({ id, checksum, attachment }) =>
    domain.files.send(context.client, checksum, id, attachment),
});
