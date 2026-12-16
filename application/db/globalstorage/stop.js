async () => {
  const { storage, service, parent, retention } = db.globalstorage;
  if (!storage) return;
  try {
    await retention.stop();
    await parent?.close();
  } finally {
    try {
      await service.close({ grace: config.services.grace });
    } finally {
      await storage.close();
    }
  }
};
