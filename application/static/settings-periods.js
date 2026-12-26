import { askConfirm } from './confirm-dialog.js';
import { t, dateOf, formatList } from './locale.js';
import { fill } from './locale-view.js';
import { element, emit } from './view.js';

const KINDS = {
  conflict: 'settings.periods.kind.conflict',
  rollback: 'settings.periods.kind.rollback',
  signature: 'settings.periods.kind.signature',
  key: 'settings.periods.kind.key',
  node: 'settings.periods.kind.node',
  previous: 'settings.periods.kind.previous',
  replaced: 'settings.periods.kind.replaced',
  proof: 'settings.periods.kind.proof',
  reference: 'settings.periods.kind.reference',
  storage: 'settings.periods.kind.storage',
  unverifiable: 'settings.periods.kind.unverifiable',
};

const REASONS = {
  'Unknown key version': 'settings.periods.reason.unknownKey',
  'Invalid key history': 'settings.periods.reason.badKey',
  'Proof of another list': 'settings.periods.reason.otherList',
  'The proof does not cover the message': 'settings.periods.reason.notProven',
  'The proof names another record under a kept seq':
    'settings.periods.reason.notKept',
  'No records': 'settings.periods.reason.noRecords',
  'Record of another node': 'settings.periods.reason.otherNode',
  'The node runs a new storage': 'settings.periods.reason.newStorage',
  'The trusted version is missing': 'settings.periods.reason.trustedMissing',
  'Another key under the trusted version':
    'settings.periods.reason.trustedOther',
  'Bad signature': 'settings.periods.reason.signature',
  'Not linked to the record': 'settings.periods.reason.unlinked',
  'Wrong skip link': 'settings.periods.reason.skip',
  'Key version does not sign this record': 'settings.periods.reason.keySign',
  'The path misses the newest record': 'settings.periods.reason.path',
};

const reasonText = (reason) => (REASONS[reason] ? t(REASONS[reason]) : reason);

const CHECKS = {
  open: 'settings.periods.check.open',
  unknown: 'settings.periods.check.unknown',
  missing: 'settings.periods.check.missing',
  offline: 'settings.periods.check.offline',
};

const FAILURES = {
  'periods/unverifiable': 'error.periods.unverifiable',
  'periods/disabled': 'error.periods.disabled',
  'periods/damaged': 'error.periods.damaged',
  'periods/rate': 'error.periods.rate',
  'periods/clock': 'error.periods.clock',
  'periods/admin': 'error.periods.admin',
  'periods/untrusted': 'error.periods.untrusted',
  'sync/offline': 'error.sync.offline',
};

const trustAsk = () => ({
  title: t('settings.periods.trust.title'),
  lines: [
    t('settings.periods.trust.line1'),
    t('settings.periods.trust.line2'),
    t('settings.periods.trust.line3'),
    t('settings.periods.trust.line4'),
  ],
  action: t('settings.periods.trust.action'),
});

const restartAsk = () => ({
  title: t('settings.periods.restart.title'),
  lines: [
    t('settings.periods.restart.line1'),
    t('settings.periods.restart.line2'),
  ],
  action: t('settings.periods.restart.action'),
});

const RESTART_REASON = 'Restarted by an administrator';

// The device signs for an administrator only when its key is the one of
// the account's managing device
const QUIET_ENDORSE = [
  'periods/untrusted',
  'periods/admin',
  'periods/disabled',
  'sync/offline',
];

const markup = `
<h3 class="settings-group" data-t="settings.periods.history.group"></h3>
<p class="row-note settings-note" data-t="settings.periods.history.note"></p>
<div class="settings-rows">
  <div class="row">
    <span class="row-text"><span class="row-label"
      data-t="settings.periods.node"></span></span>
    <span class="row-field">
      <span class="row-note" id="periods-node"></span>
    </span>
  </div>
  <div class="row">
    <span class="row-text">
      <span class="row-label" data-t="settings.periods.closed"></span>
    </span>
    <span class="row-field">
      <span class="row-note" id="periods-closed"></span>
    </span>
  </div>
  <div class="row">
    <span class="row-text"><span class="row-label"
      data-t="settings.periods.record"></span></span>
    <span class="row-field">
      <span class="row-note" id="periods-record"></span>
    </span>
  </div>
  <div class="row">
    <span class="row-text"><span class="row-label"
      data-t="settings.periods.checked"></span></span>
    <span class="row-field">
      <span class="row-note" id="periods-checked"></span>
    </span>
  </div>
</div>
<h3 class="settings-group" data-t="settings.periods.findings.group"></h3>
<div class="settings-rows" id="periods-findings"></div>
<p class="row-note" id="periods-none"
  data-t="settings.periods.findings.none"></p>
<p class="row-note" id="periods-trusted" hidden></p>
<button class="link-btn" type="button" id="periods-trust" hidden
  data-t="settings.periods.trust">
</button>
<div id="periods-admin" hidden>
  <h3 class="settings-group" data-t="settings.periods.clock.group"></h3>
  <div class="settings-rows">
    <div class="row">
      <span class="row-text">
        <span class="row-label" id="periods-held"></span>
        <span class="row-note" id="periods-times"></span>
      </span>
      <span class="row-field">
        <button class="link-btn" type="button" id="periods-confirm" hidden
          data-t="settings.periods.clock.confirm">
        </button>
      </span>
    </div>
    <div class="row" id="periods-stopped" hidden>
      <span class="row-text">
        <span class="row-label" data-t="settings.periods.stopped"></span>
        <span class="row-note" data-t="settings.periods.stopped.note"></span>
      </span>
      <span class="row-field">
        <button class="link-btn" type="button" id="periods-restart"
          data-t="settings.periods.restart">
        </button>
      </span>
    </div>
  </div>
  <h3 class="settings-group"
    data-t="settings.periods.confirmations.group"></h3>
  <div class="settings-rows" id="periods-confirmations"></div>
  <p class="row-note" id="periods-unconfirmed"
    data-t="settings.periods.confirmations.none"></p>
  <button class="link-btn" type="button" id="periods-more" hidden
    data-t="settings.periods.more">
  </button>
  <h3 class="settings-group" data-t="settings.periods.run.group"></h3>
  <div class="settings-rows" id="periods-run"></div>
</div>
<p class="row-note" id="periods-error" role="alert" hidden></p>
`;

const timeText = (ms) => (ms > 0 ? dateOf(ms) : t('settings.periods.never'));

const periodText = (start, end = 0) => {
  if (end > 0) {
    return t('settings.periods.period.until', {
      start: dateOf(start),
      end: dateOf(end),
    });
  }
  return t('settings.periods.period', { start: dateOf(start) });
};

const closedText = ({ closed, end }) =>
  closed < 0 ? t('settings.periods.none') : periodText(closed, end);

const recordText = (record) =>
  record > 0
    ? t('settings.periods.number', { record: `${record}` })
    : t('settings.periods.none');

const failureText = (error) => {
  const { code } = error;
  return t(FAILURES[code] ?? 'error.app.request');
};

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
  if (finding.record > 0) {
    notes.push(
      t('settings.periods.finding.record', { record: `${finding.record}` }),
    );
  }
  if (finding.start >= 0) notes.push(periodText(finding.start));
  if (finding.seq > 0) {
    notes.push(
      t('settings.periods.finding.message', {
        seq: `${finding.seq}`,
        chat: finding.chat,
      }),
    );
  }
  notes.push(reasonText(finding.reason));
  if (finding.settled > 0) {
    notes.push(
      t('settings.periods.finding.trusted', {
        time: timeText(finding.settled),
      }),
    );
  }
  const label = KINDS[finding.kind]
    ? t(KINDS[finding.kind])
    : reasonText(finding.reason);
  return noteRow(label, notes.join(' · '));
};

const confirmationRow = ({ userId, deviceId, at, from, to }) =>
  noteRow(
    t('settings.periods.confirmation', {
      time: timeText(at),
      user: userId,
    }),
    t('settings.periods.confirmation.note', {
      device: deviceId,
      from: timeText(from),
      to: timeText(to),
    }),
  );

const problemNote = ({ period, scope, seq }) => {
  const when = period >= 0 ? periodText(period) : '';
  const entry =
    seq > 0
      ? t('settings.periods.problem.entry', { scope, seq: `${seq}` })
      : scope;
  return [when, entry].filter(Boolean).join(' · ');
};

const runRows = (run, label) => {
  if (!run) return [];
  let result = t('settings.periods.run.problems');
  if (run.error) result = run.error;
  else if (run.valid) result = t('settings.periods.run.ok');
  const notes = [
    t('settings.periods.run.lists', { count: run.count }),
    t('settings.periods.run.started', { time: timeText(run.started) }),
  ];
  if (run.finished > 0) {
    notes.push(
      t('settings.periods.run.finished', { time: timeText(run.finished) }),
    );
  }
  const rows = [
    noteRow(
      t('settings.periods.run.label', { label, result }),
      formatList(notes),
    ),
  ];
  for (const problem of run.problems) {
    rows.push(noteRow(reasonText(problem.reason), problemNote(problem)));
  }
  return rows;
};

const checkText = (checked) => {
  const { result, proven, start, end, reason } = checked;
  if (result === 'valid') {
    const period = periodText(start, end);
    const what =
      proven === 'link'
        ? t('settings.periods.check.link')
        : t('settings.periods.check.message');
    return t('settings.periods.check.valid', { what, period });
  }
  if (result === 'invalid') {
    return t('settings.periods.check.invalid', { reason: reasonText(reason) });
  }
  return CHECKS[result] ? t(CHECKS[result]) : t('settings.periods.check.none');
};

class PeriodsPage extends globalThis.HTMLElement {
  #overview = null;
  #admin = null;

  connectedCallback() {
    if (!this.querySelector('#periods-findings')) {
      this.innerHTML = markup;
      fill(this);
    }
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
    const node = this.querySelector('#periods-node');
    node.textContent = view?.node || t('settings.periods.node.none');
    if (view?.node) node.setAttribute('translate', 'no');
    else node.removeAttribute('translate');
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
    trusted.textContent = t('settings.periods.trusted.at', {
      time: timeText(trustedAt),
    });
    this.#paintAdmin();
  }

  #paintAdmin() {
    const admin = this.#admin;
    this.querySelector('#periods-admin').hidden = admin === null;
    if (admin === null) return;
    const { clock, confirmations, more, run } = admin;
    const held = clock.held
      ? t('settings.periods.clock.held')
      : t('settings.periods.clock.running');
    const times = [
      t('settings.periods.clock.time', { time: timeText(clock.clock) }),
      t('settings.periods.clock.trusted', { time: timeText(clock.trusted) }),
    ];
    this.#text('#periods-held', held);
    this.#text('#periods-times', formatList(times));
    this.querySelector('#periods-confirm').hidden = !clock.held;
    this.querySelector('#periods-stopped').hidden = !clock.stopped;
    const list = this.querySelector('#periods-confirmations');
    list.replaceChildren(...confirmations.map(confirmationRow));
    const isEmpty = confirmations.length === 0;
    this.querySelector('#periods-unconfirmed').hidden = !isEmpty;
    this.querySelector('#periods-more').hidden = !more;
    const rows = [
      ...runRows(run.current, t('settings.periods.run.current')),
      ...runRows(run.last, t('settings.periods.run.last')),
    ];
    if (rows.length === 0) {
      rows.push(noteRow(t('settings.periods.run.none')));
    }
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
    if (this.#isAdministrator()) {
      this.#notify(t('settings.periods.clock.notice'), 'warning');
    }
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
      this.#page.error = t('settings.periods.error', {
        reason: failureText(error),
      });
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
    if (isNew) this.#notify(t('settings.periods.notice'), 'warning');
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
    const isConfirmed = await this.#ask(restartAsk());
    if (!isConfirmed || api !== this.#api) return;
    await api.restart({ reason: RESTART_REASON });
    this.#notify(t('settings.periods.restart.done'), 'info');
    await this.#paintAdmin(api);
  }

  async confirm() {
    const api = this.#api;
    if (!api) return;
    await api.confirm();
    this.#notify(t('settings.periods.clock.done'), 'info');
    await this.#paintAdmin(api);
  }

  async trust() {
    const api = this.#api;
    const node = this.#node;
    if (!api || node === '') return;
    const isConfirmed = await this.#ask(trustAsk());
    if (!isConfirmed || api !== this.#api) return;
    await api.trust({ node });
    this.#notify(t('settings.periods.trusted'), 'info');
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
      this.#notify(t('settings.periods.check.missing'), 'info');
      return;
    }
    try {
      const checked = await api.check({ chat, seq });
      const type = checked.result === 'invalid' ? 'warning' : 'info';
      this.#notify(checkText(checked), type);
    } catch (error) {
      this.#notify(
        t('settings.periods.check.failed', { reason: failureText(error) }),
        'warning',
      );
    }
  }
}

export { NodeHistoryView };
