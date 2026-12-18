const MAX_PERCENT = 99;

const STATUS_LABELS = {
  pending: 'sending',
  unconfirmed: 'not confirmed yet',
};

const REFUSALS = {
  ECLOCK: 'not sent: the clock of this device is wrong',
  'chat/unfounded': 'not sent: the chat could not be created',
  'chats/conflict': 'not sent: another message took its place',
};

const WAITS = {
  'chats/disk': 'the server has no room, waiting',
  'sync/offline': 'waiting for a connection',
  'keys/none': 'waiting for its key',
  'chat/blocked': 'waiting while the contact is blocked',
};

const STAGES = { sealing: 'preparing', uploading: 'sending' };

const percentOf = (part, whole) => {
  if (!(whole > 0)) return 0;
  return Math.min(MAX_PERCENT, Math.floor((part * 100) / whole));
};

const sendingText = ({ state, size, done }) =>
  `${STAGES[state] ?? 'sending'} ${percentOf(done, size)}%`;

const fetchingText = ({ state, count = 0, stored = 0 }) => {
  if (state === 'waiting') return 'waiting to download';
  if (state !== 'running') return '';
  return `downloading ${percentOf(stored, count)}%`;
};

const deliveryOf = (record, progress = null) => {
  const { status, code, waits = '' } = record;
  if (status === 'failed') return REFUSALS[code] ?? 'not sent';
  if (code === 'chat/copy') {
    const local = status === 'pending' ? 'sending' : 'sent';
    const sent = record.delivered ? 'delivered directly' : local;
    return `${sent} · copy failed`;
  }
  if (waits === 'chat/copy' || waits === 'chat/home') {
    const note =
      waits === 'chat/copy'
        ? 'On your server. Waiting for the other server.'
        : 'On the other server. Waiting for yours.';
    return record.delivered ? `delivered directly · ${note}` : note;
  }
  if (record.delivered) return 'delivered directly';
  if (status !== 'pending') return STATUS_LABELS[status] ?? '';
  if (Object.hasOwn(WAITS, waits)) return WAITS[waits];
  if (progress) return sendingText(progress);
  return STATUS_LABELS.pending;
};

class Transfers {
  #sending = new Map();
  #fetching = new Map();

  restore({ sending = [], active = [] }) {
    this.#sending.clear();
    this.#fetching.clear();
    for (const progress of sending) this.sent(progress);
    for (const progress of active) this.fetched(progress);
  }

  sent({ opId, state, size, done }) {
    const isUploaded = state === 'uploading' && done >= size;
    const isOver = isUploaded || !Object.hasOwn(STAGES, state);
    if (isOver) this.#sending.delete(opId);
    else this.#sending.set(opId, { state, size, done });
  }

  fetched({ blob, ...progress }) {
    const text = fetchingText(progress);
    if (text === '') this.#fetching.delete(blob);
    else this.#fetching.set(blob, text);
    return text;
  }

  forget(opId) {
    this.#sending.delete(opId);
  }

  sending(opId) {
    return this.#sending.get(opId) ?? null;
  }

  fetching(blob) {
    return this.#fetching.get(blob) ?? '';
  }
}

export { deliveryOf, Transfers };
