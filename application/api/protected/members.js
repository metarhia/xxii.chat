({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'auth/revoked': 'Device is revoked',
    'protected/quota': 'Quota exceeded',
  },

  method: async () => domain.chain.subscribe(context.client),
});
