import { readJson, writeJson } from './view.js';
import {
  REMINDER_KEY,
  reminderOf,
  putOff,
  needsRecovery,
} from './devices-view.js';

const MAX_DELAY_MS = 2147483647;

const createRecoveryReminder = ({ storage, model, paint, hasContact }) => {
  let timer = null;
  const read = () => reminderOf(readJson(storage(), REMINDER_KEY));
  const save = (value) => {
    const store = storage();
    if (store) writeJson(store, REMINDER_KEY, value);
  };
  const refresh = () => {
    clearTimeout(timer);
    timer = null;
    const reminder = read();
    if (!reminder.started && hasContact()) {
      reminder.started = true;
      save(reminder);
    }
    const devices = model();
    const now = Date.now();
    const { until } = reminder;
    if (until > now && needsRecovery(devices, reminder, until)) {
      timer = setTimeout(refresh, Math.min(until - now, MAX_DELAY_MS));
    }
    const state = needsRecovery(devices, reminder, now) ? 'recovery' : '';
    paint(devices?.status === 'revoked' ? 'removed' : state);
  };
  const start = () => {
    const reminder = read();
    if (reminder.started) return;
    save({ ...reminder, started: true });
    refresh();
  };
  const later = () => {
    save(putOff(read(), Date.now()));
    refresh();
  };
  return { refresh, start, later };
};

export { createRecoveryReminder };
