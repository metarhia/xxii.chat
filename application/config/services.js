({
  grace: 2500,
  units: {
    globalstorage: {
      methods: {
        readRanges: {
          timeout: 180000,
          client: 16,
          queue: { concurrency: 256, size: 256, timeout: 15000 },
        },
        writeRanges: {
          timeout: 180000,
          client: 16,
          queue: { concurrency: 256, size: 256, timeout: 15000 },
        },
      },
    },
  },
});
