({
  access: 'public',

  errors: {
    'call/forbidden': 'Forbidden',
    'call/not-found': 'Call not found',
    'call/locked': 'Call is locked',
    'call/full': 'Call is full',
    'call/already-joined': 'This account joined on another device',
  },

  method: async (args) => domain.call.join(context.client, args),
});
