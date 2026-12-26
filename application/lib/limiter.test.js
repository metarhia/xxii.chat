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

    await t.test('drops only passed windows from a full table', async () => {
      const states = new Map();
      const full = { size: 2, keep: 200 };
      lib.limiter.touch(states, 'a', options(0, full));
      lib.limiter.touch(states, 'b', options(100, full));
      lib.limiter.touch(states, 'c', options(199, full));
      node.assert.deepStrictEqual([...states.keys()], ['a', 'b', 'c']);
      lib.limiter.touch(states, 'd', options(200, full));
      node.assert.deepStrictEqual([...states.keys()], ['b', 'c', 'd']);
    });

    await t.test('drops passed windows behind a later one', async () => {
      const states = new Map();
      const full = { size: 2, keep: 200 };
      lib.limiter.touch(states, 'a', options(0, full));
      lib.limiter.touch(states, 'b', options(150, full));
      lib.limiter.touch(states, 'a', options(160, full));
      lib.limiter.touch(states, 'c', options(350, full));
      node.assert.deepStrictEqual([...states.keys()], ['a', 'c']);
    });

    await t.test('starts a new window when the clock steps back', async () => {
      const states = new Map();
      const full = { size: 2 };
      lib.limiter.touch(states, 'a', options(1000, { count: 3, ...full }));
      const state = lib.limiter.touch(states, 'a', options(0, full));
      node.assert.strictEqual(state.count, 1);
      node.assert.strictEqual(state.start, 0);
      lib.limiter.touch(states, 'b', options(1000, full));
      lib.limiter.touch(states, 'c', options(50, full));
      node.assert.deepStrictEqual([...states.keys()], ['a', 'c']);
    });
  },
});
