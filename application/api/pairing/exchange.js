({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'pairing/invalid': 'Invalid pairing request',
    'pairing/ttl': 'Invalid lifetime',
    'pairing/limit': 'Too many pairing requests',
    'pairing/exists': 'Pairing already exists',
    'pairing/busy': 'Pairing is busy',
    'pairing/unavailable': 'Pairing is not available',
    'pairing/size': 'Message is too large',
    'pairing/sequence': 'Message is out of sequence',
    'pairing/no-peer': 'Other device has not joined',
    'pairing/forbidden': 'Only the inviting device may do this',
  },

  method: async (args) => domain.pairing.exchange(context.client, args),
});
