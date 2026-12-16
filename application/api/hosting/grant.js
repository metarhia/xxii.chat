({
  access: 'public',
  errors: { 'auth/required': 'Authentication is required' },
  method: () => domain.hosting.grant(context.client),
});
