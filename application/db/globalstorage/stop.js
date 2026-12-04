async () => {
  const { replica, service, parent } = db.globalstorage;
  if (!replica) return;
  try {
    parent?.close();
    service.close();
  } finally {
    await replica.close();
  }
};
