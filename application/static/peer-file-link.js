const MAX_PENDING = 8;
const TRANSFER_MS = 20_000;

const createPeerFileLink = ({ principal, browser, report }) => {
  const pending = new Map();
  let host = null;
  let client = null;

  const device = () => principal()?.deviceId ?? null;
  const local = () => browser()?.api?.peerfiles;
  const have = (scope, ids) => {
    const target = device();
    if (!target || !local()) return { ids: [] };
    return local().serveHave({ device: target, scope, ids });
  };

  const onRequest = async ({ request, scope, ids }) => {
    const target = device();
    const remote = client?.api.peerfiles;
    if (!remote || !target) return;
    try {
      const result = await have(scope, ids);
      if (device() === target) {
        await remote.replyHave({ request, scope, ids: result.ids });
      }
    } catch (error) {
      report(error);
    }
  };

  const serve = (server) => {
    host = server;
    host.register('peerfiles', {
      have: ({ scope, ids }) => have(scope, ids),
      replyHave: ({ request, scope, ids }) => {
        const frame = pending.get(request);
        if (!frame || frame.device !== device() || frame.scope !== scope) {
          return false;
        }
        pending.delete(request);
        clearTimeout(frame.timer);
        return local().replyHave({ request, device: frame.device, scope, ids });
      },
    });
  };

  const join = (connection) => {
    client?.api.peerfiles.off('request', onRequest);
    client = connection;
    client.api.peerfiles.on('request', onRequest);
  };

  const request = async (frame) => {
    const { request, scope, ids, device: target } = frame;
    if (target !== device() || !local()) return false;
    if (host) {
      if (pending.size >= MAX_PENDING || pending.has(request)) return false;
      const timer = setTimeout(() => pending.delete(request), TRANSFER_MS);
      pending.set(request, { ...frame, timer });
      host.broadcast('peerfiles/request', { request, scope, ids });
      return true;
    }
    const remote = client?.api.peerfiles;
    if (!remote) return false;
    const result = await remote.have({ scope, ids });
    if (target !== device()) return false;
    return local().replyHave({
      request,
      device: target,
      scope,
      ids: result.ids,
    });
  };

  const close = () => {
    client?.api.peerfiles.off('request', onRequest);
    for (const { timer } of pending.values()) clearTimeout(timer);
    pending.clear();
  };

  return { serve, join, request, close };
};

export { createPeerFileLink };
