({
  access: 'public',

  errors: domain.admission.errors,

  method: async (args) => domain.admission.list(context.client, args),
});
