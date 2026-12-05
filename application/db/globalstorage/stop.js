async () => {
  const { storage, service, parent } = db.globalstorage;
  if (!storage) return;
  try {
    await parent?.close();
    service.close();
  } finally {
    await storage.close();
  }
};
