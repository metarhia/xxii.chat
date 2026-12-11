({
  access: 'public',
  errors: domain.blobs.errors,
  method: async (args) => {
    try {
      return await db.globalstorage.routes.finish(args, context);
    } catch (error) {
      if (error instanceof DomainError) return error;
      throw error;
    }
  },
});
