const MAX_ACTIVE = 8;
const TRANSFER_MS = 20_000;

const fieldsOf = ({ scope, operation, blob }) => ({ scope, operation, blob });

const fileLease = ({ principal, browser, peer }) => {
  const owner = principal();
  const worker = browser();
  if (!owner || !worker?.active || !peer.active) return null;
  const current = () =>
    principal() === owner &&
    browser() === worker &&
    worker.active &&
    peer.active;
  const { deviceId: device, userId, sessionId: session } = owner;
  return { worker, device, userId, session, current };
};

const createPeerFileLink = (link) => {
  const active = new Set();

  const have = async (args, { signal }) => {
    const lease = fileLease(link);
    if (!lease) return { ids: [] };
    const { worker, device, current } = lease;
    const input = { device, ...fieldsOf(args), ids: args.ids };
    const options = { signal, timeout: TRANSFER_MS };
    const result = await worker.call('peerfiles', 'serveHave', input, options);
    return current() ? result : { ids: [] };
  };

  const request = async (frame) => {
    const { request, device, ids } = frame;
    const lease = fileLease(link);
    if (!lease || lease.device !== device) return false;
    if (active.size >= MAX_ACTIVE || active.has(request)) return false;
    const options = { peerId: device, timeout: TRANSFER_MS };
    active.add(request);
    try {
      const args = { ...fieldsOf(frame), ids };
      const result = await link.peer.call('peerfiles', 'have', args, options);
      return lease.current() ? result?.ids : false;
    } finally {
      active.delete(request);
    }
  };

  return { have, request };
};

export { createPeerFileLink, fileLease, TRANSFER_MS };
