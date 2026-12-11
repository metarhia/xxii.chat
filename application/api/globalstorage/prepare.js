({
  access: 'public',
  method: (args) => db.globalstorage.routes.prepare(args, context),
});
