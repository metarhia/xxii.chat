({
  access: 'public',
  method: (args) => db.globalstorage.routes.readRange(args, context),
});
