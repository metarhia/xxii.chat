const listOf = (text) =>
  (text ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

({
  access: process.env.XXII_NODE_ACCESS === 'public' ? 'public' : 'private',
  administrators: listOf(process.env.XXII_NODE_ADMINS),
  keep: 30 * 24 * 60 * 60 * 1000,
  note: 500,
  reason: 500,
  waiting: 1024,
  share: 0.25,
  perSource: 20,
  window: 60 * 60 * 1000,
  sources: 4096,
  guests: 16,
  page: 64,
});
