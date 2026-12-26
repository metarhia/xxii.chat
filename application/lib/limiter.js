const prune = (states, now, keep) => {
  for (const [key, state] of states) {
    if (now - state.start >= keep) states.delete(key);
  }
};

({
  touch(states, key, options) {
    const { now, window, rate, count = 1, code } = options;
    const { size = 0, keep = window } = options;
    if (size > 0 && states.size >= size) prune(states, now, keep);
    let state = states.get(key);
    if (state === undefined || now - state.start >= window) {
      state = { start: now, count: 0 };
      states.set(key, state);
    }
    state.count += count;
    if (state.count > rate) throw lib.shared.fail(code);
    return state;
  },
});
