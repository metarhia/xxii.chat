({
  name: 'Fixed-window limiter',
  options: {},

  async run(t) {
    const options = (now, extra = {}) => ({
      now,
      window: 100,
      rate: 3,
      code: 'test/limit',
      ...extra,
    });

    await t.test('counts hits inside one window', async () => {
      const states = new Map();
      lib.limiter.touch(states, 'a', options(0));
      const state = lib.limiter.touch(states, 'a', options(99, { count: 2 }));
      node.assert.strictEqual(state.count, 3);
      node.assert.strictEqual(state.start, 0);
    });

    await t.test('throws over the rate with the given code', async () => {
      const states = new Map();
      lib.limiter.touch(states, 'a', options(0, { count: 3 }));
      node.assert.throws(
        () => lib.limiter.touch(states, 'a', options(1)),
        (error) => error instanceof DomainError && error.code === 'test/limit',
      );
    });

    await t.test('starts a new window after the window passes', async () => {
      const states = new Map();
      lib.limiter.touch(states, 'a', options(0, { count: 3 }));
      const state = lib.limiter.touch(states, 'a', options(100));
      node.assert.strictEqual(state.count, 1);
      node.assert.strictEqual(state.start, 100);
    });

    await t.test('keeps keys independent', async () => {
      const states = new Map();
      lib.limiter.touch(states, 'a', options(0, { count: 3 }));
      const state = lib.limiter.touch(states, 'b', options(0, { count: 3 }));
      node.assert.strictEqual(state.count, 3);
    });

    await t.test('extends the state and carries it over', async () => {
      const states = new Map();
      const extend = (previous) => ({ tags: previous?.tags ?? new Set() });
      const first = lib.limiter.touch(states, 'a', options(0, { extend }));
      first.tags.add('x');
      const second = lib.limiter.touch(states, 'a', options(200, { extend }));
      node.assert.strictEqual(second.count, 1);
      node.assert.ok(second.tags.has('x'));
    });
  },
});
