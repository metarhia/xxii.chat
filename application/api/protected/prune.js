({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'protected/scope': 'Unsupported scope',
    'protected/forbidden': 'Scope belongs to another user',
    'protected/uncovered': 'No checkpoint covers every accepted record',
    'protected/invalid': 'Invalid request',
    'protected/rate': 'Too many requests',
  },

  method: async (args) => domain.protected.prune(context.client, args),
});
