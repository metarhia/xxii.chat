const REPORT_MS = 15000;
const LINK_NAMES = ['mesh:', 'failed:', 'connecting:'];

const bindWorker = ({
  mesh,
  link,
  peersync,
  peerfiles,
  peertransfer,
  interval = REPORT_MS,
}) => {
  const report = () => {
    const reachable = mesh.reachable();
    link.peers({ devices: reachable, notes: mesh.notes() }).catch(() => {});
    if (!peersync) return;
    const own = mesh.local?.userId;
    const devices = [];
    const others = [];
    for (const { userId, deviceId } of reachable) {
      if (userId === own) devices.push(deviceId);
      else others.push(deviceId);
    }
    peersync.devices({ devices, others }).catch(() => {});
  };

  let isQueued = false;
  const changed = (name) => {
    const isLink = LINK_NAMES.some((prefix) => name.startsWith(prefix));
    if (!isLink || isQueued) return;
    isQueued = true;
    queueMicrotask(() => {
      isQueued = false;
      report();
    });
  };
  const retry = (message) => {
    const device = message?.device;
    if (typeof device === 'string') mesh.retry(device).catch(() => {});
  };

  const inbound = (message) => link.inbound(message).catch(() => {});
  const outbound = (message) => mesh.pairingOut(message);
  const frame = (message) => peersync.frame(message).catch(() => {});
  const send = (message) => mesh.syncOut(message);
  const denied = ({ device }) => mesh.dropDevice(device);
  const file = (frame) =>
    Promise.resolve()
      .then(() => mesh.protectedFile(frame))
      .catch(() => {});
  const transfer = (frame) =>
    Promise.resolve()
      .then(() => mesh.binaryTransfer(frame))
      .catch(() => {});
  const cancel = (frame) => mesh.cancelTransfer(frame);

  mesh.on('pairing', inbound);
  link.on('outbound', outbound);
  mesh.on('links', report);
  mesh.board.on('update', changed);
  link.on('retry', retry);
  if (peersync) {
    mesh.on('sync', frame);
    peersync.on('outbound', send);
    peersync.on('denied', denied);
  }
  peerfiles?.on('request', file);
  peertransfer?.on('request', transfer);
  peertransfer?.on('cancel', cancel);
  const timer = setInterval(report, interval);
  report();

  return () => {
    clearInterval(timer);
    mesh.off('links', report);
    mesh.board.off('update', changed);
    link.off('retry', retry);
    peerfiles?.off('request', file);
    peertransfer?.off('request', transfer);
    peertransfer?.off('cancel', cancel);
    mesh.off('pairing', inbound);
    link.off('outbound', outbound);
    if (!peersync) return;
    mesh.off('sync', frame);
    peersync.off('outbound', send);
    peersync.off('denied', denied);
  };
};

export { bindWorker };
