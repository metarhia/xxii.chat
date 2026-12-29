import './pairing-dialog.js';
import { errorText } from './pairing-text.js';
import { isTerminal } from './pairing.js';
import { t } from './locale.js';
import { queueLock } from './queue-lock.js';

const EMPTY = { flow: null, incoming: null, peers: [] };

const createPairingController = ({
  api,
  copy,
  addresses = () => undefined,
  panel,
  reveal,
}) => {
  let current = EMPTY;
  let opening = 0;
  const enqueue = queueLock();

  const showMerge = (status) => {
    panel.mergeStatus = status;
    const { flow } = current;
    if (
      flow?.role === 'join' &&
      flow.policy === 'merge' &&
      flow.status === 'ready'
    ) {
      panel.view = { ...current, flow: { ...flow, mergeStatus: status } };
    }
  };

  const refreshMerge = (view = current) =>
    api
      .mergeStatus?.()
      .then((status) => {
        if (current === view) showMerge(status);
      })
      .catch(() => {});

  const show = (next) => {
    const view = next ?? EMPTY;
    const offer = view.incoming;
    const isNewOffer = offer !== null && offer.id !== current.incoming?.id;
    current = view;
    panel.view = view;
    if (isNewOffer && !panel.isOpen) {
      reveal();
      panel.open('join');
    }
    if (panel.isOpen) refreshMerge(view);
  };

  const call = async (method, args) => {
    try {
      panel.message = method === 'invite' ? t('pairing.creating') : '';
      const approving =
        method === 'approve' &&
        current.flow?.role === 'join' &&
        current.flow?.policy === 'merge';
      const input = approving ? { ...args, addresses: addresses() } : args;
      show(await api[method](input));
    } catch (error) {
      panel.message = errorText(error?.message ?? 'pairing/error');
    }
  };

  const join = async (method, detail, token) => {
    if (token !== opening) return;
    try {
      const source = addresses();
      const counts = await api.mergePreview?.({ addresses: source });
      if (token !== opening) return;
      const hasData = Object.values(counts ?? {}).some((count) => count > 0);
      const policy = hasData ? 'merge' : 'replace';
      await call(method, { ...detail, policy, addresses: source });
    } catch (error) {
      if (token === opening) {
        panel.message = errorText(error?.message ?? 'pairing/error');
      }
    }
  };

  const finish = async () => {
    if (current.incoming) await call('declineOffer');
    const done = () => {
      const status = current.flow?.status;
      return status === 'ready' || isTerminal(status);
    };
    if (current.flow && !done()) await call('cancel');
    if (done()) await call('dismiss');
  };

  api.on('state', show);
  api.on('merge', () => refreshMerge());

  const requestJoin =
    (method) =>
    ({ detail }) => {
      const token = opening;
      enqueue(() => join(method, detail, token));
    };
  panel.addEventListener('xxii-pairing-join', requestJoin('join'));
  panel.addEventListener('xxii-pairing-accept', requestJoin('acceptOffer'));
  panel.addEventListener('xxii-pairing-approve', ({ detail }) => {
    enqueue(() => call('approve', detail));
  });
  panel.addEventListener('xxii-pairing-terms', ({ detail }) => {
    enqueue(() => call('terms', detail));
  });
  const copyText = ({ detail }) => copy(detail.text, t('pairing.copied'));
  panel.addEventListener('xxii-pairing-copy-link', copyText);
  panel.addEventListener('xxii-pairing-copy-code', copyText);
  panel.addEventListener('xxii-pairing-copy-print', copyText);
  panel.addEventListener('xxii-pairing-invite-mesh', ({ detail }) => {
    const token = opening;
    enqueue(async () => {
      if (token !== opening) return;
      await finish();
      if (token === opening) await call('invite', detail);
    });
  });

  const invite = async (token) => {
    if (token !== opening) return;
    const { flow } = current;
    if (flow?.status === 'ready' || isTerminal(flow?.status)) {
      await call('dismiss');
    }
    if (token !== opening || current.flow) return;
    await call('invite', { method: 'link', withCode: true });
  };

  panel.addEventListener('xxii-pairing-invite', () => {
    const token = opening;
    enqueue(() => invite(token));
  });

  panel.addEventListener('xxii-pairing-close', () => {
    opening++;
    enqueue(finish);
  });

  const open = (mode, text = '') => {
    if (panel.isOpen) panel.close();
    reveal();
    panel.open(mode, text);
    const token = ++opening;
    return enqueue(async () => {
      if (token !== opening) return;
      try {
        show(await api.state());
      } catch {
        show(EMPTY);
      }
      if (mode === 'link') await invite(token);
    });
  };

  return { open };
};

export { createPairingController };
