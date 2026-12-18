import { askConfirm } from './confirm-dialog.js';
import { dateOf, element, emit } from './view.js';

const NOTICE =
  'This node changed its history. Details are in Settings, Node history';
const CLOCK_NOTICE =
  'The clock of this node jumped: periods wait for an administrator';

const KINDS = {
  conflict:
    'The history of the node went back or forked: it gave another record ' +
    'under a number it had signed',
  rollback:
    'The history of the node went back, for example after it was restored ' +
    'from a copy',
  signature: 'A record is not signed by the key of the node',
  key: 'The signing key of the node changed without the old key',
  node: 'The node gave a record signed as another storage',
  previous: 'A record of the node does not follow the one before it',
  replaced: 'A record is signed with a key the node had replaced',
  proof: 'A message is not in the history the node signed',
  reference: 'A message names a record the node does not give',
  storage: 'The node runs a new storage: its history starts again',
  unverifiable: 'The records of the node could not be checked',
};

const CHECKS = {
  open: 'Not checked yet: the period of this message is still open',
  unknown: 'Not checked yet: this device has no record of that time',
  missing: 'This device does not hold this message yet',
  offline: 'Not checked: there is no connection to the node',
};

const FAILURES = {
  'periods/unverifiable': 'the records of the node do not verify',
  'periods/disabled': 'this app or node does not check signed periods',
  'periods/damaged': 'the stored history of the node is damaged',
  'periods/rate': 'too many checks, try again in a minute',
  'periods/clock': 'the time of this device is more than a minute off',
  'periods/admin': 'the node knows no administrator device',
  'periods/untrusted': 'this device does not sign for the administrator',
  'sync/offline': 'there is no connection to the node',
};

const TRUST = {
  title: 'Trust the history of this node as it is now?',
  lines: [
    'The history of this node went back or changed: it lost or replaced ' +
      'what it had signed before, for example after it was restored from ' +
      'a copy.',
    'Trusting it is your choice. Only go on if its administrator told you ' +
      'why.',
    'This device will use the chats the node has now and send its own ' +
      'missing messages again. The findings stay.',
    'Messages from other people may disappear until their devices send ' +
      'them again.',
  ],
  action: 'Trust as it is now',
};

const RESTART = {
  title: 'Restart the signed history of this node?',
  lines: [
    'A device kept a record that this node no longer gives: its history ' +
      'went back, for example after it was restored from a copy.',
    'The node closes no periods until you restart it from its newest ' +
      'record. Devices that kept newer records still report that the ' +
      'history went back.',
  ],
  action: 'Restart',
};

const RESTART_REASON = 'Restarted by an administrator';

// The device signs for an administrator only when its key is the one of
// the account's managing device
const QUIET_ENDORSE = [
  'periods/untrusted',
  'periods/admin',
  'periods/disabled',
  'sync/offline',
];

const TRUSTED = 'This device now trusts the history the node gives';

const markup = `
<h3 class="settings-group">SIGNED HISTORY</h3>
<p class="row-note settings-note">
  The node signs a record of every period of messages. This device keeps
  these records and notices when the node changes what it signed.
</p>
<div class="settings-rows">
  <div class="row">
    <span class="row-text"><span class="row-label">Node</span></span>
    <span class="row-field">
      <span class="row-note" id="periods-node"></span>
    </span>
  </div>
  <div class="row">
    <span class="row-text">
      <span class="row-label">Newest closed period</span>
    </span>
    <span class="row-field">
      <span class="row-note" id="periods-closed"></span>
    </span>
  </div>
  <div class="row">
    <span class="row-text"><span class="row-label">Newest record</span></span>
    <span class="row-field">
      <span class="row-note" id="periods-record"></span>
    </span>
  </div>
  <div class="row">
    <span class="row-text"><span class="row-label">Last compared</span></span>
    <span class="row-field">
      <span class="row-note" id="periods-checked"></span>
    </span>
  </div>
</div>
<h3 class="settings-group">FINDINGS</h3>
<div class="settings-rows" id="periods-findings"></div>
<p class="row-note" id="periods-none">
  Nothing found: the node kept its history
</p>
<p class="row-note" id="periods-trusted" hidden></p>
<button class="link-btn" type="button" id="periods-trust" hidden>
  Trust the history as it is now
</button>
<div id="periods-admin" hidden>
  <h3 class="settings-group">CLOCK OF THE NODE</h3>
  <div class="settings-rows">
    <div class="row">
      <span class="row-text">
        <span class="row-label" id="periods-held"></span>
        <span class="row-note" id="periods-times"></span>
      </span>
      <span class="row-field">
        <button class="link-btn" type="button" id="periods-confirm" hidden>
          Confirm the clock
        </button>
      </span>
    </div>
    <div class="row" id="periods-stopped" hidden>
      <span class="row-text">
        <span class="row-label">
          Stopped: the history of the node went back
        </span>
        <span class="row-note">
          No period closes until an administrator restarts it
        </span>
      </span>
      <span class="row-field">
        <button class="link-btn" type="button" id="periods-restart">
          Restart
        </button>
      </span>
    </div>
  </div>
  <h3 class="settings-group">CONFIRMATIONS</h3>
  <div class="settings-rows" id="periods-confirmations"></div>
  <p class="row-note" id="periods-unconfirmed">
    The clock was never confirmed
  </p>
  <button class="link-btn" type="button" id="periods-more" hidden>
    Show more
  </button>
  <h3 class="settings-group">CHECK OF THE NODE</h3>
  <div class="settings-rows" id="periods-run"></div>
</div>
<p class="row-note" id="periods-error" role="alert" hidden></p>
`;

const timeText = (ms) => (ms > 0 ? dateOf(ms) : 'never');

const periodText = (start, end = 0) => {
  const until = end > 0 ? ` to ${dateOf(end)}` : '';
  return `period from ${dateOf(start)}${until}`;
};

const closedText = ({ closed, end }) =>
  closed < 0 ? 'none yet' : periodText(closed, end);

const recordText = (record) => (record > 0 ? `number ${record}` : 'none yet');

const noteRow = (label, note = '') => {
  const row = element('div', 'row');
  const text = element('span', 'row-text');
  text.append(element('span', 'row-label', label));
  if (note) text.append(element('span', 'row-note', note));
  row.append(text);
  return row;
};

const findingRow = (finding, node) => {
  const notes = [timeText(finding.at)];
  if (finding.node !== node) notes.push(finding.node);
  if (finding.record > 0) notes.push(`record ${finding.record}`);
  if (finding.start >= 0) notes.push(periodText(finding.start));
  if (finding.seq > 0) notes.push(`message ${finding.seq} of ${finding.chat}`);
  notes.push(finding.reason);
  if (finding.settled > 0) {
    notes.push(`trusted again ${timeText(finding.settled)}`);
  }
  const label = KINDS[finding.kind] ?? finding.reason;
  return noteRow(label, notes.join(' · '));
};

const confirmationRow = ({ userId, deviceId, at, from, to }) =>
  noteRow(
    `${timeText(at)} by ${userId}`,
    `Device ${deviceId}: from ${timeText(from)} to ${timeText(to)}`,
  );

const problemNote = ({ period, scope, seq, reason }) => {
  const when = period >= 0 ? periodText(period) : '';
  const entry = seq > 0 ? `${scope} entry ${seq}` : scope;
  return [when, entry, reason].filter(Boolean).join(' · ');
};

const runRows = (run, label) => {
  if (!run) return [];
  const result = run.error || (run.valid ? 'no problem' : 'problems found');
  const notes = [`${run.count} lists`, `started ${timeText(run.started)}`];
  if (run.finished > 0) notes.push(`finished ${timeText(run.finished)}`);
  const rows = [noteRow(`${label}: ${result}`, notes.join(', '))];
  for (const problem of run.problems) {
    rows.push(noteRow(problem.reason, problemNote(problem)));
  }
  return rows;
};

const checkText = (checked) => {
  const { result, proven, start, end, reason } = checked;
  if (result === 'valid') {
    const period = periodText(start, end);
    const what =
      proven === 'link' ? 'the place of a deleted message' : 'this message';
    return `Checked: the node signed ${what} in the ${period}`;
  }
  if (result === 'invalid') return `This node changed its history: ${reason}`;
  return CHECKS[result] ?? 'Not checked';
};

class PeriodsPage extends globalThis.HTMLElement {
  #overview = null;
  #admin = null;

  connectedCallback() {
    if (!this.querySelector('#periods-findings')) this.innerHTML = markup;
    this.addEventListener('click', this.#click);
    this.#paint();
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
  }

  set overview(value) {
    this.#overview = value;
    this.#paint();
  }

  set admin(value) {
    this.#admin = value;
    this.#paint();
  }

  set busy(value) {
    const ids = ['#periods-confirm', '#periods-more', '#periods-trust'];
    for (const id of [...ids, '#periods-restart']) {
      const node = this.querySelector(id);
      if (node) node.disabled = value;
    }
  }

  set error(text) {
    const node = this.querySelector('#periods-error');
    if (!node) return;
    node.textContent = text;
    node.hidden = text === '';
  }

  #text(id, text) {
    this.querySelector(id).textContent = text;
  }

  #paint() {
    if (!this.querySelector('#periods-findings')) return;
    const view = this.#overview;
    this.#text('#periods-node', view?.node || 'no node yet');
    this.#text('#periods-closed', view ? closedText(view) : '');
    this.#text('#periods-record', recordText(view?.record ?? 0));
    this.#text('#periods-checked', timeText(view?.checked ?? 0));
    const findings = view?.findings ?? [];
    const list = this.querySelector('#periods-findings');
    const rows = findings.map((item) => findingRow(item, view.node));
    list.replaceChildren(...rows);
    this.querySelector('#periods-none').hidden = findings.length > 0;
    const isOpen = (item) => item.node === view.node && item.settled === 0;
    const mayTrust = view?.connected === true && findings.some(isOpen);
    this.querySelector('#periods-trust').hidden = !mayTrust;
    const trusted = this.querySelector('#periods-trusted');
    const trustedAt = view?.trustedAt ?? 0;
    trusted.hidden = trustedAt === 0;
    trusted.textContent = `Trusted again ${timeText(trustedAt)}`;
    this.#paintAdmin();
  }

  #paintAdmin() {
    const admin = this.#admin;
    this.querySelector('#periods-admin').hidden = admin === null;
    if (admin === null) return;
    const { clock, confirmations, more, run } = admin;
    const held = clock.held ? 'Held: periods wait' : 'Running';
    const times = [
      `Clock ${timeText(clock.clock)}`,
      `trusted ${timeText(clock.trusted)}`,
    ];
    this.#text('#periods-held', held);
    this.#text('#periods-times', times.join(', '));
    this.querySelector('#periods-confirm').hidden = !clock.held;
    this.querySelector('#periods-stopped').hidden = !clock.stopped;
    const list = this.querySelector('#periods-confirmations');
    list.replaceChildren(...confirmations.map(confirmationRow));
    const isEmpty = confirmations.length === 0;
    this.querySelector('#periods-unconfirmed').hidden = !isEmpty;
    this.querySelector('#periods-more').hidden = !more;
    const rows = [
      ...runRows(run.current, 'Running'),
      ...runRows(run.last, 'Last check'),
    ];
    if (rows.length === 0) rows.push(noteRow('Not checked yet'));
    this.querySelector('#periods-run').replaceChildren(...rows);
  }

  #click = ({ target }) => {
    const id = target.closest('button')?.id;
    if (id === 'periods-confirm') emit(this, 'xxii-periods-confirm');
    if (id === 'periods-more') emit(this, 'xxii-periods-more');
    if (id === 'periods-trust') emit(this, 'xxii-periods-trust');
    if (id === 'periods-restart') emit(this, 'xxii-periods-restart');
  };
}

globalThis.customElements.define('xxii-settings-periods', PeriodsPage);

const isForbidden = (error) =>
  ['periods/forbidden', 'auth/required'].includes(error?.code);

class NodeHistoryView {
  #api = null;
  #page = null;
  #notify = null;
  #report = null;
  #isAdministrator = null;
  #confirmations = [];
  #next = 0;
  #shown = false;
  #node = '';
  #ask = null;
  #endorsed = null;

  constructor({ page, notify, report, isAdministrator, ask = askConfirm }) {
    this.#page = page;
    this.#notify = notify;
    this.#report = report;
    this.#isAdministrator = isAdministrator;
    this.#ask = ask;
    page.addEventListener('xxii-periods-trust', () => {
      this.#run(() => this.trust());
    });
    page.addEventListener('xxii-periods-confirm', () => {
      this.#run(() => this.confirm());
    });
    page.addEventListener('xxii-periods-more', () => {
      this.#run(() => this.more());
    });
    page.addEventListener('xxii-periods-restart', () => {
      this.#run(() => this.restart());
    });
  }

  #changed = () => {
    this.refresh().catch((error) => this.#report(error));
  };

  #clock = () => {
    if (this.#isAdministrator()) this.#notify(CLOCK_NOTICE, 'warning');
    if (this.#shown) this.#changed();
  };

  bind(api) {
    if (this.#api !== api) {
      this.#api?.off('finding', this.#changed);
      this.#api?.off('changed', this.#changed);
      this.#api?.off('clock', this.#clock);
      this.#api = api ?? null;
      this.#api?.on('finding', this.#changed);
      this.#api?.on('changed', this.#changed);
      this.#api?.on('clock', this.#clock);
    }
    this.#changed();
  }

  async #run(task) {
    this.#page.busy = true;
    this.#page.error = '';
    try {
      await task();
    } catch (error) {
      const text = FAILURES[error?.code] ?? error.message;
      this.#page.error = `Not done: ${text}`;
    } finally {
      this.#page.busy = false;
    }
  }

  async #noticeNew(api, findings) {
    let isNew = false;
    for (const finding of findings) {
      if (finding.noticed) continue;
      const isFirst = await api.noticed({ id: finding.id });
      isNew ||= isFirst;
    }
    if (isNew) this.#notify(NOTICE, 'warning');
  }

  async refresh() {
    const api = this.#api;
    if (!api) return;
    const overview = await api.overview();
    if (api !== this.#api) return;
    this.#node = overview.connected ? overview.node : '';
    this.#page.overview = overview;
    await this.#noticeNew(api, overview.findings);
    if (this.#shown) await this.#paintAdmin(api);
  }

  toggle(isShown) {
    const isOpened = isShown && !this.#shown;
    this.#shown = isShown;
    if (isOpened) this.#run(() => this.refresh());
  }

  #paintClock(clock, run) {
    const confirmations = this.#confirmations;
    const more = this.#next > 0;
    this.#page.admin = { clock, confirmations, more, run };
  }

  async #paintAdmin(api) {
    if (!this.#isAdministrator()) {
      this.#page.admin = null;
      return;
    }
    try {
      const [clock, page, run] = await Promise.all([
        api.clock(),
        api.confirmations({}),
        api.run(),
      ]);
      if (api !== this.#api) return;
      this.#confirmations = page.items;
      this.#next = page.next;
      this.#paintClock(clock, run);
    } catch (error) {
      if (!isForbidden(error)) throw error;
      this.#page.admin = null;
      return;
    }
    await this.#endorse(api);
  }

  // Once for each binding: a new managing device signs the versions of
  // the node's key again
  async #endorse(api) {
    if (this.#endorsed === api) return;
    this.#endorsed = api;
    try {
      await api.endorse();
    } catch (error) {
      if (!QUIET_ENDORSE.includes(error?.code)) this.#report(error);
    }
  }

  async restart() {
    const api = this.#api;
    if (!api) return;
    const isConfirmed = await this.#ask(RESTART);
    if (!isConfirmed || api !== this.#api) return;
    await api.restart({ reason: RESTART_REASON });
    this.#notify('The signed history of the node goes on', 'info');
    await this.#paintAdmin(api);
  }

  async confirm() {
    const api = this.#api;
    if (!api) return;
    await api.confirm();
    this.#notify('The clock of the node is confirmed', 'info');
    await this.#paintAdmin(api);
  }

  async trust() {
    const api = this.#api;
    const node = this.#node;
    if (!api || node === '') return;
    const isConfirmed = await this.#ask(TRUST);
    if (!isConfirmed || api !== this.#api) return;
    await api.trust({ node });
    this.#notify(TRUSTED, 'info');
    await this.refresh();
  }

  async more() {
    const api = this.#api;
    if (!api || this.#next === 0) return;
    const page = await api.confirmations({ before: this.#next });
    if (api !== this.#api) return;
    this.#confirmations = this.#confirmations.concat(page.items);
    this.#next = page.next;
    const [clock, run] = await Promise.all([api.clock(), api.run()]);
    this.#paintClock(clock, run);
  }

  async check(chat, seq) {
    const api = this.#api;
    const isStored = Number.isInteger(seq) && seq > 0;
    if (!api || !isStored) {
      this.#notify(CHECKS.missing, 'info');
      return;
    }
    try {
      const checked = await api.check({ chat, seq });
      const type = checked.result === 'invalid' ? 'warning' : 'info';
      this.#notify(checkText(checked), type);
    } catch (error) {
      const text = FAILURES[error?.code] ?? error.message;
      this.#notify(`Not checked: ${text}`, 'warning');
    }
  }
}

export { NodeHistoryView };
