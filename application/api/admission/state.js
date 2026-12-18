({
  access: 'public',

  errors: domain.admission.errors,

  method: async () => domain.admission.state(context.client),
});
