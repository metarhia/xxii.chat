import { t, dateOf } from './locale.js';
import { fill } from './locale-view.js';
import { element as create, emit } from './view.js';
import { protectionBoard } from './protection-board.js';
import { describeRetry } from './transport-protection.js';
import { kindLabel } from './devices-view.js';

const FILE_TYPES = [
  ['file', 'settings.devices.files'],
  ['image', 'settings.devices.images'],
  ['video', 'settings.devices.videos'],
  ['audio', 'settings.devices.audio'],
  ['recording', 'settings.devices.recordings'],
];
const MIB = 1024 * 1024;

const markup = `
  <div class="linked-devices-heading">
    <h3 class="settings-group" data-t="settings.devices.heading"></h3>
    <div class="linked-devices-actions">
      <button class="link-btn" type="button" data-act="pair" data-mode="join"
        disabled aria-controls="profile-link" aria-expanded="false"
        data-t="settings.devices.invitation">
      </button>
      <button class="link-btn" type="button" data-act="pair"
        data-mode="link" disabled aria-controls="profile-link"
        aria-expanded="false" data-t="settings.devices.link"></button>
    </div>
  </div>
  <xxii-pairing id="profile-link" hidden></xxii-pairing>
  <div class="linked-devices-content"></div>
`;

const unavailable = {
  off: 'settings.devices.unavailable.off',
  error: 'settings.devices.unavailable.error',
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
  if (device.isLinked) return t('settings.devices.status.connected');
  return t('settings.devices.status.stale');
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
  isUnnamed(device)
    ? t('settings.devices.unnamed', { id: shortId(device.deviceId) })
    : device.name;

const keepItem = (device) => {
  const item = create('label', 'devices-keep-item');
  const check = create('input');
  check.type = 'checkbox';
  check.value = device.deviceId;
  const text = create('span', 'row-text');
  const kind = kindLabel(device.kind);
  const id = shortId(device.deviceId);
  const about = isUnnamed(device)
    ? kind
    : t('settings.devices.about', { kind, id });
  text.append(
    create('span', 'row-label', backupLabel(device)),
    create('span', 'row-note', about),
  );
  if (device.isAdmin) {
    text.append(create('span', 'row-note', t('settings.devices.admin.note')));
  }
  item.append(check, text);
  return item;
};

const restoreLabel = (devices, kept) => {
  if (devices === null) return t('settings.devices.recover');
  const removed = devices.length - kept;
  if (removed === 0) return t('settings.devices.recover.keep');
  if (removed === 1) return t('settings.devices.recover.remove.one');
  return t('settings.devices.recover.remove.other', { count: removed });
};

const removedBox = () => {
  const box = create('div', 'danger-zone devices-revoked');
  box.dataset.part = 'revoked';
  box.setAttribute('role', 'alert');
  box.append(
    create('strong', '', t('settings.devices.removed')),
    create('p', '', t('settings.devices.removed.note')),
    button(t('settings.devices.removed.start'), 'unlink'),
  );
  return box;
};

const accountGroup = (model) => {
  const fingerprintRow = row(
    t('settings.devices.fingerprint'),
    [model.fingerprint.join(' ')],
    [
      button(t('settings.devices.fingerprint.copy'), 'copy', {
        text: model.userId,
      }),
    ],
  );
  fingerprintRow.querySelector('.row-note').setAttribute('translate', 'no');
  const rows = [fingerprintRow];
  if (model.head?.length > 0) {
    const text = model.head.join('').replaceAll(' ', '');
    const headRow = row(
      t('settings.devices.listFingerprint'),
      [model.head.join(' ')],
      [
        button(t('settings.devices.listFingerprint.copy'), 'copy', {
          text,
        }),
      ],
    );
    headRow.querySelector('.row-note').setAttribute('translate', 'no');
    rows.push(headRow);
  }
  return group(t('settings.devices.verify.group'), ...rows);
};

const incomingRow = (model) => {
  const from = model.admin?.label ?? t('settings.devices.transfer.from');
  const text = t('settings.devices.transfer.offer', { name: from });
  const box = row(
    text,
    [],
    [
      button(t('settings.devices.transfer.accept'), 'transfer-accept', {
        transfer: model.transfer.incoming.transfer,
      }),
    ],
  );
  return box;
};

const leavesGroup = (model) => {
  const rows = model.leaves.map((item) =>
    row(
      t('settings.devices.leave.asked', {
        name: item.label || item.deviceId.slice(0, 8),
      }),
      [
        t('settings.devices.leave.signed', {
          time: stamp(item.time, t('settings.devices.leave.unknown')),
        }),
      ],
      [
        button(t('settings.devices.leave.remove'), 'remove', {
          device: item.deviceId,
        }),
        button(t('settings.devices.leave.dismiss'), 'leave-dismiss', {
          device: item.deviceId,
        }),
      ],
    ),
  );
  return group(t('settings.devices.leave.group'), ...rows);
};

const unlinkNoteGroup = (model) =>
  group(
    t('settings.devices.this.group'),
    row(t('settings.devices.unlink'), [model.unlinkNote]),
  );

const unlinkGroup = () => {
  const unlink = button(t('settings.devices.unlink'), 'unlink');
  return group(
    t('settings.devices.this.group'),
    row(
      t('settings.devices.unlink'),
      [t('settings.devices.unlink.note')],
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
      fill(this);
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
      const key = unavailable[code] ?? unavailable.off;
      nodes.push(create('p', 'muted', t(key)));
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
    if (retry) box.append(' ', button(t('settings.devices.retry'), 'retry'));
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
    const box = group(t('settings.devices.changes.group'), ...rows);
    box.append(button(t('settings.devices.changes.dismiss'), 'dismiss'));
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
        create('p', 'linked-devices-empty', t('settings.devices.empty')),
      );
    }
    box.append(...rows);
    return box;
  }

  #device(device, model) {
    const role = device.isAdmin
      ? t('settings.devices.role.manager')
      : device.kindLabel;
    const notes = [
      t('settings.devices.role.line', {
        role,
        status: deviceStatus(device),
      }),
    ];
    notes.push(...linkNotes(device));
    if (device.isLeaving) notes.push(t('settings.devices.leaving'));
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
      list.push(
        button(t('settings.devices.link.retry'), 'link-retry', { device: id }),
      );
    }
    const extra = { device: id, key: `rename-${id}` };
    if (device.actions.rename) {
      list.push(button(t('settings.devices.rename'), 'rename', extra));
    }
    if (device.actions.transfer) {
      list.push(
        button(t('settings.devices.transfer'), 'transfer', { device: id }),
      );
    }
    if (device.actions.remove) {
      list.push(button(t('settings.devices.remove'), 'remove', { device: id }));
    }
    if (model.transfer?.outgoing?.to === id) {
      list.push(
        button(t('settings.devices.transfer.cancel'), 'transfer-cancel'),
      );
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
    input.setAttribute(
      'aria-label',
      t('settings.devices.rename.aria', { name: device.label }),
    );
    const save = button(t('settings.devices.rename.save'), 'rename-save', {
      device: device.deviceId,
    });
    const cancel = button(t('settings.devices.rename.cancel'), 'rename-cancel');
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
    const rows = [row(t('settings.devices.sync'), [model.sync.text], [])];
    const { current, choices } = model.profile;
    if (current !== null) {
      const title =
        choices.length > 0 ? t('settings.devices.profile') : current.label;
      const profile = radioGroup(choices, current.id, {
        name: 'sync-profile',
        act: 'profile',
        prefix: 'profile',
        label: t('settings.devices.profile'),
        disabled: !model.storage.available,
      });
      const choice = choices.length > 0 ? [profile] : [];
      rows.push(row(title, [current.note], choice));
    }
    const mode = radioGroup(model.storage.modes, model.storage.mode, {
      name: 'storage-mode',
      act: 'storage-mode',
      prefix: 'mode',
      label: t('settings.devices.storage.mode'),
      disabled: !model.storage.available,
    });
    const { files, available, selected, recordings, limit } = model.storage;
    const progress = files
      ? [
          t('settings.devices.files.stored', {
            count: files.complete,
            total: files.total,
          }),
        ]
      : [];
    if (files?.pending > 0) {
      progress.push(
        t('settings.devices.files.pending', { count: files.pending }),
      );
    }
    const canStore = available && current?.id !== 'lightweight';
    rows.push(
      row(t('settings.devices.storage'), progress, canStore ? [mode] : []),
    );
    if (canStore && model.storage.mode === 'selected') {
      const kinds = FILE_TYPES.map(([id, key]) => {
        const name = t(key);
        const label = create('label', 'segment');
        const input = switchOf(id, name, selected.includes(id));
        input.dataset.act = 'storage-kind';
        input.dataset.key = `kind-${id}`;
        label.append(input, create('span', '', name));
        return label;
      });
      rows.push(row(t('settings.devices.store'), [], kinds));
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
      input.setAttribute('aria-label', t('settings.devices.limit.aria'));
      rows.push(
        row(
          t('settings.devices.limit'),
          [t('settings.devices.limit.note')],
          [input],
        ),
      );
    }
    if (available) {
      const input = switchOf(
        'recordings',
        t('settings.devices.syncRecordings'),
        recordings,
      );
      input.dataset.act = 'storage-recordings';
      input.dataset.key = 'storage-recordings';
      rows.push(row(t('settings.devices.syncRecordings'), [], [input]));
    }
    return group(t('settings.devices.sync.group'), ...rows);
  }

  #recovery(model) {
    const flow = this.#flow;
    const { canSetup, registered } = model.recovery;
    const label = registered
      ? t('settings.devices.recovery.replace')
      : t('settings.devices.recovery.setup');
    const controls = [];
    if (registered) {
      controls.push(
        button(t('settings.devices.recovery.export'), 'recovery-export'),
      );
    }
    if (canSetup && !flow) {
      controls.push(button(label, 'recovery-start'));
    }
    const overview = row(
      registered
        ? t('settings.devices.recovery.enabled')
        : t('settings.devices.recovery.none'),
      !registered && !canSetup ? [t('settings.devices.recovery.manager')] : [],
      controls,
    );
    if (!registered) overview.dataset.part = 'recovery-warning';
    const rows = [overview];
    if (flow?.step === 'show') rows.push(this.#package(flow));
    if (registered) rows.push(this.#verify());
    rows.push(this.#restore);
    return group(t('settings.devices.recovery.group'), ...rows);
  }

  #restoreForm() {
    const form = create('form', 'devices-restore');
    form.innerHTML = `
      <h4 data-t="settings.devices.restore.heading"></h4>
      <div class="devices-restore-controls">
        <input type="password" name="credential" data-key="recovery-secret"
          data-t-aria="settings.devices.restore.secret"
          data-t-placeholder="settings.devices.restore.secret"
          autocomplete="off" required />
        <input type="text" name="account" data-key="recovery-account"
          data-t-aria="settings.devices.restore.account"
          data-t-placeholder="settings.devices.restore.account"
          autocomplete="off" spellcheck="false" translate="no" />
        <button class="link-btn" type="button" data-p="choose-backup"
          data-t="settings.devices.restore.file"
          data-t-aria="settings.devices.restore.file.aria"></button>
        <input type="file" name="bundle" data-key="recovery-file"
          accept=".json,application/json" hidden />
        <button class="link-btn" type="button" data-p="review" disabled
          data-t="settings.devices.restore.review">
        </button>
      </div>
      <p class="row-note" data-p="backup-name" role="status" hidden></p>
      <fieldset class="devices-keep" hidden>
        <legend data-t="settings.devices.restore.keep"></legend>
        <p class="row-note" data-p="keep-note"></p>
        <p class="row-note" data-p="stale-note" hidden></p>
        <div class="devices-keep-list" data-p="keep-list"></div>
      </fieldset>
      <button class="link-btn devices-restore-submit" type="submit" disabled
        data-t="settings.devices.recover">
      </button>
    `;
    fill(form);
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
    form.querySelector('[data-p="keep-note"]').textContent = t(
      'settings.devices.keep.note',
    );
    stale.textContent = t('settings.devices.stale.note');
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
    close.setAttribute('aria-label', t('settings.devices.package.close'));
    close.disabled = flow.busy === true;
    header.append(
      create('strong', '', t('settings.devices.package.title')),
      close,
    );
    const reveal = button(
      this.#secretShown
        ? t('settings.devices.package.hide')
        : t('settings.devices.package.show'),
      'recovery-reveal',
    );
    reveal.dataset.key = 'recovery-reveal';
    reveal.setAttribute('aria-controls', 'profile-recovery-secret');
    reveal.setAttribute('aria-expanded', String(this.#secretShown));
    const copy = button(t('settings.devices.package.copy'), 'recovery-copy');
    copy.dataset.key = 'recovery-copy';
    const code = create('code', '', flow.package);
    code.id = 'profile-recovery-secret';
    code.dataset.p = 'package';
    code.hidden = !this.#secretShown;
    code.setAttribute('translate', 'no');
    const actions = create('div', 'watch-actions');
    actions.append(copy, reveal);
    const check = create('input');
    check.type = 'checkbox';
    check.dataset.p = 'saved';
    check.dataset.key = 'saved';
    check.setAttribute('aria-label', t('settings.devices.package.saved.aria'));
    check.checked = flow.saved === true;
    check.disabled = flow.busy === true;
    const label = create('label', 'devices-package-check');
    label.append(
      check,
      document.createTextNode(` ${t('settings.devices.package.saved')}`),
    );
    const register = button(
      t('settings.devices.package.enable'),
      'recovery-register',
    );
    register.disabled = flow.saved !== true || flow.busy === true;
    register.dataset.key = 'register';
    const footer = create('div', 'devices-package-footer');
    footer.append(label, register);
    box.append(
      header,
      create('p', 'row-note', t('settings.devices.save.note')),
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
    input.setAttribute('aria-label', t('settings.devices.verify.secret'));
    input.placeholder = t('settings.devices.verify.placeholder');
    input.setAttribute('translate', 'no');
    const check = button(t('settings.devices.verify.check'), 'recovery-verify');
    return row(t('settings.devices.verify.label'), [], [input, check]);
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
