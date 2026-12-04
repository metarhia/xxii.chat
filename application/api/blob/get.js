({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'protected/storage-disabled': 'Private ciphertext storage is disabled',
    'protected/scope': 'Unsupported scope',
    'protected/forbidden': 'Scope belongs to another user',
    'protected/invalid': 'Invalid request',
    'protected/missing': 'Blob is not stored',
    'protected/rate': 'Too many requests',
  },

  method: async (args) => domain.blobs.get(context.client, args),
});
