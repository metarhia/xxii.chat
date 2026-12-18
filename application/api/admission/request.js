({
  access: 'public',

  errors: domain.admission.errors,

  method: async (args) => domain.admission.request(context.client, args),
});
