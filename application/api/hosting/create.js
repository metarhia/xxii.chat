({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'hosting/invalid': 'Invalid hosted resource',
    'hosting/busy': 'A hosting decision is being saved',
    'hosting/approval-required': 'Node operator approval is required',
    'hosting/unavailable': 'This resource is unavailable on this node',
  },

  method: async (args) => domain.hosting.create(context.client, args),
});
