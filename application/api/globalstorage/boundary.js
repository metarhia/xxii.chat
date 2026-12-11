({
  access: 'public',
  method: (args) => db.globalstorage.routes.boundary(args, context),
});
