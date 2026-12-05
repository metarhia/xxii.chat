({
  peers: process.env.XXII_NODE_PEERS ?? '',
  parentCheckpoint: process.env.XXII_PARENT_CHECKPOINT ?? '',
  parentRecovery: process.env.XXII_PARENT_RECOVERY ?? '',
  parentToken: process.env.XXII_PARENT_TOKEN ?? '',
  parentScopes: process.env.XXII_PARENT_SCOPES ?? '',
});
