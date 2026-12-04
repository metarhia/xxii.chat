({
  access: 'public',

  method: async (args) => db.globalstorage.service.api.binaryPut(args, context),
});
