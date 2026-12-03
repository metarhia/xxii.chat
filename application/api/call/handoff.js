({
  access: 'public',

  errors: {
    'call/forbidden': 'Forbidden',
    'call/no-device': 'This device is not available',
  },

  method: async (args) => domain.call.handoff(context.client, args),
});
