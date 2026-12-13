({
  touch(states, key, options) {
    const { now, window, rate, count = 1, code, extend } = options;
    let state = states.get(key);
    if (state === undefined || now - state.start >= window) {
      state = { start: now, count: 0, ...extend?.(state) };
      states.set(key, state);
    }
    state.count += count;
    if (state.count > rate) throw lib.shared.fail(code);
    return state;
  },
});
