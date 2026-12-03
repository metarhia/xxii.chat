({
  access: 'public',
  timeout: 120000,

  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'protected/storage-disabled': 'Private ciphertext storage is disabled',
    'protected/scope': 'Unsupported scope',
    'protected/forbidden': 'Scope belongs to another user',
    'protected/size': 'Request is too large',
    'protected/invalid': 'Invalid request',
    'protected/record': 'Blob does not match its id',
    'protected/quota': 'Quota exceeded',
    'protected/rate': 'Too many requests',
  },

  method: async ({ scope, id, stream }) => {
    const source = context.client.getStream(stream);
    return domain.blobs.put(context.client, { scope, id }, source);
  },
});
