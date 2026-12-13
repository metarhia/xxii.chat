const RENEW_MS = 240000;
const SHORT_ID = 8;

const clock = (timestamp) => {
  const date = new Date(timestamp);
  const pad = (value) => `${value}`.padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const reservationLines = (others, nameOf) =>
  others.map(({ replica, reserve, expires }) => {
    const name = nameOf(replica);
    if (!reserve) return `Being edited on ${name}`;
    return `Reserved by ${name} until ${clock(expires)}`;
  });

const deviceNames = (devices, labels = {}) => {
  const known = new Map(devices.map(({ deviceId, name }) => [deviceId, name]));
  return (deviceId) => {
    const label = labels[deviceId];
    if (typeof label === 'string' && label !== '') return label;
    const name = known.get(deviceId);
    if (typeof name === 'string' && name !== '') return name;
    return `device ${deviceId.slice(0, SHORT_ID)}`;
  };
};

const createReservations = ({ unit, names, interval = RENEW_MS }) => {
  const live = new Map();

  const paint = async (token, entry, others) => {
    const nameOf = await names();
    if (live.get(token) !== entry) return;
    entry.show(reservationLines(others, nameOf));
  };

  const onChange = ({ token, others }) => {
    const entry = live.get(token);
    if (entry) paint(token, entry, others).catch(entry.report);
  };
  unit.on('changed', onChange);

  const hold = async (target, show, report = () => {}) => {
    const { token, others } = await unit.hold(target);
    const entry = { show, report, timer: null };
    live.set(token, entry);
    entry.timer = setInterval(() => {
      unit.renew({ token }).catch(report);
    }, interval);
    const release = async () => {
      if (!live.delete(token)) return;
      clearInterval(entry.timer);
      await unit.release({ token });
    };
    try {
      await paint(token, entry, others);
    } catch (error) {
      await release().catch(report);
      throw error;
    }
    return { release };
  };

  const close = () => {
    unit.off('changed', onChange);
    for (const entry of live.values()) clearInterval(entry.timer);
    live.clear();
  };

  return { hold, close };
};

const bindReservations = (metacom, identity) => {
  const names = async () => {
    const [found, overview] = await Promise.all([
      identity.membership().catch(() => null),
      metacom.api.devices.overview().catch(() => null),
    ]);
    return deviceNames(found?.devices ?? [], overview?.labels);
  };
  return createReservations({ unit: metacom.api.reservations, names });
};

export { createReservations, bindReservations };
export { reservationLines, deviceNames, clock };
