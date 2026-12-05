({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'hosting/invalid': 'Invalid catalogue request',
    'hosting/busy': 'The catalogue changed or another request is running',
  },

  method: async (args) => domain.hosting.catalogue(context.client, args),
});
