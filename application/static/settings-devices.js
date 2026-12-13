import { element as create, emit, dateOf } from './view.js';
import { CHANGEABLE, HELD_NOTE } from './devices-view.js';
import { presetLabel } from './devices-view.js';
import { protectionBoard } from './protection-board.js';
import { describeRetry } from './transport-protection.js';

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

const REVOKED_TEXT =
  'This device keeps its downloaded data and has lost access to new data.';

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
  if (device.lastSync > 0) return `Last sync ${dateOf(device.lastSync)}`;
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

class SettingsDevices extends globalThis.HTMLElement {
  #model = null;
  #events = [];
  #drafts = [];
  #flow = null;
  #editing = '';
  #notice = null;
  #draft = '';
  #content = null;
  #pairActions = null;
  #restore = null;
  #heldDetail = null;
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

  update(model, events, drafts, flow) {
    if (this.#model?.userId !== model?.userId) {
      this.#heldDetail = null;
      this.#restore.reset();
    }
    this.#model = model;
    this.#events = events;
    this.#drafts = drafts;
    if (this.#flow?.package !== flow?.package) this.#secretShown = false;
    this.#flow = flow;
    this.paint();
  }

  set drafts(value) {
    this.#drafts = value;
    this.paint();
  }

  set heldDetail(value) {
    this.#heldDetail = value;
    this.paint();
  }

  set notice(value) {
    this.#notice = value;
    this.paint();
  }

  get isEditing() {
    return this.#editing !== '';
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
      nodes.push(this.#revoked());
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
    list.push(this.#devices(model));
    if (this.#drafts.length > 0) list.push(this.#conflicts(model));
    list.push(this.#recovery(model));
    list.push(this.#sync(model), this.#account(model));
    if (this.#events.length > 0) list.push(this.#changes());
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
          'Membership fingerprint',
          [model.head.join(' ')],
          [button('Copy', 'copy', { text })],
        ),
      );
    }
    return group('Verify account', ...rows);
  }

  #devices(model) {
    const rows = model.devices
      .filter((device) => !device.isThis)
      .map((device) => this.#device(device, model));
    if (model.transfer?.incoming) rows.push(this.#incoming(model));
    const box = create('div', 'settings-rows');
    if (rows.length === 0) {
      rows.push(
        create('p', 'linked-devices-empty', 'No other devices linked.'),
      );
    }
    box.append(...rows);
    return box;
  }

  #incoming(model) {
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
  }

  #device(device, model) {
    const role = device.isAdmin ? 'Manager' : device.presetLabel;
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

  #sync(model) {
    const { text, at } = model.sync;
    const time =
      at > 0 ? create('time', 'row-value sync-date', dateOf(at)) : null;
    if (time) time.dateTime = new Date(at).toISOString();
    const rows = [row('Synchronization', [text], time ? [time] : [])];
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
      const profile = create('div', 'segmented');
      profile.setAttribute('role', 'radiogroup');
      profile.setAttribute('aria-label', 'Device profile');
      profile.append(...controls);
      const choice = choices.length > 0 ? [profile] : [];
      rows.push(row(title, [current.note], choice));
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
        <button class="link-btn" type="button" data-p="choose-backup"
          aria-label="Choose membership backup">Choose file</button>
        <input type="file" name="bundle" data-key="recovery-file"
          accept=".json,application/json" hidden />
        <input type="password" name="credential" data-key="recovery-secret"
          aria-label="Recovery secret" placeholder="Recovery secret"
          autocomplete="off" required />
        <button class="link-btn" type="submit" disabled>Review recovery</button>
      </div>
      <p class="row-note" data-p="backup-name" role="status" hidden></p>
    `;
    const file = form.elements.namedItem('bundle');
    const secret = form.elements.namedItem('credential');
    const choose = form.querySelector('[data-p="choose-backup"]');
    const name = form.querySelector('[data-p="backup-name"]');
    const review = form.querySelector('button[type="submit"]');
    const paint = () => {
      const bundle = file.files[0];
      name.textContent = bundle?.name ?? '';
      name.hidden = !bundle;
      review.disabled = !bundle || !secret.value.trim();
    };
    choose.addEventListener('click', () => file.click());
    file.addEventListener('change', paint);
    secret.addEventListener('input', paint);
    form.addEventListener('reset', () => queueMicrotask(paint));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const bundle = file.files[0];
      const credential = secret.value.trim();
      if (!bundle || !credential) return;
      secret.value = '';
      paint();
      emit(this, 'xxii-devices-recovery-restore', { bundle, credential });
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

  #held(model) {
    const note = row('About held records', [HELD_NOTE]);
    const current = model.devices.find((item) => item.isThis);
    const rows = model.quarantine.items.flatMap((it) => {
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
      const found = row(
        `Held record from ${name || 'another device'}`,
        notes,
        controls,
      );
      const detail = this.#heldDetail;
      if (detail?.id !== id) return [found];
      return [
        found,
        row('Record details', detail.lines, [button('Hide', 'held-hide')]),
      ];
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
    if (act === 'held-hide') {
      this.heldDetail = null;
      return;
    }
    if (act === 'link-retry') {
      return void protectionBoard.retry(`failed:${device}`);
    }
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
