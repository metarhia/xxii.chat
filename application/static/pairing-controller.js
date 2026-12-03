import './pairing-dialog.js';
import { errorText } from './pairing-text.js';
import { isTerminal } from './pairing.js';

const EMPTY = { flow: null, incoming: null, peers: [] };

const METHODS = new Map([
  ['invite-qr', 'invite'],
  ['invite-link', 'invite'],
  ['invite-code', 'invite'],
  ['invite-mesh', 'invite'],
  ['join', 'join'],
  ['accept', 'acceptOffer'],
  ['decline', 'declineOffer'],
  ['approve', 'approve'],
  ['cancel', 'cancel'],
  ['dismiss', 'dismiss'],
]);

const createPairingController = ({
  api,
  copy,
  addresses = () => undefined,
  doc = document,
}) => {
  const dialog = doc.createElement('xxii-pairing');
  doc.body.append(dialog);
  let current = EMPTY;
  let preview = 0;

  const showPreview = async () => {
    const token = ++preview;
    dialog.mergePreview = null;
    try {
      const counts = await api.mergePreview?.({ addresses: addresses() });
      if (token === preview) dialog.mergePreview = counts ?? null;
    } catch (error) {
      if (token === preview && error?.message === 'pairing/merge-size') {
        dialog.message = errorText(error.message);
      }
    }
  };

  const showMerge = (status) => {
    dialog.mergeStatus = status;
    const { flow } = current;
    if (
      flow?.role === 'join' &&
      flow.policy === 'merge' &&
      flow.status === 'ready'
    ) {
      dialog.view = { ...current, flow: { ...flow, mergeStatus: status } };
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
    current = view;
    dialog.view = view;
    if (view.incoming !== null && !dialog.isOpen) {
      dialog.open('join');
      showPreview();
    }
    if (dialog.isOpen) refreshMerge(view);
  };

  const call = async (method, args) => {
    try {
      dialog.message = '';
      const joining =
        ['join', 'acceptOffer'].includes(method) && args?.policy === 'merge';
      const approving =
        method === 'approve' &&
        current.flow?.role === 'join' &&
        current.flow?.policy === 'merge';
      const input =
        joining || approving ? { ...args, addresses: addresses() } : args;
      show(await api[method](input));
    } catch (error) {
      dialog.message = errorText(error?.message ?? 'pairing/error');
    }
  };

  api.on('state', show);
  api.on('merge', () => refreshMerge());

  for (const [act, method] of METHODS) {
    dialog.addEventListener(`xxii-pairing-${act}`, ({ detail }) => {
      call(method, detail);
    });
  }
  const copyText = ({ detail }) => copy(detail.text, 'Copied');
  dialog.addEventListener('xxii-pairing-copy-link', copyText);
  dialog.addEventListener('xxii-pairing-copy-print', copyText);

  dialog.addEventListener('xxii-pairing-close', ({ detail }) => {
    const status = detail?.status;
    if (status === 'ready' || isTerminal(status)) call('dismiss');
  });

  const open = async (mode, text = '') => {
    try {
      show(await api.state());
    } catch {
      show(EMPTY);
    }
    dialog.open(mode, text);
    refreshMerge();
    if (mode === 'join') showPreview();
  };

  return { open };
};

export { createPairingController };
