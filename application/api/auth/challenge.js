({
  access: 'public',

  errors: {
    'protocol/unsupported': 'Protocol is not supported',
    'auth/origin': 'Origin is not accepted',
    'auth/busy': 'Authentication is busy',
    'auth/limit': 'Too many authentication attempts',
    'auth/too-many': 'Too many outstanding challenges',
    'auth/invalid': 'Invalid authentication request',
  },

  method: async (args) => domain.auth.challenge(context.client, args),
});
