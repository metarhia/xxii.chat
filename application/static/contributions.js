const settle = (items) => {
  const latest = new Map();
  for (const item of items) latest.set(`${item.slot}\0${item.user}`, item);
  const slots = new Map();
  for (const { slot, user, active } of latest.values()) {
    if (!active) continue;
    const users = slots.get(slot) ?? new Set();
    users.add(user);
    slots.set(slot, users);
  }
  return slots;
};

export { settle };
