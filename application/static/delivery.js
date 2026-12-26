import { t } from './locale.js';

const MAX_PERCENT = 99;

const STATUS_LABELS = {
  pending: 'chat.delivery.sending',
  unconfirmed: 'chat.delivery.unconfirmed',
};

const REFUSALS = {
  ECLOCK: 'chat.delivery.clock',
  'chat/unfounded': 'chat.delivery.unfounded',
  'chats/conflict': 'chat.delivery.conflict',
};

const WAITS = {
  'chats/disk': 'chat.delivery.disk',
  'sync/offline': 'chat.delivery.offline',
  'keys/none': 'chat.delivery.key',
  'chat/blocked': 'chat.delivery.blocked',
};

const STAGES = {
  sealing: 'chat.delivery.preparing',
  uploading: 'chat.delivery.sendingPercent',
};

const percentOf = (part, whole) => {
  if (!(whole > 0)) return 0;
  return Math.min(MAX_PERCENT, Math.floor((part * 100) / whole));
};

const sendingText = ({ state, size, done }) =>
  t(STAGES[state] ?? 'chat.delivery.sendingPercent', {
    count: percentOf(done, size),
  });

const fetchingText = ({ state, count = 0, stored = 0 }) => {
  if (state === 'waiting') return t('chat.delivery.waitingDownload');
  if (state !== 'running') return '';
  return t('chat.delivery.downloading', { count: percentOf(stored, count) });
};

const deliveryOf = (record, progress = null) => {
  const { status, code, waits = '' } = record;
  if (status === 'failed') {
    return t(REFUSALS[code] ?? 'chat.delivery.notSent');
  }
  if (code === 'chat/copy') {
    const local =
      status === 'pending' ? 'chat.delivery.sending' : 'chat.delivery.sent';
    const sent = record.delivered ? 'chat.delivery.direct' : local;
    return t('chat.delivery.copyFailed', { status: t(sent) });
  }
  if (waits === 'chat/copy' || waits === 'chat/home') {
    const note =
      waits === 'chat/copy'
        ? t('chat.delivery.waitCopy')
        : t('chat.delivery.waitHome');
    return record.delivered
      ? t('chat.delivery.directWait', {
          status: t('chat.delivery.direct'),
          note,
        })
      : note;
  }
  if (record.delivered) return t('chat.delivery.direct');
  if (status !== 'pending') {
    const key = STATUS_LABELS[status];
    return key ? t(key) : '';
  }
  if (Object.hasOwn(WAITS, waits)) return t(WAITS[waits]);
  if (progress) return sendingText(progress);
  return t(STATUS_LABELS.pending);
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
