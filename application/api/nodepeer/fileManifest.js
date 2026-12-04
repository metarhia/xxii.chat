({
  access: 'public',

  errors: {
    'nodepeer/unavailable': 'Hosted attachment is unavailable',
  },

  method: async (args) => domain.files.peerManifest(context.client, args),
});
