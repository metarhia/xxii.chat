import { askConfirm } from './confirm-dialog.js';
import { clearSiteData, announceCleared } from './site-data.js';

const markup = `
<form class="lock-form" autocomplete="off">
  <h1 class="lock-title">XXII Chat</h1>
  <p class="lock-state">Locked</p>
  <input class="lock-password" name="password" type="password"
    aria-label="Password" placeholder="Password"
    autocomplete="off" required />
  <p class="lock-error" role="alert"></p>
  <button class="lock-unlock link-btn" type="submit">Unlock</button>
  <button class="lock-forgot link-btn" type="button">Forgot password</button>
</form>
`;

const FORGOT = {
  title: 'Delete all data on this device?',
  lines: [
    'The password cannot be recovered.',
    'This deletes every message, file, recording and key on this device.',
    'Use account recovery or another linked device to sign in again.',
  ],
  action: 'Delete all data',
};

const messageOf = (error) => {
  if (error.code === 'session/wrong') return 'Wrong password';
  if (error.code === 'session/wait') {
    const seconds = Math.ceil((error.retryAt - Date.now()) / 1000);
    return `Too many attempts. Try again in ${Math.max(1, seconds)} s`;
  }
  if (error instanceof RangeError) return 'Wrong password';
  return error.message;
};

const forgetDevice = async (doc) => {
  const confirmed = await askConfirm(FORGOT);
  if (!confirmed) return '';
  const failed = await clearSiteData();
  if (failed.length > 0) {
    const parts = failed.map(({ part }) => part).join(', ');
    return `Could not delete ${parts}. Close other tabs and try again`;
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
        error.textContent = reason.message;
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

export { showLockScreen, openSession };
