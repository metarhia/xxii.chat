import { askConfirm } from './confirm-dialog.js';
import { clearSiteData, announceCleared, partsText } from './site-data.js';
import { sessionText } from './session-client.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';

const markup = `
<form class="lock-form" autocomplete="off">
  <h1 class="lock-title" data-t="lock.title"></h1>
  <p class="lock-state" data-t="lock.state"></p>
  <input class="lock-password" name="password" type="password"
    data-t-aria="lock.password" data-t-placeholder="lock.password"
    autocomplete="off" required />
  <p class="lock-error" role="alert"></p>
  <button class="lock-unlock link-btn" type="submit"
    data-t="lock.unlock"></button>
  <button class="lock-forgot link-btn" type="button"
    data-t="lock.forgot"></button>
</form>
`;

const forgot = () => ({
  title: t('lock.forgot.title'),
  lines: [
    t('lock.forgot.password'),
    t('lock.forgot.data'),
    t('lock.forgot.recover'),
  ],
  action: t('lock.forgot.action'),
});

const messageOf = (error) => {
  if (error.code === 'session/wrong') return t('error.lock.wrong');
  if (error.code === 'session/wait') {
    const seconds = Math.ceil((error.retryAt - Date.now()) / 1000);
    return t('error.lock.wait', { seconds: Math.max(1, seconds) });
  }
  if (error.code === 'session/worker') return t('error.lock.worker');
  if (error.code === 'session/incompatible') {
    return t('error.lock.incompatible');
  }
  if (error.code === 'session/timeout') return t('error.lock.busy');
  if (error instanceof RangeError) return t('error.lock.wrong');
  return sessionText(error);
};

const forgetDevice = async (doc) => {
  const confirmed = await askConfirm(forgot());
  if (!confirmed) return '';
  const failed = await clearSiteData();
  if (failed.length > 0) {
    return t('lock.forgot.failed', { parts: partsText(failed) });
  }
  announceCleared();
  doc.defaultView.location.replace('/');
  return '';
};

const showLockScreen = (doc, client) =>
  new Promise((resolve) => {
    const screen = doc.createElement('main');
    screen.className = 'lock-screen';
    screen.innerHTML = markup;
    fill(screen);
    const form = screen.querySelector('form');
    const field = screen.querySelector('.lock-password');
    const error = screen.querySelector('.lock-error');
    const buttons = screen.querySelectorAll('button');
    const busy = (value) => {
      for (const button of buttons) button.disabled = value;
      field.disabled = value;
    };
    const done = () => {
      client.removeEventListener('unlocked', done);
      screen.remove();
      delete doc.body.dataset.locked;
      resolve();
    };
    client.addEventListener('unlocked', done);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      busy(true);
      error.textContent = '';
      try {
        await client.unlock(field.value);
      } catch (reason) {
        error.textContent = messageOf(reason);
        busy(false);
        field.select();
        return;
      }
      field.value = '';
    });
    screen.querySelector('.lock-forgot').addEventListener('click', async () => {
      busy(true);
      try {
        error.textContent = await forgetDevice(doc);
      } catch (reason) {
        error.textContent = messageOf(reason);
      }
      busy(false);
    });
    doc.body.dataset.locked = '';
    doc.body.append(screen);
    field.focus();
  });

const openSession = async (doc, client) => {
  if (await client.open()) return;
  await showLockScreen(doc, client);
};

export { openSession };
