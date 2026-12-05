({
  access: 'public',
  method: (args) => db.globalstorage.routes.release(args, context),
});
