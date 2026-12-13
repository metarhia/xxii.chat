async () => {
  const { storage, service, parent } = db.globalstorage;
  if (!storage) return;
  try {
    await parent?.close();
  } finally {
    try {
      await service.close({ grace: config.services.grace });
    } finally {
      await storage.close();
    }
  }
};
