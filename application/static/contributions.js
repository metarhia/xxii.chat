const same = (author) => author;

const settle = (items) => {
  const best = new Map();
  for (const { slot, user, canonical, active } of items) {
    const key = `${slot}\0${user}`;
    const known = best.get(key);
    if (known !== undefined && known.canonical && !canonical) continue;
    best.set(key, { slot, user, canonical, active });
  }
  const slots = new Map();
  for (const { slot, user, active } of best.values()) {
    if (!active) continue;
    const users = slots.get(slot) ?? new Set();
    users.add(user);
    slots.set(slot, users);
  }
  return slots;
};

export { same, settle };
