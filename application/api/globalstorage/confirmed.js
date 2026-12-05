({
  access: 'public',
  method: (args) => db.globalstorage.routes.confirmed(args, context),
});
