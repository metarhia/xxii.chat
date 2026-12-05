({
  access: 'public',
  method: (args) => db.globalstorage.routes.anchor(args, context),
});
