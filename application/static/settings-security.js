import { IDLE_CHOICES, MIN_PASSWORD, LOCK_DEFAULTS } from './session-rules.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import { emit, optionOf } from './view.js';

const IDLE_LABELS = new Map([
  [0, 'settings.security.idle.never'],
  [60000, 'settings.security.idle.1m'],
  [300000, 'settings.security.idle.5m'],
  [900000, 'settings.security.idle.15m'],
  [1800000, 'settings.security.idle.30m'],
  [3600000, 'settings.security.idle.1h'],
  [14400000, 'settings.security.idle.4h'],
]);

const STATEMENTS = [
  'settings.security.statement.1',
  'settings.security.statement.2',
  'settings.security.statement.3',
  'settings.security.statement.4',
];

const field = (name, key, autocomplete) => `
  <input name="${name}" type="password" data-t-aria="${key}"
    data-t-placeholder="${key}" autocomplete="${autocomplete}"
    minlength="${MIN_PASSWORD}" required />`;

const markup = `
<h3 class="settings-group" data-t="settings.security.group"></h3>
<div class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.security.label"></span>
    <span class="row-note" id="security-state"></span>
  </span>
  <button id="security-lock" class="link-btn" type="button"
    data-t="settings.security.lock"></button>
</div>
<form id="security-enable" class="security-form">
  ${field('password', 'settings.security.password.new', 'new-password')}
  ${field('repeat', 'settings.security.password.repeat', 'new-password')}
  <button class="link-btn" type="submit"
    data-t="settings.security.enable"></button>
</form>
<form id="security-change" class="security-form">
  ${field('current', 'settings.security.password.current', 'current-password')}
  ${field('password', 'settings.security.password.new', 'new-password')}
  ${field('repeat', 'settings.security.password.repeatNew', 'new-password')}
  <button class="link-btn" type="submit"
    data-t="settings.security.change"></button>
</form>
<form id="security-disable" class="security-form">
  ${field('current', 'settings.security.password.current', 'current-password')}
  <button class="link-btn" type="submit"
    data-t="settings.security.disable"></button>
</form>
<p class="row-note security-error" id="security-error" role="alert"></p>
<h3 class="settings-group" data-t="settings.security.lock.group"></h3>
<label class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.security.idle"></span>
  </span>
  <select id="security-idle" data-t-aria="settings.security.idle"></select>
</label>
<label class="row">
  <span class="row-text">
    <span class="row-label" data-t="settings.security.sleep"></span>
  </span>
  <input id="security-sleep" type="checkbox" role="switch" />
</label>
<h3 class="settings-group" data-t="settings.security.protects.group"></h3>
<ul class="security-statements"></ul>
`;

const STATE_TEXT = {
  unprotected: 'settings.security.state.off',
  unlocked: 'settings.security.state.unlocked',
  locked: 'settings.security.state.locked',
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
    fill(this);
    const doc = this.ownerDocument;
    const select = this.querySelector('#security-idle');
    for (const value of IDLE_CHOICES) {
      select.append(optionOf(value, t(IDLE_LABELS.get(value))));
    }
    const list = this.querySelector('.security-statements');
    for (const key of STATEMENTS) {
      const item = doc.createElement('li');
      item.className = 'row-note';
      item.textContent = t(key);
      list.append(item);
    }
  }

  #paint() {
    if (!this.#mounted) return;
    const state = this.#state;
    const isOn = state !== 'unprotected';
    const stateKey = STATE_TEXT[state];
    this.querySelector('#security-state').textContent = stateKey
      ? t(stateKey)
      : '';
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
      this.error = t('settings.security.mismatch');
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
