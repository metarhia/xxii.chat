({
  access: 'public',

  errors: {
    'nodepeer/denied': 'Node admission denied',
    'nodepeer/busy': 'Node hosting selection changed',
  },

  method: async (args) => domain['node-peer'].admit(context.client, args),
});
