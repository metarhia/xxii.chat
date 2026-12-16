({
  access: 'public',

  errors: {
    'auth/denied': 'Node operator authorization is required',
    'hosting/invalid': 'Invalid hosting decision',
    'hosting/busy': 'Another hosting decision is being saved',
  },

  method: async (args) => domain.hosting.configure(context.client, args),
});
