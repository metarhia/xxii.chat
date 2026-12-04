({
  access: 'public',
  timeout: 120000,

  method: async ({ id, checksum, attachment }) => {
    const stream = context.client.getStream(id);
    return domain.files.save(context.client, stream, { checksum, attachment });
  },
});
