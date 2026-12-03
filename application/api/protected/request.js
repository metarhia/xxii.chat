({
  access: 'public',

  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'conversation/invalid': 'Conversation record is not valid',
    'conversation/forbidden': 'Record is not from this device',
    'conversation/unknown': 'Conversation is unknown',
    'conversation/exists': 'Conversation already exists',
    'conversation/quota': 'Too many conversations',
    'protected/invalid': 'Invalid request',
    'protected/rate': 'Too many requests',
  },

  method: async (args) => domain.conversation.request(context.client, args),
});
