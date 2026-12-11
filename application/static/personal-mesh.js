const REPORT_MS = 15000;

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
    link.peers({ devices: reachable }).catch(() => {});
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
