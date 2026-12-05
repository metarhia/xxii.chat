({
  access: 'public',
  method: (args) => db.globalstorage.routes.writeRange(args, context),
});
