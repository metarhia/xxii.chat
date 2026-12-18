import { element as create, emit, dateOf } from './view.js';
import { protectionBoard } from './protection-board.js';
import { describeRetry } from './transport-protection.js';
import { kindLabel } from './devices-view.js';

const FILE_TYPES = [
  ['file', 'Files'],
  ['image', 'Images'],
  ['video', 'Videos'],
  ['audio', 'Audio'],
  ['recording', 'Recordings'],
];
const MIB = 1024 * 1024;

const SAVE_NOTE =
  'Save this secret offline. Anyone with it can take over your account.';

const REMOVED_TEXT =
  'It keeps what it downloaded and gets nothing new. It can not come back ' +
  'to this account: start over to use it again.';

const KEEP_NOTE =
  'A device that stays keeps its access and gives this device the keys ' +
  'of the earlier history. Never keep a lost or stolen device.';

const STALE_NOTE =
  'The server could not be asked, so this list comes from the backup: ' +
  'devices added after it are not shown.';

const ADMIN_NOTE = 'Managing now; if it stays, it becomes an ordinary device.';

const markup = `
  <div class="linked-devices-heading">
    <h3 class="settings-group">Linked devices</h3>
    <div class="linked-devices-actions">
      <button class="link-btn" type="button" data-act="pair" data-mode="join"
        disabled aria-controls="profile-link" aria-expanded="false">
        Use an invitation
      </button>
      <button class="link-btn" type="button" data-act="pair"
        data-mode="link" disabled aria-controls="profile-link"
        aria-expanded="false">Link</button>
    </div>
  </div>
  <xxii-pairing id="profile-link" hidden></xxii-pairing>
  <div class="linked-devices-content"></div>
`;

const unavailable = {
  off: 'Waiting for this device’s identity.',
  error: 'The list of devices could not be read.',
};

const button = (label, act, extra = {}) => {
  const node = create('button', 'link-btn', label);
  node.type = 'button';
  node.dataset.act = act;
  Object.assign(node.dataset, extra);
  return node;
};

const row = (label, notes = [], controls = []) => {
  const box = create('div', 'row');
  const text = create('span', 'row-text');
  text.append(create('span', 'row-label', label));
  for (const note of notes) text.append(create('span', 'row-note', note));
  box.append(text);
  if (controls.length > 0) {
    const field = create('span', 'row-field');
    field.append(...controls);
    box.append(field);
  }
  return box;
};

const group = (title, ...rows) => {
  const box = create('div');
  box.append(create('h3', 'settings-group', title));
  const list = create('div', 'settings-rows');
  list.append(...rows);
  box.append(list);
  return box;
};

const stamp = (time, none) => (time > 0 ? dateOf(time) : none);

const deviceStatus = (device) => {
  if (device.isLinked) return 'Connected';
  return 'No recent sync';
};

const linkNotes = (device) => {
  const failed = protectionBoard.state(`failed:${device.deviceId}`);
  if (failed) {
    const { description, until } = failed;
    const text = `${description.label}. ${description.detail}`;
    return [text, describeRetry(until)].filter(Boolean);
  }
  const connecting = protectionBoard.state(`connecting:${device.deviceId}`);
  if (connecting) return [connecting.description.label];
  if (!device.isLinked) return [];
  const link = protectionBoard.state(`mesh:${device.deviceId}`);
  return link && link.description.level !== 'idle'
    ? [link.description.label]
    : [];
};

const switchOf = (id, name, checked) => {
  const input = create('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', name);
  input.dataset.id = id;
  input.checked = checked;
  return input;
};

const shortId = (deviceId) => `${deviceId.slice(0, 8)}…`;

const isUnnamed = (device) => device.name === 'This device';

const backupLabel = (device) =>
  isUnnamed(device) ? `Device ${shortId(device.deviceId)}` : device.name;

const keepItem = (device) => {
  const item = create('label', 'devices-keep-item');
  const check = create('input');
  check.type = 'checkbox';
  check.value = device.deviceId;
  const text = create('span', 'row-text');
  const kind = kindLabel(device.kind);
  const id = shortId(device.deviceId);
  const about = isUnnamed(device) ? kind : `${kind} · ${id}`;
  text.append(
    create('span', 'row-label', backupLabel(device)),
    create('span', 'row-note', about),
  );
  if (device.isAdmin) text.append(create('span', 'row-note', ADMIN_NOTE));
  item.append(check, text);
  return item;
};

const restoreLabel = (devices, kept) => {
  if (devices === null) return 'Recover';
  const removed = devices.length - kept;
  if (removed === 0) return 'Recover, all devices stay';
  if (removed === 1) return 'Recover and remove 1 device';
  return `Recover and remove ${removed} devices`;
};

const removedBox = () => {
  const box = create('div', 'danger-zone devices-revoked');
  box.dataset.part = 'revoked';
  box.setAttribute('role', 'alert');
  box.append(
    create('strong', '', 'This device was removed from the account'),
    create('p', '', REMOVED_TEXT),
    button('Start over with a new identity', 'unlink'),
  );
  return box;
};

const accountGroup = (model) => {
  const rows = [
    row(
      'Account fingerprint',
      [model.fingerprint.join(' ')],
      [button('Copy', 'copy', { text: model.userId })],
    ),
  ];
  if (model.head?.length > 0) {
    const text = model.head.join('').replaceAll(' ', '');
    rows.push(
      row(
        'Device list fingerprint',
        [model.head.join(' ')],
        [button('Copy', 'copy', { text })],
      ),
    );
  }
  return group('Verify account', ...rows);
};

const incomingRow = (model) => {
  const from = model.admin?.label ?? 'The managing device';
  const text = `${from} offered to make this device the manager.`;
  const box = row(
    text,
    [],
    [
      button('Accept', 'transfer-accept', {
        transfer: model.transfer.incoming.transfer,
      }),
    ],
  );
  return box;
};

const leavesGroup = (model) => {
  const rows = model.leaves.map((item) =>
    row(
      `${item.label || item.deviceId.slice(0, 8)} asked to leave`,
      [`Signed request, ${stamp(item.time, 'time unknown')}`],
      [
        button('Remove', 'remove', { device: item.deviceId }),
        button('Dismiss', 'leave-dismiss', { device: item.deviceId }),
      ],
    ),
  );
  return group('REQUESTS TO LEAVE', ...rows);
};

const unlinkNoteGroup = (model) =>
  group('THIS DEVICE', row('Unlink this device', [model.unlinkNote]));

const unlinkGroup = () => {
  const unlink = button('Unlink this device', 'unlink');
  return group(
    'THIS DEVICE',
    row(
      'Unlink this device',
      ['Stops using this account here; nothing is deleted anywhere'],
      [unlink],
    ),
  );
};

const radioGroup = (items, value, { name, act, prefix, label, disabled }) => {
  const group = create('div', 'segmented');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  for (const { id, label: text } of items) {
    const segment = create('label', 'segment');
    const input = create('input');
    Object.assign(input, { type: 'radio', name, value: id, disabled });
    Object.assign(input.dataset, { act, key: `${prefix}-${id}` });
    input.checked = id === value;
    segment.append(input, create('span', '', text));
    group.append(segment);
  }
  return group;
};

class SettingsDevices extends globalThis.HTMLElement {
  #model = null;
  #events = [];
  #flow = null;
  #editing = '';
  #notice = null;
  #draft = '';
  #content = null;
  #pairActions = null;
  #restore = null;
  #showBackup = null;
  #secretShown = false;

  connectedCallback() {
    if (this.#content === null) {
      this.innerHTML = markup;
      this.#content = this.querySelector('.linked-devices-content');
      this.#pairActions = this.querySelectorAll('[data-act="pair"]');
      this.#restore = this.#restoreForm();
    }
    this.addEventListener('click', this.#click);
    this.addEventListener('change', this.#change);
    this.addEventListener('input', this.#input);
    this.addEventListener('keydown', this.#keydown);
    this.addEventListener('xxii-pairing-toggle', this.#pairingToggle);
    protectionBoard.on('update', this.#linkChanged);
    this.paint();
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    this.removeEventListener('change', this.#change);
    this.removeEventListener('input', this.#input);
    this.removeEventListener('keydown', this.#keydown);
    this.removeEventListener('xxii-pairing-toggle', this.#pairingToggle);
    protectionBoard.off('update', this.#linkChanged);
  }

  #linkChanged = (name) => {
    const isLink = ['mesh:', 'failed:', 'connecting:'].some((prefix) =>
      name.startsWith(prefix),
    );
    if (isLink) this.paint();
  };

  #pairingToggle = ({ detail: { open, mode } }) => {
    for (const action of this.#pairActions) {
      const current = action.dataset.mode === mode;
      action.setAttribute('aria-expanded', String(open && current));
      if (!open && current) action.focus();
    }
  };

  update(model, events, flow) {
    if (this.#model?.userId !== model?.userId) this.#restore.reset();
    this.#model = model;
    this.#events = events;
    if (this.#flow?.package !== flow?.package) this.#secretShown = false;
    this.#flow = flow;
    this.paint();
  }

  set notice(value) {
    this.#notice = value;
    this.paint();
  }

  set backup(value) {
    this.#showBackup?.(value);
  }

  paint() {
    if (this.#content === null || !this.isConnected) return;
    const active = this.#content.querySelector(':focus');
    const key = active?.dataset.key;
    const start = active?.selectionStart;
    const end = active?.selectionEnd;
    const direction = active?.selectionDirection;
    const model = this.#model;
    for (const action of this.#pairActions) {
      action.disabled = model?.status !== 'ready';
    }
    const nodes = [];
    if (this.#notice) nodes.push(this.#noticeBox());
    if (model?.status === 'revoked') {
      nodes.push(removedBox());
    } else if (model === null || model.status !== 'ready') {
      const code = model?.status ?? 'off';
      nodes.push(create('p', 'muted', unavailable[code] ?? unavailable.off));
    } else {
      nodes.push(...this.#sections(model));
    }
    this.#content.replaceChildren(...nodes);
    if (!key) return;
    const restored = this.#content.querySelector(`[data-key="${key}"]`);
    restored?.focus({ preventScroll: true });
    if (typeof start === 'number') {
      restored?.setSelectionRange(start, end, direction);
    }
  }

  #noticeBox() {
    const { text, kind, retry } = this.#notice;
    const box = create('p', `devices-notice ${kind}`, text);
    box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    if (retry) box.append(' ', button('Try again', 'retry'));
    return box;
  }

  #sections(model) {
    const list = [];
    list.push(this.#devices(model));
    list.push(this.#recovery(model));
    list.push(this.#sync(model), accountGroup(model));
    if (this.#events.length > 0) list.push(this.#changes());
    if (model.leaves.length > 0) list.push(leavesGroup(model));
    if (model.can.unlink) list.push(unlinkGroup());
    if (model.unlinkNote !== '') list.push(unlinkNoteGroup(model));
    return list;
  }

  #changes() {
    const rows = this.#events.map((it) => row(it.text, [stamp(it.at, '')]));
    const box = group('RECENT CHANGES', ...rows);
    box.append(button('Dismiss', 'dismiss'));
    return box;
  }

  #devices(model) {
    const rows = model.devices
      .filter((device) => !device.isThis)
      .map((device) => this.#device(device, model));
    if (model.transfer?.incoming) rows.push(incomingRow(model));
    const box = create('div', 'settings-rows');
    if (rows.length === 0) {
      rows.push(
        create('p', 'linked-devices-empty', 'No other devices linked.'),
      );
    }
    box.append(...rows);
    return box;
  }

  #device(device, model) {
    const role = device.isAdmin ? 'Manager' : device.kindLabel;
    const notes = [`${role} · ${deviceStatus(device)}`];
    notes.push(...linkNotes(device));
    if (device.isLeaving) notes.push('Asked to leave');
    const node = row(device.label, notes, this.#actions(device, model));
    node.dataset.device = device.deviceId;
    return node;
  }

  #actions(device, model) {
    const id = device.deviceId;
    if (this.#editing === id) return this.#renameFields(device);
    const list = [];
    const failed = protectionBoard.state(`failed:${id}`);
    if (failed?.canRetry) {
      list.push(button('Retry', 'link-retry', { device: id }));
    }
    const extra = { device: id, key: `rename-${id}` };
    if (device.actions.rename) list.push(button('Rename', 'rename', extra));
    if (device.actions.transfer) {
      list.push(button('Make manager', 'transfer', { device: id }));
    }
    if (device.actions.remove) {
      list.push(button('Remove', 'remove', { device: id }));
    }
    if (model.transfer?.outgoing?.to === id) {
      list.push(button('Cancel hand-over', 'transfer-cancel'));
    }
    return list;
  }

  #renameFields(device) {
    const input = create('input');
    input.type = 'text';
    input.maxLength = 32;
    input.value = this.#draft;
    input.dataset.key = `name-${device.deviceId}`;
    input.dataset.p = 'name';
    input.setAttribute('aria-label', `New name of ${device.label}`);
    const save = button('Save', 'rename-save', { device: device.deviceId });
    const cancel = button('Cancel', 'rename-cancel');
    queueMicrotask(() => input.isConnected && this.#focusEdit(input));
    return [input, save, cancel];
  }

  #focusEdit(input) {
    if (this.querySelector(':focus') === input) return;
    if (this.#focusedOnce === this.#editing) return;
    this.#focusedOnce = this.#editing;
    input.focus();
    input.select();
  }

  #focusedOnce = '';

  #sync(model) {
    const rows = [row('Synchronization', [model.sync.text], [])];
    const { current, choices } = model.profile;
    if (current !== null) {
      const title = choices.length > 0 ? 'Device profile' : current.label;
      const profile = radioGroup(choices, current.id, {
        name: 'sync-profile',
        act: 'profile',
        prefix: 'profile',
        label: 'Device profile',
        disabled: !model.storage.available,
      });
      const choice = choices.length > 0 ? [profile] : [];
      rows.push(row(title, [current.note], choice));
    }
    const mode = radioGroup(model.storage.modes, model.storage.mode, {
      name: 'storage-mode',
      act: 'storage-mode',
      prefix: 'mode',
      label: 'Storage mode',
      disabled: !model.storage.available,
    });
    const { files, available, selected, recordings, limit } = model.storage;
    const progress = files
      ? [`${files.complete} of ${files.total} files stored on this device.`]
      : [];
    if (files?.pending > 0) {
      progress.push(`${files.pending} manifests pending.`);
    }
    const canStore = available && current?.id !== 'lightweight';
    rows.push(row('Personal file storage', progress, canStore ? [mode] : []));
    if (canStore && model.storage.mode === 'selected') {
      const kinds = FILE_TYPES.map(([id, name]) => {
        const label = create('label', 'segment');
        const input = switchOf(id, name, selected.includes(id));
        input.dataset.act = 'storage-kind';
        input.dataset.key = `kind-${id}`;
        label.append(input, create('span', '', name));
        return label;
      });
      rows.push(row('Store offline', [], kinds));
    }
    if (canStore && model.storage.mode !== 'on-demand') {
      const input = create('input');
      input.type = 'number';
      input.min = '0';
      input.step = '1';
      const prior = this.querySelector('[data-key="storage-limit"]');
      input.value =
        prior && prior === document.activeElement
          ? prior.value
          : Math.floor(limit / MIB);
      input.dataset.act = 'storage-limit';
      input.dataset.key = 'storage-limit';
      input.setAttribute('aria-label', 'Offline storage limit in MiB');
      rows.push(
        row('Offline storage limit (MiB)', ['0 means unlimited.'], [input]),
      );
    }
    if (available) {
      const input = switchOf(
        'recordings',
        'Sync finalized recordings',
        recordings,
      );
      input.dataset.act = 'storage-recordings';
      input.dataset.key = 'storage-recordings';
      rows.push(row('Sync finalized recordings', [], [input]));
    }
    return group('Sync and storage', ...rows);
  }

  #recovery(model) {
    const flow = this.#flow;
    const { canSetup, registered } = model.recovery;
    const label = registered ? 'Replace secret' : 'Set up recovery';
    const controls = [];
    if (registered) controls.push(button('Download backup', 'recovery-export'));
    if (canSetup && !flow) controls.push(button(label, 'recovery-start'));
    const overview = row(
      registered ? 'Recovery enabled' : 'Not set up',
      !registered && !canSetup ? ['Set up on the managing device.'] : [],
      controls,
    );
    if (!registered) overview.dataset.part = 'recovery-warning';
    const rows = [overview];
    if (flow?.step === 'show') rows.push(this.#package(flow));
    if (registered) rows.push(this.#verify());
    rows.push(this.#restore);
    return group('Account recovery', ...rows);
  }

  #restoreForm() {
    const form = create('form', 'devices-restore');
    form.innerHTML = `
      <h4>Recover account</h4>
      <div class="devices-restore-controls">
        <input type="password" name="credential" data-key="recovery-secret"
          aria-label="Recovery secret" placeholder="Recovery secret"
          autocomplete="off" required />
        <input type="text" name="account" data-key="recovery-account"
          aria-label="Account ID" placeholder="Account ID"
          autocomplete="off" spellcheck="false" />
        <button class="link-btn" type="button" data-p="choose-backup"
          aria-label="Choose account backup">or a backup file</button>
        <input type="file" name="bundle" data-key="recovery-file"
          accept=".json,application/json" hidden />
        <button class="link-btn" type="button" data-p="review" disabled>
          Show devices
        </button>
      </div>
      <p class="row-note" data-p="backup-name" role="status" hidden></p>
      <fieldset class="devices-keep" hidden>
        <legend>Devices that stay</legend>
        <p class="row-note" data-p="keep-note"></p>
        <p class="row-note" data-p="stale-note" hidden></p>
        <div class="devices-keep-list" data-p="keep-list"></div>
      </fieldset>
      <button class="link-btn devices-restore-submit" type="submit" disabled>
        Recover
      </button>
    `;
    const file = form.elements.namedItem('bundle');
    const secret = form.elements.namedItem('credential');
    const account = form.elements.namedItem('account');
    const choose = form.querySelector('[data-p="choose-backup"]');
    const review = form.querySelector('[data-p="review"]');
    const name = form.querySelector('[data-p="backup-name"]');
    const keep = form.querySelector('.devices-keep');
    const stale = form.querySelector('[data-p="stale-note"]');
    const list = form.querySelector('[data-p="keep-list"]');
    const submit = form.querySelector('button[type="submit"]');
    form.querySelector('[data-p="keep-note"]').textContent = KEEP_NOTE;
    stale.textContent = STALE_NOTE;
    let asked = null;
    let found = null;
    const keptIds = () =>
      Array.from(list.querySelectorAll('input:checked'), (item) => item.value);
    const request = () => ({
      bundle: file.files[0] ?? null,
      userId: account.value.trim(),
      credential: secret.value.trim(),
    });
    const paint = () => {
      const { bundle, userId, credential } = request();
      name.textContent = bundle?.name ?? '';
      name.hidden = !bundle;
      review.disabled = !credential || (!bundle && !userId);
      keep.hidden = found === null;
      stale.hidden = found?.fresh !== false;
      const devices = found?.devices ?? null;
      submit.textContent = restoreLabel(devices, keptIds().length);
      submit.disabled = found === null || !credential;
    };
    const clear = () => {
      asked = null;
      found = null;
      list.replaceChildren();
      paint();
    };
    this.#showBackup = (backup) => {
      if (backup.request !== asked) return;
      found = backup;
      list.replaceChildren(...found.devices.map(keepItem));
      paint();
    };
    choose.addEventListener('click', () => file.click());
    review.addEventListener('click', () => {
      clear();
      asked = request();
      emit(this, 'xxii-devices-recovery-review', asked);
    });
    for (const input of [file, secret, account]) {
      input.addEventListener(input === file ? 'change' : 'input', clear);
    }
    list.addEventListener('change', paint);
    form.addEventListener('reset', () => queueMicrotask(clear));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const { bundle, credential } = request();
      if (!credential || found === null) return;
      const kept = keptIds();
      const removed = found.devices.length - kept.length;
      const { userId } = found;
      secret.value = '';
      clear();
      const detail = { bundle, userId, credential, keep: kept, removed };
      emit(this, 'xxii-devices-recovery-restore', detail);
    });
    return form;
  }

  #package(flow) {
    const box = create('div', 'devices-package');
    const header = create('div', 'devices-package-header');
    const close = button('×', 'recovery-cancel');
    close.setAttribute('aria-label', 'Close recovery setup');
    close.disabled = flow.busy === true;
    header.append(create('strong', '', 'Save your recovery secret'), close);
    const reveal = button(
      this.#secretShown ? 'Hide' : 'Show',
      'recovery-reveal',
    );
    reveal.dataset.key = 'recovery-reveal';
    reveal.setAttribute('aria-controls', 'profile-recovery-secret');
    reveal.setAttribute('aria-expanded', String(this.#secretShown));
    const copy = button('Copy secret', 'recovery-copy');
    copy.dataset.key = 'recovery-copy';
    const code = create('code', '', flow.package);
    code.id = 'profile-recovery-secret';
    code.dataset.p = 'package';
    code.hidden = !this.#secretShown;
    const actions = create('div', 'watch-actions');
    actions.append(copy, reveal);
    const check = create('input');
    check.type = 'checkbox';
    check.dataset.p = 'saved';
    check.dataset.key = 'saved';
    check.setAttribute('aria-label', 'I saved the recovery secret');
    check.checked = flow.saved === true;
    check.disabled = flow.busy === true;
    const label = create('label', 'devices-package-check');
    label.append(check, document.createTextNode(' I saved the secret offline'));
    const register = button('Enable recovery', 'recovery-register');
    register.disabled = flow.saved !== true || flow.busy === true;
    register.dataset.key = 'register';
    const footer = create('div', 'devices-package-footer');
    footer.append(label, register);
    box.append(
      header,
      create('p', 'row-note', SAVE_NOTE),
      code,
      actions,
      footer,
    );
    return box;
  }

  #verify() {
    const input = create('input');
    input.value = this.querySelector('[data-p="verify"]')?.value ?? '';
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.dataset.p = 'verify';
    input.dataset.key = 'verify';
    input.setAttribute('aria-label', 'Recovery secret to check');
    input.placeholder = 'XXII-RC1-…';
    const check = button('Check', 'recovery-verify');
    return row('Check recovery secret', [], [input, check]);
  }

  #click = ({ target }) => {
    const control = target.closest?.('[data-act]');
    if (
      !control ||
      control.tagName === 'INPUT' ||
      control.closest('xxii-pairing')
    ) {
      return;
    }
    const { act } = control.dataset;
    const device = control.dataset.device ?? '';
    if (act === 'recovery-reveal') {
      this.#secretShown = !this.#secretShown;
      this.paint();
      return;
    }
    if (act === 'pair') {
      const panel = this.querySelector('xxii-pairing');
      if (panel.isOpen && panel.mode === control.dataset.mode) {
        return void panel.close();
      }
    }
    if (act === 'link-retry') {
      return void protectionBoard.retry(`failed:${device}`);
    }
    if (act === 'rename') return void this.#startRename(device);
    if (act === 'rename-cancel') return void this.#stopRename();
    if (act === 'rename-save') return void this.#saveRename(device);
    const detail = { ...control.dataset };
    delete detail.act;
    delete detail.key;
    if (act === 'recovery-verify') {
      const input = this.querySelector('[data-p="verify"]');
      detail.package = input.value;
      input.value = '';
    }
    emit(this, `xxii-devices-${act}`, detail);
  };

  #change = ({ target }) => {
    const { act } = target.dataset ?? {};
    if (act === 'profile' && target.checked) {
      emit(this, 'xxii-devices-profile', { profile: target.value });
    }
    let patch;
    if (act === 'storage-mode' && target.checked) {
      patch = { mode: target.value };
    }
    if (act === 'storage-kind') {
      const selected = '[data-act="storage-kind"]:checked';
      const kinds = Array.from(
        this.querySelectorAll(selected),
        (input) => input.dataset.id,
      );
      patch = { selected: { kinds } };
    }
    if (act === 'storage-limit') {
      const total = target.valueAsNumber * MIB;
      if (Number.isSafeInteger(total) && total >= 0) {
        patch = { limits: { total } };
      }
    }
    if (act === 'storage-recordings') {
      patch = { publish: { recordings: target.checked } };
    }
    if (patch) emit(this, 'xxii-devices-storage', { patch });
    if (target.dataset?.p === 'saved') {
      emit(this, 'xxii-devices-recovery-saved', { saved: target.checked });
    }
  };

  #input = ({ target }) => {
    if (target.dataset?.p === 'name') this.#draft = target.value;
  };

  #keydown = (event) => {
    if (this.#editing === '') return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.#stopRename();
    } else if (event.key === 'Enter' && event.target.dataset.p === 'name') {
      event.preventDefault();
      this.#saveRename(this.#editing);
    }
  };

  #startRename(deviceId) {
    const found = this.#model?.devices.find((it) => it.deviceId === deviceId);
    this.#editing = deviceId;
    this.#draft = found?.label ?? '';
    this.#focusedOnce = '';
    this.paint();
  }

  #stopRename() {
    const id = this.#editing;
    this.#editing = '';
    this.paint();
    this.querySelector(`[data-key="rename-${id}"]`)?.focus();
  }

  #saveRename(deviceId) {
    const name = this.#draft.trim();
    this.#editing = '';
    this.paint();
    emit(this, 'xxii-devices-rename', { deviceId, name });
  }
}

globalThis.customElements.define('xxii-settings-devices', SettingsDevices);
