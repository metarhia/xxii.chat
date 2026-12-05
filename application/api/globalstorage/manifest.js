({
  access: 'public',
  method: (args) => db.globalstorage.routes.manifest(args, context),
});
