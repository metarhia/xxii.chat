import { userName } from './names.js';
import { isPair } from './pair.js';
import { formatList, t, timeOf } from './locale.js';
import { callLinkText } from './recording-links.js';

const MINUTE_MS = 60 * 1000;

const minutesBetween = (start, end) =>
  Math.max(1, Math.round((end - start) / MINUTE_MS));

const recordingLabel = (record, isLive) => {
  const nick = userName(record.nick) || t('chat.guest');
  if (typeof record.stopped === 'number') {
    const minutes = minutesBetween(record.timestamp, record.stopped);
    const key =
      record.call === '' ? 'call.card.captured' : 'call.card.recordedMin';
    return t(key, { nick, minutes });
  }
  const key = isLive ? 'call.card.recording' : 'call.card.recorded';
  return t(key, { nick });
};

const recordingCard = (record, isLive, local) => {
  const watch = local ? { label: t('call.card.watch'), ids: local } : null;
  return { id: record.id, label: recordingLabel(record, isLive), watch };
};

const isMissed = (record) => record.peak === 1 && isPair(record.chat);

const callLabel = (record, live) => {
  const nick = userName(record.nick) || t('chat.guest');
  if (typeof record.ended === 'number') {
    if (isMissed(record)) return t('call.card.missed', { nick });
    const minutes = minutesBetween(record.timestamp, record.ended);
    const names = formatList(record.names.map(userName));
    return t('call.card.ended', { nick, minutes, names });
  }
  const time = timeOf(record.timestamp);
  if (!live) return t('call.card.started', { nick, time });
  return t('call.card.live', { nick, time, count: live.count });
};

const callAction = (record, live) => {
  if (typeof record.ended !== 'number') {
    if (!live) return null;
    return { action: 'join-call', label: t('call.join.audio') };
  }
  if (!isMissed(record)) return null;
  return { action: 'call-back', label: t('call.card.callBack') };
};

const callCard = (record, live, recorded) => {
  const watch =
    recorded.length === 0
      ? null
      : { label: callLinkText(recorded.length), ids: recorded.join(',') };
  return {
    id: record.id,
    label: callLabel(record, live),
    action: callAction(record, live),
    watch,
  };
};

const cardKey = (view) => JSON.stringify([view.label, view.action, view.watch]);

export { cardKey, callCard, recordingCard };
