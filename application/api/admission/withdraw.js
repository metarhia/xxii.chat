({
  access: 'public',

  errors: domain.admission.errors,

  method: async (args) =>
    domain.admission.decide(context.client, args, 'withdraw'),
});
