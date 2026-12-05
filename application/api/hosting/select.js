({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'hosting/invalid': 'Invalid resource selection',
    'hosting/limit': 'Too many resources selected',
    'hosting/unavailable': 'This resource is unavailable on this node',
  },

  method: async (args) => domain.hosting.select(context.client, args),
});
