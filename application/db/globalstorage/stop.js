async () => {
  const { storage, service, retention } = db.globalstorage;
  if (!storage) return;
  domain.chats.end();
  domain.periods.end();
  domain.ice.end();
  try {
    await retention.stop();
  } finally {
    try {
      await service.close({ grace: config.services.grace });
    } finally {
      await storage.close();
    }
  }
};
