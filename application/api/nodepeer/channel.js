({
  access: 'public',

  errors: {
    'nodepeer/denied': 'Node admission denied',
    'nodepeer/unavailable': 'Hosted resource is unavailable',
    'nodepeer/busy': 'Node hosting selection changed',
  },

  method: async (args) => domain['node-peer'].channel(context.client, args),
});
