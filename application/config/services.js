({
  grace: 2500,
  units: {
    globalstorage: {
      methods: {
        readRanges: {
          timeout: 180000,
          client: 8,
          queue: { concurrency: 32, size: 64, timeout: 30000 },
        },
        writeRanges: {
          timeout: 180000,
          client: 8,
          queue: { concurrency: 32, size: 64, timeout: 30000 },
        },
      },
    },
  },
});
