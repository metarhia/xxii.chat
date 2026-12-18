({
  batch: 64,
  page: 128,
  pageBytes: 1048576,
  heads: 64,
  targets: 64,
  authors: 1024,
  rate: 2048,
  window: 60 * 1000,
  grace: 5 * 60 * 1000,
  sweep: 5 * 60 * 1000,
  staged: 24 * 60 * 60 * 1000,
  reserve: 1024 * 1024 * 1024,
});
