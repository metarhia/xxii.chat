({
  access: 'public',

  errors: {
    'guest/unavailable': 'Guest access is unavailable',
    'auth/size': 'Response is too large',
    'auth/busy': 'Authentication is busy',
    'auth/limit': 'Too many authentication attempts',
    'auth/session': 'A protected session is required to sign in',
    'auth/challenge': 'Unknown or used challenge',
    'auth/expired': 'Challenge expired',
    'auth/audience': 'Wrong audience',
    'auth/binding': 'Response is bound to another session',
    'auth/role': 'Wrong role',
    'auth/version': 'Unsupported version',
    'auth/user': 'User does not match',
    'auth/device': 'Device does not match',
    'auth/descriptor': 'Device descriptor does not match the account',
    'auth/signature': 'Invalid signature',
    'auth/revoked': 'Device is revoked',
    'auth/unknown-user': 'Account is unknown',
    'auth/response-shape': 'Invalid response',
    'auth/invalid': 'Invalid authentication response',
  },

  method: async (args) => domain.auth.authenticate(context.client, args),
});
