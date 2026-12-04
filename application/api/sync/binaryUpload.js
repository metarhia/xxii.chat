({
  access: 'public',

  method: async (args) =>
    db.globalstorage.service.api.binaryUpload(args, context),
});
