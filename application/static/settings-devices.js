import { element as create, emit, dateOf } from './view.js';
import { CHANGEABLE, HELD_NOTE } from './devices-view.js';
import { presetLabel, presetNote } from './devices-view.js';

const FILE_TYPES = [
  ['file', 'Files'],
  ['image', 'Images'],
  ['video', 'Videos'],
  ['audio', 'Audio'],
  ['recording', 'Recordings'],
];
const MIB = 1024 * 1024;

const LINK_NOTE =
  'Showing a device here is not a permission and not proof that it is ' +
  'up to date. Connection and sync times only say when this device last ' +
  'verified an exchange.';
const SAVE_NOTE =
  'Keep this package offline, on paper or in a password manager. Anyone ' +
  'with it can take over the account. Never send it by chat or email.';

const REVOKED_TEXT =
  'The managing device revoked it, or it lost access. It keeps the data ' +
  'it already had but cannot read new data of the account. Nothing was ' +
  'wiped.';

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

const switchOf = (id, name, checked) => {
  const input = create('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', name);
  input.dataset.id = id;
  input.checked = checked;
  return input;
};

class SettingsDevices extends globalThis.HTMLElement {
  #model = null;
  #events = [];
  #drafts = [];
  #flow = null;
  #editing = '';
  #notice = null;
  #draft = '';

  connectedCallback() {
    this.addEventListener('click', this.#click);
    this.addEventListener('change', this.#change);
    this.addEventListener('input', this.#input);
    this.addEventListener('keydown', this.#keydown);
    this.paint();
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    this.removeEventListener('change', this.#change);
    this.removeEventListener('input', this.#input);
    this.removeEventListener('keydown', this.#keydown);
  }

  set model(value) {
    this.#model = value;
    this.paint();
  }

  set events(value) {
    this.#events = value;
    this.paint();
  }

  set drafts(value) {
    this.#drafts = value;
    this.paint();
  }

  set flow(value) {
    this.#flow = value;
    this.paint();
  }

  set notice(value) {
    this.#notice = value;
    this.paint();
  }

  get isEditing() {
    return this.#editing !== '';
  }

  #focusKey() {
    const active = this.querySelector(':focus');
    return active?.dataset?.key ?? '';
  }

  paint() {
    if (!this.isConnected) return;
    const key = this.#focusKey();
    const model = this.#model;
    const nodes = [];
    if (this.#notice) nodes.push(this.#noticeBox());
    if (model?.status === 'revoked') {
      nodes.push(this.#revoked());
    } else if (model === null || model.status !== 'ready') {
      const code = model?.status ?? 'off';
      nodes.push(create('p', 'muted', unavailable[code] ?? unavailable.off));
      nodes.push(this.#pairing(false));
    } else {
      nodes.push(...this.#sections(model));
    }
    this.replaceChildren(...nodes);
    if (key) this.querySelector(`[data-key="${key}"]`)?.focus();
  }

  #revoked() {
    const box = create('div', 'danger-zone devices-revoked');
    box.dataset.part = 'revoked';
    box.setAttribute('role', 'alert');
    box.append(
      create('strong', '', 'This device is no longer a member'),
      create('p', '', REVOKED_TEXT),
      button('Start over with a new identity', 'unlink'),
    );
    return box;
  }

  #noticeBox() {
    const { text, kind } = this.#notice;
    const box = create('p', `devices-notice ${kind}`, text);
    box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    return box;
  }

  #sections(model) {
    const list = [];
    if (model.conflict) list.push(this.#conflict(model.conflict));
    if (!model.recovery.registered) list.push(this.#warning(model));
    if (this.#events.length > 0) list.push(this.#changes());
    list.push(this.#account(model), this.#devices(model));
    list.push(this.#pairing(true), this.#sync(model));
    if (this.#drafts.length > 0) list.push(this.#conflicts(model));
    list.push(this.#recovery(model));
    if (model.leaves.length > 0) list.push(this.#leaves(model));
    if (model.quarantine.items.length > 0) list.push(this.#held(model));
    if (model.can.unlink) list.push(this.#unlink());
    if (model.unlinkNote !== '') list.push(this.#unlinkNote(model));
    return list;
  }

  #conflict({ title, text }) {
    const box = create('div', 'danger-zone devices-conflict');
    box.setAttribute('role', 'alert');
    box.append(create('strong', '', title), create('p', '', text));
    return box;
  }

  #warning(model) {
    const box = create('div', 'danger-zone devices-warning');
    box.dataset.part = 'recovery-warning';
    box.append(create('p', '', model.recovery.warning));
    if (model.recovery.canSetup) {
      box.append(button('Set up recovery', 'recovery-start'));
    } else {
      box.append(create('p', 'muted', 'Ask the managing device to set it up.'));
    }
    return box;
  }

  #conflicts(model) {
    const names = new Map(model.devices.map((it) => [it.deviceId, it.label]));
    const rows = [];
    for (const { chat, versions } of this.#drafts) {
      const notes = ['Two devices changed this draft. Pick the one to keep.'];
      const items = versions.map((version, index) => {
        const who = names.get(version.device) ?? 'Another device';
        const when = stamp(version.at, '');
        const preview = version.text.slice(0, 120);
        const text = create('span', 'row-note', `${who} ${when}: ${preview}`);
        const use = button('Use this', 'draft-use', { chat, index });
        return [text, use];
      });
      const merge = button('Keep both', 'draft-merge', { chat });
      const controls = [...items.flat(), merge];
      rows.push(row(`Draft in ${chat}`, notes, controls));
    }
    const box = group('DRAFT CONFLICTS', ...rows);
    box.dataset.part = 'draft-conflicts';
    return box;
  }

  #changes() {
    const rows = this.#events.map((it) => row(it.text, [stamp(it.at, '')]));
    const box = group('RECENT CHANGES', ...rows);
    box.append(button('Dismiss', 'dismiss'));
    return box;
  }

  #account(model) {
    const rows = [
      row('Account fingerprint', model.fingerprint, [
        button('Copy full fingerprint', 'copy', { text: model.userId }),
      ]),
    ];
    if (model.head?.length > 0) {
      const text = model.head.join('').replaceAll(' ', '');
      rows.push(
        row('Membership fingerprint', model.head, [
          button('Copy membership fingerprint', 'copy', { text }),
        ]),
      );
    }
    return group('ACCOUNT', ...rows);
  }

  #devices(model) {
    const rows = model.devices.map((it) => this.#device(it, model));
    const box = group(`DEVICES (${model.count})`, ...rows);
    box.append(create('p', 'hint', LINK_NOTE));
    if (model.transfer?.incoming) box.append(this.#incoming(model));
    return box;
  }

  #incoming(model) {
    const from = model.admin?.label ?? 'The managing device';
    const text = `${from} offers to hand you the management of the account.`;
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
  }

  #device(device, model) {
    const kind = device.kind;
    const badges = [];
    if (device.isThis) badges.push('this device');
    if (device.isAdmin) badges.push('manages the account');
    const title = badges.length
      ? `${device.label} (${badges.join(', ')})`
      : device.label;
    const notes = [
      `${kind}, ${device.presetLabel}: ${presetNote(device.preset)}`,
    ];
    if (device.isRenamed) notes.push(`Registered as ${device.name}`);
    notes.push(
      `Added at step ${device.since}, history ${device.history ?? 'n/a'}`,
    );
    let link = device.isLinked
      ? 'verified link open now'
      : 'no verified link now';
    if (device.isThis) link = 'this device';
    notes.push(`Connection: ${link}`);
    const sync = device.isThis
      ? model.sync.text
      : stamp(device.lastSync, 'no verified exchange seen yet');
    notes.push(`Sync: ${sync}`);
    if (device.isLeaving) notes.push('Asked to leave this account');
    const node = row(title, notes, this.#actions(device, model));
    node.dataset.device = device.deviceId;
    return node;
  }

  #actions(device, model) {
    const id = device.deviceId;
    if (this.#editing === id) return this.#renameFields(device);
    const list = [];
    const extra = { device: id, key: `rename-${id}` };
    if (device.actions.rename) list.push(button('Rename', 'rename', extra));
    if (device.actions.permissions) list.push(this.#roles(device));
    if (device.actions.transfer) {
      list.push(button('Make manager', 'transfer', { device: id }));
    }
    if (device.actions.revoke) {
      list.push(button('Revoke', 'revoke', { device: id }));
    }
    if (model.transfer?.outgoing?.to === id) {
      list.push(button('Cancel hand-over', 'transfer-cancel'));
    }
    return list;
  }

  #roles(device) {
    const key = `role-${device.deviceId}`;
    const previous = this.querySelector(`select[data-key="${key}"]`);
    const select = create('select');
    select.dataset.device = device.deviceId;
    select.dataset.key = key;
    select.setAttribute('aria-label', `Role of ${device.label}`);
    const known = CHANGEABLE.includes(device.preset);
    if (!known) {
      const custom = create('option', '', presetLabel(device.preset));
      custom.value = '';
      custom.defaultSelected = true;
      select.append(custom);
    }
    for (const name of CHANGEABLE) {
      const option = create('option', '', presetLabel(name));
      option.value = name;
      option.defaultSelected = name === device.preset;
      select.append(option);
    }
    const priorRole = previous?.querySelector('option[selected]')?.value;
    if (previous && priorRole === select.value) select.value = previous.value;
    const apply = button('Change role', 'permissions', {
      device: device.deviceId,
    });
    const box = create('span', 'row-field');
    box.append(select, apply);
    return box;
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

  #pairing(isOn) {
    const link = button('Link a new device', 'pair', { mode: 'link' });
    const join = button('Join another device', 'pair', { mode: 'join' });
    const rows = [
      row(
        'Link a new device',
        ['Add a device to this account with a QR code, link or code'],
        [link],
      ),
      row(
        'Join another device',
        ['Use the account of a device that shows an invitation'],
        [join],
      ),
    ];
    for (const control of [link, join]) control.disabled = !isOn;
    return group('LINK DEVICES', ...rows);
  }

  #sync(model) {
    const rows = [
      row('Synchronization', [model.sync.text, stamp(model.sync.at, '')]),
    ];
    const { current, choices } = model.profile;
    if (current !== null) {
      const controls = choices.map((choice) => {
        const label = create('label', 'segment');
        const input = create('input');
        input.type = 'radio';
        input.name = 'sync-profile';
        input.dataset.act = 'profile';
        input.dataset.key = `profile-${choice.id}`;
        input.value = choice.id;
        input.disabled = !model.storage.available;
        input.checked = choice.id === current.id;
        label.append(input, create('span', '', choice.label));
        return label;
      });
      const title = choices.length > 0 ? 'Device profile' : current.label;
      rows.push(row(title, [current.note], controls));
    }
    const modes = model.storage.modes.map((it) => {
      const label = create('label', 'segment');
      const input = create('input');
      input.type = 'radio';
      input.name = 'storage-mode';
      input.dataset.act = 'storage-mode';
      input.dataset.key = `mode-${it.id}`;
      input.value = it.id;
      input.disabled = !model.storage.available;
      input.checked = it.id === model.storage.mode;
      label.append(input, create('span', '', it.label));
      return label;
    });
    const mode = create('div', 'segmented');
    mode.setAttribute('role', 'radiogroup');
    mode.setAttribute('aria-label', 'Storage mode');
    mode.append(...modes);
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
    return group('SYNC AND STORAGE', ...rows);
  }

  #recovery(model) {
    const flow = this.#flow;
    const state = model.recovery.registered
      ? 'Recovery package is registered'
      : 'No recovery package';
    const rows = [row('Recovery', [state], this.#recoveryControls(model))];
    if (flow?.step === 'show') rows.push(this.#package(flow));
    if (model.recovery.registered || flow?.step === 'done') {
      rows.push(this.#verify());
      rows.push(
        row(
          'Membership backup',
          ['Save a fresh backup when the linked device list changes.'],
          [button('Download membership', 'recovery-export')],
        ),
      );
    }
    rows.push(
      row(
        'Recover an account',
        ['Use the membership backup and offline recovery package.'],
        [button('Recover account', 'recovery-restore')],
      ),
    );
    return group('RECOVERY', ...rows);
  }

  #recoveryControls(model) {
    if (!model.recovery.canSetup) return [];
    const label = model.recovery.registered
      ? 'Create a new package'
      : 'Set up recovery';
    return [button(label, 'recovery-start')];
  }

  #package(flow) {
    const box = create('div', 'row devices-package');
    const text = create('span', 'row-text');
    const code = create('code', '', flow.package);
    code.dataset.p = 'package';
    code.tabIndex = 0;
    text.append(
      create('span', 'row-label', `Fingerprint ${flow.fingerprint}`),
      code,
      create('span', 'row-note', SAVE_NOTE),
    );
    const check = create('input');
    check.type = 'checkbox';
    check.dataset.p = 'saved';
    check.dataset.key = 'saved';
    check.setAttribute('aria-label', 'I saved the recovery package');
    check.checked = flow.saved === true;
    const label = create('label', 'row-note');
    label.append(
      check,
      document.createTextNode(' I saved the package offline'),
    );
    const register = button('Register package', 'recovery-register');
    register.disabled = flow.saved !== true;
    register.dataset.key = 'register';
    const copy = button('Copy package', 'copy', { text: flow.package });
    const cancel = button('Cancel', 'recovery-cancel');
    const field = create('span', 'row-field');
    field.append(label, copy, register, cancel);
    box.append(text, field);
    return box;
  }

  #verify() {
    const input = create('input');
    input.value = this.querySelector('[data-p="verify"]')?.value ?? '';
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.dataset.p = 'verify';
    input.dataset.key = 'verify';
    input.setAttribute('aria-label', 'Recovery package to check');
    input.placeholder = 'XXII-RC1-…';
    const check = button('Check package', 'recovery-verify');
    const note =
      'Checks that a saved copy matches the account. Nothing changes.';
    return row('Check a saved package', [note], [input, check]);
  }

  #held(model) {
    const note = row('About held records', [HELD_NOTE]);
    const current = model.devices.find((item) => item.isThis);
    const rows = model.quarantine.items.map((it) => {
      const { provenance = {}, id } = it;
      const { scope, userId } = provenance;
      const name = String(provenance.deviceId ?? '').slice(0, 8);
      const args = scope ? { id, scope } : { id };
      const controls = [
        button('Inspect', 'held-inspect', args),
        button('Discard', 'held-discard', args),
      ];
      const isDirect = scope?.startsWith('direct:') === true;
      const canReapply = isDirect
        ? userId === model.userId && current?.perms.includes('send-message')
        : model.can.isAdmin;
      if (canReapply) controls.push(button('Reapply', 'held-reapply', args));
      const notes = [`${it.size} bytes, ${provenance.code ?? 'held'}`];
      return row(`Held record from ${name}`, notes, controls);
    });
    return group('HELD RECORDS', note, ...rows);
  }

  #leaves(model) {
    const rows = model.leaves.map((item) =>
      row(
        `${item.label || item.deviceId.slice(0, 8)} asked to leave`,
        [`Signed request, ${stamp(item.time, 'time unknown')}`],
        [
          button('Revoke', 'revoke', { device: item.deviceId }),
          button('Dismiss', 'leave-dismiss', { device: item.deviceId }),
        ],
      ),
    );
    return group('REQUESTS TO LEAVE', ...rows);
  }

  #unlinkNote(model) {
    return group('THIS DEVICE', row('Unlink this device', [model.unlinkNote]));
  }

  #unlink() {
    const unlink = button('Unlink this device', 'unlink');
    return group(
      'THIS DEVICE',
      row(
        'Unlink this device',
        ['Stops using this account here; nothing is deleted anywhere'],
        [unlink],
      ),
    );
  }

  #click = ({ target }) => {
    const control = target.closest?.('[data-act]');
    if (!control || control.tagName === 'INPUT') return;
    const { act } = control.dataset;
    const device = control.dataset.device ?? '';
    if (act === 'rename') return void this.#startRename(device);
    if (act === 'rename-cancel') return void this.#stopRename();
    if (act === 'rename-save') return void this.#saveRename(device);
    if (act === 'permissions') {
      const select = this.querySelector(`select[data-device="${device}"]`);
      if (select.value === '') return;
      return void emit(this, 'xxii-devices-permissions', {
        deviceId: device,
        preset: select.value,
      });
    }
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
