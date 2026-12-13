import { IDLE_CHOICES, MIN_PASSWORD, LOCK_DEFAULTS } from './session-rules.js';
import { emit } from './view.js';

const IDLE_LABELS = new Map([
  [0, 'Never'],
  [60000, '1 minute'],
  [300000, '5 minutes'],
  [900000, '15 minutes'],
  [1800000, '30 minutes'],
  [3600000, '1 hour'],
  [14400000, '4 hours'],
]);

const STATEMENTS = [
  'The password encrypts the private keys of this device and the data ' +
    'encrypted with them.',
  'Other content stored on this device is not encrypted at rest: hosted ' +
    'message records, drafts and local recordings.',
  'Detection of sleep depends on the browser; it is not enforced by the ' +
    'operating system.',
  'The password cannot be recovered. Without it, the only way back is to ' +
    'delete the data on this device and sign in again with account ' +
    'recovery or another linked device.',
];

const field = (name, label, autocomplete) => `
  <input name="${name}" type="password" aria-label="${label}"
    placeholder="${label}" autocomplete="${autocomplete}"
    minlength="${MIN_PASSWORD}" required />`;

const markup = `
<h3 class="settings-group">PASSWORD PROTECTION</h3>
<div class="row">
  <span class="row-text">
    <span class="row-label">Password protection</span>
    <span class="row-note" id="security-state"></span>
  </span>
  <button id="security-lock" class="link-btn" type="button">Lock now</button>
</div>
<form id="security-enable" class="security-form">
  ${field('password', 'New password', 'new-password')}
  ${field('repeat', 'Repeat the password', 'new-password')}
  <button class="link-btn" type="submit">Turn on</button>
</form>
<form id="security-change" class="security-form">
  ${field('current', 'Current password', 'current-password')}
  ${field('password', 'New password', 'new-password')}
  ${field('repeat', 'Repeat the new password', 'new-password')}
  <button class="link-btn" type="submit">Change password</button>
</form>
<form id="security-disable" class="security-form">
  ${field('current', 'Current password', 'current-password')}
  <button class="link-btn" type="submit">Turn off</button>
</form>
<p class="row-note security-error" id="security-error" role="alert"></p>
<h3 class="settings-group">AUTOMATIC LOCK</h3>
<label class="row">
  <span class="row-text">
    <span class="row-label">Lock after inactivity</span>
  </span>
  <select id="security-idle" aria-label="Lock after inactivity"></select>
</label>
<label class="row">
  <span class="row-text">
    <span class="row-label">Lock when the device sleeps</span>
  </span>
  <input id="security-sleep" type="checkbox" role="switch" />
</label>
<h3 class="settings-group">WHAT THE PASSWORD PROTECTS</h3>
<ul class="security-statements"></ul>
`;

const STATE_TEXT = {
  unprotected: 'Off: private keys are stored without a password',
  unlocked: 'On: unlocked on this device',
  locked: 'On: locked',
};

class SecurityPage extends globalThis.HTMLElement {
  #mounted = false;
  #state = 'unprotected';
  #policy = { ...LOCK_DEFAULTS };
  #busy = false;

  connectedCallback() {
    if (!this.#mounted) this.#mount();
    this.addEventListener('submit', this.#submit);
    this.addEventListener('change', this.#change);
    this.addEventListener('click', this.#click);
    this.#paint();
  }

  disconnectedCallback() {
    this.removeEventListener('submit', this.#submit);
    this.removeEventListener('change', this.#change);
    this.removeEventListener('click', this.#click);
  }

  set state(value) {
    this.#state = value;
    this.#paint();
  }

  set policy(value) {
    this.#policy = { ...value };
    this.#paint();
  }

  set busy(value) {
    this.#busy = value;
    this.#paint();
  }

  set error(text) {
    const node = this.querySelector('#security-error');
    if (node) node.textContent = text;
  }

  done() {
    for (const form of this.querySelectorAll('form')) form.reset();
  }

  #mount() {
    this.#mounted = true;
    this.innerHTML = markup;
    const doc = this.ownerDocument;
    const select = this.querySelector('#security-idle');
    for (const value of IDLE_CHOICES) {
      const option = doc.createElement('option');
      option.value = String(value);
      option.textContent = IDLE_LABELS.get(value);
      select.append(option);
    }
    const list = this.querySelector('.security-statements');
    for (const text of STATEMENTS) {
      const item = doc.createElement('li');
      item.className = 'row-note';
      item.textContent = text;
      list.append(item);
    }
  }

  #paint() {
    if (!this.#mounted) return;
    const state = this.#state;
    const isOn = state !== 'unprotected';
    this.querySelector('#security-state').textContent = STATE_TEXT[state] ?? '';
    this.querySelector('#security-lock').hidden = !isOn;
    this.querySelector('#security-enable').hidden = isOn;
    this.querySelector('#security-change').hidden = !isOn;
    this.querySelector('#security-disable').hidden = !isOn;
    this.querySelector('#security-idle').value = String(this.#policy.idle);
    this.querySelector('#security-sleep').checked = this.#policy.sleep;
    for (const node of this.querySelectorAll('button, input, select')) {
      node.disabled = this.#busy;
    }
  }

  #submit = (event) => {
    const form = event.target;
    if (!form.id?.startsWith('security-')) return;
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const { password = '', repeat = '' } = values;
    if (form.id !== 'security-disable' && password !== repeat) {
      this.error = 'The passwords do not match';
      return;
    }
    this.error = '';
    const action = form.id.slice('security-'.length);
    emit(this, 'xxii-security-action', { action, ...values });
  };

  #change = ({ target }) => {
    if (target.id !== 'security-idle' && target.id !== 'security-sleep') return;
    const idle = Number(this.querySelector('#security-idle').value);
    const sleep = this.querySelector('#security-sleep').checked;
    emit(this, 'xxii-security-policy', { idle, sleep });
  };

  #click = ({ target }) => {
    if (target.closest('#security-lock')) {
      emit(this, 'xxii-security-action', { action: 'lock' });
    }
  };
}

globalThis.customElements.define('xxii-settings-security', SecurityPage);
