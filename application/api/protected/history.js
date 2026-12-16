({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'auth/revoked': 'Device is revoked',
    'chain/size': 'Request is too large',
    'chain/unknown': 'Events do not extend the known history',
    'chain/forbidden': 'No conversation with that user',
    'chain/invalid': 'Events are not valid',
    'chain/quota': 'Membership history is full',
    'protected/invalid': 'Invalid request',
    'protected/rate': 'Too many requests',
  },

  method: async (args) => domain.chain.history(context.client, args),
});
