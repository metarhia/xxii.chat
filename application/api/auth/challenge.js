({
  access: 'public',

  errors: {
    'guest/unavailable': 'Guest access is unavailable',
    'protocol/unsupported': 'Protocol is not supported',
    'auth/origin': 'Origin is not accepted',
    'auth/session': 'A protected session is required to sign in',
    'auth/busy': 'Authentication is busy',
    'auth/limit': 'Too many authentication attempts',
    'auth/too-many': 'Too many outstanding challenges',
    'auth/invalid': 'Invalid authentication request',
  },

  method: async (args) => domain.auth.challenge(context.client, args),
});
