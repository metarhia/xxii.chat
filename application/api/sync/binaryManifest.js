({
  access: 'public',

  method: async (args) =>
    db.globalstorage.service.api.binaryManifest(args, context),
});
