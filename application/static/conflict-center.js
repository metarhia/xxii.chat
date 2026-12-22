import { createConflictDialog } from './conflict-dialog.js';
import { formatPreference, preferenceKey } from './conflict-strategies.js';
import { t } from './locale.js';
import { preferences as defaults } from './preferences.js';

const changedNote = () => t('chat.conflict.changed');

const createConflictCenter = (options) => {
  const { unit, report, preferences = defaults } = options;
  const { createDialog = createConflictDialog } = options;
  const later = new Set();
  let dialog = null;
  let shown = null;
  let checking = null;
  let again = false;

  const pending = async () => {
    let cursor = null;
    do {
      const page = await unit.list({ cursor });
      const item = page.items.find(
        ({ id, key, kept }) => !kept && !later.has(`${id}:${key}`),
      );
      if (item) return item;
      cursor = page.cursor;
    } while (cursor !== null);
    return null;
  };

  const close = () => {
    dialog?.close();
    dialog = null;
    shown = null;
  };

  const remember = (choice, entity) => {
    if (!choice.remember || choice.strategy === 'manual') return;
    const { strategy, resolver } = choice;
    const saved = formatPreference({ strategy, resolver });
    preferences.setItem(preferenceKey(entity), saved);
  };

  const fail = (error) => {
    if (dialog !== null) {
      dialog.busy = false;
      dialog.error = error.message;
    }
    report?.(error);
  };

  const present = async (id, note) => {
    const found = await unit.describe({ id });
    if (found === null) {
      close();
      return;
    }
    if (dialog === null) {
      dialog = createDialog();
      dialog.addEventListener('xxii-conflict-choice', ({ detail }) => {
        submit(detail).catch(fail);
      });
      dialog.addEventListener('xxii-conflict-later', () => {
        later.add(`${shown.id}:${shown.key}`);
        close();
        check();
      });
    }
    shown = { id, key: found.conflict.key };
    dialog.show(found, note);
  };

  async function submit(choice) {
    const { id } = shown;
    dialog.busy = true;
    const found = await unit.describe({ id });
    if (found === null) {
      close();
      check();
      return;
    }
    const { conflict } = found;
    if (conflict.key !== shown.key) {
      await present(id, changedNote());
      return;
    }
    const { strategy, resolver, prefer, value } = choice;
    const request = { id, key: shown.key, strategy };
    Object.assign(request, { resolver, prefer, value });
    const outcome = await unit.resolve(request);
    if (!outcome.error) {
      remember(choice, conflict.entity);
      close();
      check();
    } else if (outcome.error.changed) {
      await present(id, changedNote());
    } else {
      dialog.busy = false;
      dialog.error = outcome.error.message;
    }
  }

  const run = async () => {
    do {
      again = false;
      const item = await pending();
      if (item === null) {
        close();
      } else if (shown?.id !== item.id || shown.key !== item.key) {
        close();
        await present(item.id);
      }
    } while (again);
  };

  const unresolved = async () => {
    let count = 0;
    let cursor = null;
    do {
      const page = await unit.list({ cursor });
      count += page.items.filter(({ kept }) => !kept).length;
      cursor = page.cursor;
    } while (cursor !== null);
    return count;
  };

  const review = async () => {
    later.clear();
    await check();
    return unresolved();
  };

  function check() {
    again = true;
    checking ??= run()
      .catch((error) => report?.(error))
      .finally(() => {
        checking = null;
      });
    return checking;
  }

  return { check, close, review };
};

const bindConflicts = (metacom, options = {}) => {
  const unit = metacom.api.conflicts;
  if (!unit?.list) {
    const error = new Error(t('error.chat.conflicts'));
    error.code = 'error.chat.conflicts';
    throw error;
  }
  const { onRecovered, ...rest } = options;
  const report = (error) => console.warn('Conflicts:', error.message);
  const center = createConflictCenter({ unit, report, ...rest });
  const recover = async () => {
    const count = await center.review();
    if (count > 0) onRecovered?.(count);
  };
  unit.on('changed', (detail) => {
    if (detail?.recovered?.length > 0) recover().catch(report);
    else center.check();
  });
  metacom.on('open', center.check);
  center.check();
  return center;
};

export { createConflictCenter, bindConflicts };
