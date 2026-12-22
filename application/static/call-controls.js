import { createIcon } from './icons.js';
import { t } from './locale.js';
import { Menu, dismissMenu } from './overlays.js';
import { REACTIONS } from './call-hands.js';
import { helpOf } from './call-keys.js';
import { CALL_LAYOUTS, STRIP_POSITIONS } from './call-layout.js';
import { tone } from './call-preferences.js';
import { readDevices } from './media.js';
import { placeInline } from './view.js';
import { preferences } from './preferences.js';
import { timeText } from './recording-files.js';
import { CAMERA_FIELDS, labelOf } from './record-panel.js';

const pipMissing = () => t('call.pip.missing');
const MARGIN = 8;
const micHint = () => t('call.hint.mic');
const reactHint = () => t('call.hint.react');
const cameraHint = () => t('call.hint.camera');
const CAMERA_CAPTIONS = {
  placement: 'call.picture.placement',
  cameraSize: 'call.picture.size',
  cameraShape: 'call.picture.shape',
  cameraVertical: 'call.picture.vertical',
  cameraHorizontal: 'call.picture.horizontal',
};
const SEPARATOR = { kind: 'separator' };
const STRIP_LAYOUTS = ['spotlight', 'sidebar'];
const DIALOG_LAYER = 'callDialog';
const ARROWS = { ArrowRight: 1, ArrowLeft: -1 };
const MENU_KEYS = { mic: 'mic-menu', camera: 'camera-menu' };
const TOOLBAR_TAG = 'xxii-call-toolbar';
const TOOLBAR_MENU = 'xxii-call-toolbar-menu';

const OPENERS = {
  'mic-menu': { kind: 'mic', label: 'call.controls.audio', placement: 'top' },
  'camera-menu': {
    kind: 'camera',
    label: 'call.controls.video',
    placement: 'top',
  },
  reactions: {
    kind: 'reactions',
    label: 'call.controls.reactions',
    placement: 'top',
  },
  more: { kind: 'more', label: 'call.controls.more', placement: 'top' },
  'sharing-menu': {
    kind: 'sharing',
    label: 'call.controls.sharing',
    placement: 'bottom',
  },
};

const NO_DEVICE = {
  mic: 'call.device.none.mic',
  camera: 'call.device.none.camera',
  speaker: 'call.device.none.speaker',
};

const deviceKey = (media) => {
  const lists = [media.mics, media.cameras, media.speakers];
  const names = lists.map((list) =>
    list.map(({ deviceId, label }) => [deviceId, label]),
  );
  return JSON.stringify([names, media.canSink]);
};

const pipSupported = () => {
  const api = globalThis.documentPictureInPicture;
  return typeof api?.requestWindow === 'function';
};

const createElement = (tag, className, doc = document) => {
  const element = doc.createElement(tag);
  element.className = className;
  return element;
};

const createControl = (action, icon, label, name, hint) => {
  const button = createElement('button', 'call-control');
  button.type = 'button';
  button.dataset.action = action;
  button.setAttribute('aria-label', name);
  button.title = hint;
  const text = createElement('span', 'call-label');
  text.textContent = label;
  button.append(createIcon(icon), text);
  return button;
};

const createIconButton = (action, icon, name, hint, doc = document) => {
  const button = createElement('button', 'call-icon', doc);
  button.type = 'button';
  button.dataset.action = action;
  button.setAttribute('aria-label', name);
  button.title = hint;
  button.append(createIcon(icon, doc));
  return button;
};

const createCaret = (action, name) => {
  const button = createElement('button', 'call-caret');
  button.type = 'button';
  button.dataset.action = action;
  button.title = name;
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.append(createIcon('caret'));
  return button;
};

const createSplit = (kind, icon, label, name, hint, options) => {
  const wrap = createElement('div', `call-split call-${kind}`);
  const main = createControl(kind, icon, label, name, hint);
  main.setAttribute('aria-pressed', 'true');
  wrap.append(main, createCaret(MENU_KEYS[kind], options));
  return wrap;
};

const createBadge = () => {
  const badge = createElement('span', 'call-badge hidden');
  badge.setAttribute('aria-hidden', 'true');
  return badge;
};

const createToggle = (action, icon, label, name) => {
  const button = createControl(action, icon, label, name, name);
  button.setAttribute('aria-pressed', 'false');
  button.prepend(createBadge());
  return button;
};

const createGroup = (name, ...controls) => {
  const group = createElement('div', `call-group call-${name}`);
  group.append(...controls);
  return group;
};

const createRecord = () => {
  const button = createControl(
    'record',
    'record',
    t('call.controls.record.label'),
    t('call.controls.record'),
    t('call.controls.record'),
  );
  button.classList.add('call-record-control');
  button.setAttribute('aria-pressed', 'false');
  return button;
};

const createPause = () => {
  const button = createControl(
    'record-pause',
    'pause',
    t('call.controls.pause.label'),
    t('call.controls.pause'),
    t('call.controls.pause'),
  );
  button.classList.add('call-pause-control', 'hidden');
  button.setAttribute('aria-pressed', 'false');
  return button;
};

const createMore = () => {
  const button = createControl(
    'more',
    'more',
    t('call.controls.more.label'),
    t('call.controls.more'),
    t('call.controls.more.hint'),
  );
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.classList.add('call-more');
  button.prepend(createBadge());
  return button;
};

const createReactions = () => {
  const name = t('call.controls.reactions');
  const button = createControl(
    'reactions',
    'react',
    t('call.controls.react'),
    name,
    reactHint(),
  );
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.classList.add('call-react');
  return button;
};

const createShare = () => {
  const hint = t('call.hint.share');
  const button = createControl(
    'share',
    'screen',
    t('call.controls.share.label'),
    t('call.controls.share'),
    hint,
  );
  button.setAttribute('aria-pressed', 'false');
  button.classList.add('call-share');
  return button;
};

const createLeave = () => {
  const button = createControl(
    'leave',
    'leave',
    t('call.controls.leave.label'),
    t('call.controls.leave'),
    t('call.controls.leave.hint'),
  );
  button.classList.add('call-leave');
  return button;
};

const fillToolbar = (bar) => {
  const sound = createElement('button', 'link-btn call-sound');
  sound.type = 'button';
  sound.dataset.action = 'enable-sound';
  sound.textContent = t('call.controls.sound');
  const footer = createElement('footer', 'call-controls');
  footer.setAttribute('role', 'toolbar');
  footer.setAttribute('aria-label', t('call.controls.bar'));
  const mic = createSplit(
    'mic',
    'mic',
    t('call.controls.mic.label'),
    t('call.controls.mic'),
    micHint(),
    t('call.controls.audio'),
  );
  const camera = createSplit(
    'camera',
    'camera',
    t('call.controls.camera.label'),
    t('call.controls.camera'),
    cameraHint(),
    t('call.controls.video'),
  );
  const people = createToggle(
    'people',
    'people',
    t('call.controls.people.label'),
    t('call.controls.people'),
  );
  const chat = createToggle(
    'chat',
    'chat',
    t('call.controls.chat.label'),
    t('call.controls.chat'),
  );
  footer.append(
    createGroup('left', mic, camera),
    createGroup(
      'center',
      createShare(),
      createReactions(),
      createRecord(),
      createPause(),
      createMore(),
    ),
    createGroup('right', people, chat, createLeave()),
  );
  bar.append(sound, footer);
  return footer;
};

const createSharing = () => {
  const pill = createElement('span', 'call-sharing hidden');
  const text = createElement('span', 'call-sharing-text');
  text.textContent = t('call.controls.sharing.on');
  const more = createElement('button', 'call-sharing-menu');
  more.type = 'button';
  more.dataset.action = 'sharing-menu';
  more.textContent = '⋯';
  more.title = t('call.controls.sharing');
  more.setAttribute('aria-label', t('call.controls.sharing'));
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  pill.append(text, more);
  return pill;
};

const createReactionButtons = (doc) =>
  REACTIONS.map((emoji) => {
    const button = createElement('button', '', doc);
    button.type = 'button';
    button.title = emoji;
    button.dataset.action = 'react';
    button.dataset.reaction = emoji;
    button.setAttribute('aria-label', t('call.react.emoji', { emoji }));
    button.textContent = emoji;
    return button;
  });

const deviceItems = (kind, devices, selected, noun) => {
  const real = devices.filter((device) => device.deviceId);
  if (real.length === 0) {
    return [{ action: 'none', label: t(NO_DEVICE[kind]), disabled: true }];
  }
  const isKnown = real.some(({ deviceId }) => deviceId === selected);
  const current = isKnown ? selected : '';
  const list = [{ deviceId: '', label: t('call.device.default') }, ...real];
  return list.map(({ deviceId, label }, index) => ({
    kind: 'radio',
    group: kind,
    action: `device-${kind}`,
    value: deviceId,
    label: label || t('call.device.unnamed', { noun, index }),
    checked: deviceId === current,
  }));
};

const indented = (action, label) => ({
  action,
  label,
  glyph: createElement('span', 'menu-mark'),
});

const checkbox = (action, label, checked) => ({
  kind: 'checkbox',
  action,
  label,
  checked,
});

const micItems = (stage) => {
  const { media, preferences } = stage;
  const talk = preferences.pushToTalk;
  const micName = t('call.controls.mic');
  const mics = deviceItems('mic', media.mics, media.micId, micName);
  const items = [{ kind: 'group', label: micName, items: mics }];
  if (media.canSink) {
    const speakerName = t('call.device.speaker');
    const speakers = deviceItems(
      'speaker',
      media.speakers,
      media.speakerId,
      speakerName,
    );
    speakers.push(indented('test-speaker', t('call.device.test')));
    items.push({ kind: 'group', label: speakerName, items: speakers });
  }
  const isStrong = preferences.noise === 'strong';
  items.push(
    SEPARATOR,
    checkbox('setting-noise', t('call.device.noise'), isStrong),
    checkbox('setting-pushToTalk', t('call.device.pushToTalk'), talk),
    SEPARATOR,
    indented('settings', t('call.device.audioSettings')),
  );
  return items;
};

const pictureLabel = (name, value) => {
  const label = labelOf(name, value);
  return label[0].toUpperCase() + label.slice(1);
};

const choiceLabel = (action, name, value) => {
  if (action === 'camera-picture') return pictureLabel(name, value);
  if (action === 'layout-choice') return t(`call.layout.${value}`);
  if (action === 'strip-choice') return t(`call.strip.${value}`);
  return value;
};

const radioRow = (label, name, values, current, action = `${name}-choice`) => {
  const items = values.map((value) => ({
    kind: 'radio',
    group: name,
    action,
    value,
    label: choiceLabel(action, name, value),
    checked: value === current,
    keepOpen: true,
  }));
  return { kind: 'group', label, row: true, items };
};

const cameraItems = (stage) => {
  const { media, preferences } = stage;
  const cameraName = t('call.controls.camera');
  const cameras = deviceItems(
    'camera',
    media.cameras,
    media.cameraId,
    cameraName,
  );
  const items = [{ kind: 'group', label: cameraName, items: cameras }];
  items.push(SEPARATOR);
  items.push(
    checkbox('setting-mirror', t('call.device.mirror'), preferences.mirror),
  );
  if (stage.phone?.matches) {
    items.push(indented('switch-camera', t('call.device.switch')));
  }
  items.push(SEPARATOR);
  const picture = stage.cameraPicture;
  for (const { name, values } of CAMERA_FIELDS) {
    const label = t(CAMERA_CAPTIONS[name]);
    items.push(radioRow(label, name, values, picture[name], 'camera-picture'));
  }
  items.push(SEPARATOR, indented('settings', t('call.device.videoSettings')));
  return items;
};

const reactionItems = (stage) => [
  checkbox('hand', t('call.react.raise'), stage.isHandRaised()),
];

const createKeys = () => {
  const keys = createElement('dl', 'call-keys');
  for (const row of helpOf()) {
    const name = document.createElement('dt');
    const key = document.createElement('kbd');
    key.setAttribute('translate', 'no');
    key.textContent = row.keys;
    name.append(key);
    const text = document.createElement('dd');
    text.textContent = row.label;
    keys.append(name, text);
  }
  return keys;
};

const group = (label, items) => ({ kind: 'group', label, items });

const option = (action, label, icon) => ({
  action,
  label,
  glyph: createIcon(icon),
});

const hasScreen = (media) => media.screenShared && Boolean(media.screenTrack);

const recordText = (recording) => {
  const recorder = recording?.recorder;
  if (!recorder) return t('call.record.idle');
  const time = timeText(recorder.activeMs);
  const isPaused = recorder.state === 'paused';
  const key = isPaused ? 'call.record.paused' : 'call.record.active';
  return t(key, { time });
};

const peopleText = (stage) => {
  const waiting = stage.isAdmin ? stage.lobby.length : 0;
  const count = stage.people.length;
  if (waiting > 0) return t('call.people.menu.waiting', { count, waiting });
  return t('call.people.menu', { count });
};

const unreadOf = (stage) => stage.hooks.unread?.(stage.chat) ?? 0;

const chatText = (stage) => {
  const unread = unreadOf(stage);
  return unread > 0
    ? t('call.chat.menu', { count: unread })
    : t('call.controls.chat');
};

const copyItems = (stage) => {
  const canCopy = stage.isAdmin && stage.kind !== 'direct';
  return canCopy ? [option('copy-link', t('call.more.copy'), 'link')] : [];
};

const phoneItems = (stage) => {
  const { media } = stage;
  const items = [];
  if (media.canScreen) {
    const label = hasScreen(media)
      ? t('call.more.stopShare')
      : t('call.more.share');
    const share = option('share', label, 'screen');
    if (media.screenPending) share.disabled = true;
    items.push(share);
  }
  items.push(
    option('record', recordText(stage.recording), 'record'),
    option('people', peopleText(stage), 'people'),
    option('chat', chatText(stage), 'chat'),
    ...copyItems(stage),
  );
  return items;
};

const viewItems = (stage) => {
  const items = [];
  if (!stage.phone?.matches) {
    items.push(
      radioRow(t('call.layout'), 'layout', CALL_LAYOUTS, stage.layout),
    );
    if (STRIP_LAYOUTS.includes(stage.layout)) {
      const row = radioRow(
        t('call.strip'),
        'strip',
        STRIP_POSITIONS,
        stage.strip,
      );
      items.push(row);
    }
  } else if (stage.layout === 'picture') {
    items.push(
      radioRow(t('call.layout'), 'layout', ['auto', 'picture'], stage.layout),
    );
  }
  items.push(
    checkbox('hide-self', t('call.view.hideSelf'), stage.hideSelf),
    checkbox('hide-no-video', t('call.view.hideNoVideo'), stage.hideNoVideo),
    checkbox('stats-overlay', t('call.view.stats'), stage.statsAll),
    option('fullscreen', t('call.view.fullscreen'), 'expand'),
  );
  const pip = option('pip', t('call.view.pip'), 'pip');
  const missing = { disabled: true, reason: pipMissing() };
  items.push(pipSupported() ? pip : Object.assign(pip, missing));
  return items;
};

const programItems = (stage) => {
  const items = [
    option('record-panel', t('call.recording.options'), 'record'),
    option('recordings', t('call.program.recordings'), 'recordings'),
  ];
  if (stage.studio) {
    items.push(option('studio', t('call.program.studio'), 'studio'));
  }
  if (stage.streaming?.isActive) {
    items.push(indented('stop-live', t('call.program.stopLive')));
  }
  return items;
};

const callItems = (stage, isPhone) => {
  const items = isPhone ? [] : copyItems(stage);
  if (!stage.session?.betweenNodes) {
    items.push(option('handoff', t('call.more.handoff'), 'devices'));
  }
  items.push(
    option('shortcuts', t('call.more.shortcuts'), 'keyboard'),
    option('settings', t('call.more.settings'), 'settings'),
  );
  return items;
};

const moreItems = (stage) => {
  const isPhone = stage.phone?.matches === true;
  const groups = [];
  if (isPhone) groups.push(group(t('call.more.group.call'), phoneItems(stage)));
  groups.push(group(t('call.more.group.view'), viewItems(stage)));
  groups.push(group(t('call.more.group.program'), programItems(stage)));
  const lastLabel = isPhone
    ? t('call.more.group.settings')
    : t('call.more.group.call');
  const last = group(lastLabel, callItems(stage, isPhone));
  groups.push(last);
  const items = [];
  for (const entry of groups) {
    if (items.length > 0) items.push(SEPARATOR);
    items.push(entry);
  }
  return items;
};

const sharingItems = (stage) => [
  checkbox('screen-motion', t('call.share.motion'), stage.media.screenMotion),
  { action: 'stop-screen', label: t('call.more.stopShare') },
];

const ITEMS = {
  mic: micItems,
  camera: cameraItems,
  reactions: reactionItems,
  more: moreItems,
  sharing: sharingItems,
};

const CHOICES = {
  'camera-picture': (stage, entry) =>
    stage.setCameraPicture(entry.group, entry.value),
  'device-mic': (stage, entry) => stage.media?.setMic(entry.value),
  'device-camera': (stage, entry) => stage.media?.setCamera(entry.value),
  'device-speaker': (stage, entry) => stage.media?.setSpeaker(entry.value),
  'test-speaker': () => tone(readDevices(preferences).speaker),
  'layout-choice': (stage, entry) => {
    stage.setLayout(entry.value);
    stage.controls.reopen();
  },
  'strip-choice': (stage, entry) => {
    stage.setStrip(entry.value);
  },
  'setting-noise': (stage, entry) => {
    const value = entry.checked ? 'strong' : 'standard';
    stage.hooks.preferences.set('noise', value);
  },
  'setting-pushToTalk': (stage, entry) => {
    stage.hooks.preferences.set('pushToTalk', entry.checked);
  },
  'setting-mirror': (stage, entry) => {
    stage.hooks.preferences.set('mirror', entry.checked);
  },
  react: (stage, entry) => stage.react(entry.reaction),
  none: () => undefined,
};

const createLeaveDialog = () => {
  const dialog = createElement('dialog', 'call-leave-dialog');
  dialog.setAttribute('aria-label', t('call.leave.title'));
  const title = createElement('p', 'call-leave-title');
  title.textContent = t('call.leave.title');
  const actions = createElement('div', 'call-leave-actions');
  const make = (value, label, className) => {
    const button = createElement('button', `link-btn ${className}`);
    button.type = 'button';
    button.value = value;
    button.textContent = label;
    button.dataset.choice = value;
    return button;
  };
  actions.append(
    make('leave', t('call.leave.now'), 'call-leave-now'),
    make('end', t('call.leave.end'), 'call-leave-end'),
    make('cancel', t('call.leave.cancel'), 'call-leave-cancel'),
  );
  dialog.append(title, actions);
  return dialog;
};

const createKeysDialog = () => {
  const dialog = createElement('dialog', 'call-keys-dialog');
  dialog.setAttribute('aria-label', t('call.keys.title'));
  const title = createElement('p', 'call-keys-title');
  title.textContent = t('call.keys.title');
  const actions = createElement('div', 'call-keys-actions');
  const make = (value, label) => {
    const button = createElement('button', 'link-btn');
    button.type = 'button';
    button.value = value;
    button.textContent = label;
    button.dataset.choice = value;
    return button;
  };
  actions.append(
    make('all', t('call.keys.all')),
    make('close', t('call.keys.close')),
  );
  dialog.append(title, createKeys(), actions);
  return dialog;
};

const placeDialog = (dialog, trigger) => {
  const rect = trigger.getBoundingClientRect();
  const width = dialog.offsetWidth;
  const height = dialog.offsetHeight;
  const room = window.innerWidth - width - MARGIN;
  const rtl = dialog.ownerDocument.documentElement.dir === 'rtl';
  const start = rtl ? window.innerWidth - rect.left : rect.right - width;
  const left = Math.max(MARGIN, Math.min(start, room));
  const top = Math.max(MARGIN, rect.top - height - MARGIN);
  placeInline(dialog, left);
  dialog.style.top = `${Math.round(top)}px`;
};

const setIcon = (button, name) => {
  const current = button.querySelector('svg');
  if (current?.dataset.icon === name) return;
  current.replaceWith(createIcon(name, button.ownerDocument));
};

const paintSplit = (wrap, isOn, icons) => {
  const main = wrap.querySelector('.call-control');
  wrap.classList.toggle('off', !isOn);
  main.setAttribute('aria-pressed', `${isOn}`);
  setIcon(main, isOn ? icons[0] : icons[1]);
};

const DEVICE_ICONS = {
  mic: ['mic', 'mic-off'],
  camera: ['camera', 'camera-off'],
};

const paintIconToggle = (button, isOn, icons, isMissing) => {
  button.classList.toggle('off', !isOn);
  button.classList.toggle('warn', isMissing);
  button.setAttribute('aria-pressed', `${isOn}`);
  setIcon(button, isOn ? icons[0] : icons[1]);
};

const paintDeviceToggles = (mic, camera, media) => {
  if (!mic || !camera) return;
  paintIconToggle(mic, media.micOn, DEVICE_ICONS.mic, media.micMissing);
  paintIconToggle(
    camera,
    media.cameraOn,
    DEVICE_ICONS.camera,
    media.cameraMissing,
  );
};

const paintReaction = (button, isRaised) => {
  const name = isRaised
    ? t('call.controls.reactions.raised')
    : t('call.controls.reactions');
  button.classList.toggle('raised', isRaised);
  button.setAttribute('aria-label', name);
  const label = button.querySelector('.call-label');
  if (label) {
    label.textContent = isRaised
      ? t('call.controls.hand')
      : t('call.controls.react');
  }
  setIcon(button, isRaised ? 'hand' : 'react');
};

const paintPanel = (button, isShown, count, name) => {
  button.setAttribute('aria-pressed', `${isShown}`);
  button.classList.toggle('open', isShown);
  const badge = button.querySelector('.call-badge');
  badge.textContent = count;
  badge.classList.toggle('hidden', count === '');
  button.title = name;
};

const paintCapture = (root, media) => {
  const mic = root.querySelector('.call-mic');
  const camera = root.querySelector('.call-camera');
  paintSplit(mic, media.micOn, DEVICE_ICONS.mic);
  paintSplit(camera, media.cameraOn, DEVICE_ICONS.camera);
  mic.classList.toggle('warn', media.micMissing);
  camera.classList.toggle('warn', media.cameraMissing);
  const micNote = media.micMissing ? t('call.device.missing.mic') : '';
  const cameraNote = media.cameraMissing ? t('call.device.missing.camera') : '';
  mic.querySelector('.call-control').title = micHint() + micNote;
  camera.querySelector('.call-control').title = cameraHint() + cameraNote;
};

const isCaptureBar = (root) =>
  root.closest('.call-bar')?.dataset.mode === 'capture';

const paintShare = (root, media, isPhone) => {
  const button = root.querySelector('.call-share');
  const hideOnPhone = isPhone && !isCaptureBar(root);
  button.classList.toggle('hidden', !media.canScreen || hideOnPhone);
  const isOn = hasScreen(media);
  button.classList.toggle('active', isOn);
  button.setAttribute('aria-pressed', `${isOn}`);
  button.disabled = media.screenPending;
  button.querySelector('.call-label').textContent = isOn
    ? t('call.controls.stop')
    : t('call.controls.share.label');
  setIcon(button, isOn ? 'screen-off' : 'screen');
};

const paintMore = (root, count) => {
  const more = root.querySelector('.call-more');
  const badge = more.querySelector('.call-badge');
  badge.textContent = count > 0 ? `${count}` : '';
  badge.classList.toggle('hidden', count === 0);
  more.classList.toggle('alert', count > 0);
  const name =
    count > 0
      ? t('call.controls.more.new', { count })
      : t('call.controls.more');
  more.setAttribute('aria-label', name);
};

const PHONE_HIDDEN = [
  '.call-record-control',
  '[data-action="people"]',
  '[data-action="chat"]',
];

const paintPhone = (root, isPhone) => {
  const isCapture = isCaptureBar(root);
  for (const selector of PHONE_HIDDEN) {
    const button = root.querySelector(selector);
    const isRecord = selector === '.call-record-control';
    const hidden = isPhone || (isCapture && !isRecord);
    button.classList.toggle('hidden', hidden);
  }
};

const createToolbar = () => {
  const registry = globalThis.customElements;
  const Registered = registry.get(TOOLBAR_TAG);
  if (Registered) return new Registered();

  class CallToolbar extends globalThis.HTMLElement {
    #footer = null;

    get footer() {
      if (!this.#footer) {
        this.className = 'call-bar';
        this.#footer = fillToolbar(this);
      }
      return this.#footer;
    }

    connectedCallback() {
      if (!this.isConnected) return;
      const { footer } = this;
      footer.addEventListener('keydown', this.#onKey);
      footer.addEventListener('focusin', this.#onFocus);
      this.syncStops();
    }

    disconnectedCallback() {
      this.#footer?.removeEventListener('keydown', this.#onKey);
      this.#footer?.removeEventListener('focusin', this.#onFocus);
    }

    #stops() {
      const buttons = Array.from(this.footer.querySelectorAll('button'));
      const isUsable = (button) =>
        !button.disabled && !button.closest('.hidden, [hidden]');
      return buttons.filter(isUsable);
    }

    syncStops() {
      const { footer } = this;
      const stops = this.#stops();
      const active = footer.querySelector('button[tabindex="0"]');
      const keep = stops.includes(active) ? active : stops[0];
      for (const button of footer.querySelectorAll('button')) {
        button.tabIndex = button === keep ? 0 : -1;
      }
    }

    #onFocus = (event) => {
      const target = event.target.closest('button');
      if (!target) return;
      for (const button of this.footer.querySelectorAll('button')) {
        button.tabIndex = button === target ? 0 : -1;
      }
    };

    #onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target.closest('button');
      const { key } = event;
      if (key === 'ArrowUp' && target?.dataset.action in MENU_KEYS) {
        event.preventDefault();
        const detail = {
          action: MENU_KEYS[target.dataset.action],
          trigger: target.nextElementSibling,
        };
        this.dispatchEvent(
          new globalThis.CustomEvent(TOOLBAR_MENU, {
            detail,
            bubbles: true,
            composed: true,
          }),
        );
        return;
      }
      const step = ARROWS[key];
      const isEdge = key === 'Home' || key === 'End';
      if (!step && !isEdge) return;
      const stops = this.#stops();
      const index = stops.indexOf(target);
      if (index === -1) return;
      event.preventDefault();
      const edge = key === 'Home' ? 0 : stops.length - 1;
      const next = step ? (index + step + stops.length) % stops.length : edge;
      stops[next].focus();
    };

    focusMore() {
      this.querySelector('.call-more')?.focus();
    }

    setMode(mode) {
      this.dataset.mode = mode;
      const isCapture = mode === 'capture';
      const footer = this.querySelector('.call-controls');
      const label = isCapture
        ? t('call.controls.bar.recording')
        : t('call.controls.bar');
      footer?.setAttribute('aria-label', label);
      this.querySelector('.call-sound')?.classList.toggle('hidden', isCapture);
      const hidden = [
        '.call-react',
        '[data-action="people"]',
        '[data-action="chat"]',
        '.call-more',
        '.call-leave',
      ];
      for (const selector of hidden) {
        this.querySelector(selector).classList.toggle('hidden', isCapture);
      }
    }

    setSoundBlocked(blocked) {
      const button = this.querySelector('.call-sound');
      button?.classList.toggle('hidden', !blocked);
    }

    paintMedia(media, isPhone, isRaised) {
      const { footer } = this;
      paintCapture(footer, media);
      paintShare(footer, media, isPhone);
      paintPhone(footer, isPhone);
      paintReaction(footer.querySelector('.call-react'), isRaised);
    }

    paintPanels({ isPhone, waiting, peopleCount, isPeople, isChat, unread }) {
      const { footer } = this;
      const people = footer.querySelector('[data-action="people"]');
      const chat = footer.querySelector('[data-action="chat"]');
      paintPanel(people, isPeople, `${peopleCount}`, t('call.controls.people'));
      const peopleName =
        waiting > 0
          ? t('call.controls.people.waiting', { count: waiting })
          : t('call.controls.people');
      people.setAttribute('aria-label', peopleName);
      people.classList.toggle('alert', waiting > 0);
      const count = unread > 0 ? `${unread}` : '';
      paintPanel(chat, isChat, count, t('call.controls.chat'));
      const chatName =
        unread > 0
          ? t('call.controls.chat.unread', { count: unread })
          : t('call.controls.chat');
      chat.setAttribute('aria-label', chatName);
      paintMore(footer, isPhone ? waiting + unread : 0);
    }
  }

  registry.define(TOOLBAR_TAG, CallToolbar);
  return new CallToolbar();
};

class CallControls {
  #stage = null;
  #toolbar = null;
  #sharing = null;
  #menu = null;
  #pip = null;
  #active = null;
  #trigger = null;
  #kind = '';
  #key = '';
  #dialog = null;

  constructor(stage) {
    this.#stage = stage;
    const element = createElement('div', 'menu call-bar-menu hidden');
    const hooks = stage.hooks;
    const layers = {
      push: (name) => hooks.pushLayer?.(name),
      pop: (name) => hooks.popLayer?.(name),
    };
    const backdrop = document.getElementById('backdrop');
    this.element = element;
    this.#menu = new Menu(element, { backdrop, layers });
    this.#active = this.#menu;
    document.body.append(element);
  }

  get menu() {
    return this.#menu;
  }

  attachSharing(pill) {
    this.#sharing = pill;
  }

  focusMore() {
    this.#toolbar?.focusMore();
  }

  setSoundBlocked(blocked) {
    this.#toolbar?.setSoundBlocked(blocked);
  }

  setStatsPressed(pressed) {
    const button = this.element.querySelector('[data-action="stats-overlay"]');
    button?.setAttribute('aria-pressed', `${pressed}`);
  }

  create() {
    this.#toolbar?.removeEventListener(TOOLBAR_MENU, this.#onToolbarMenu);
    const toolbar = createToolbar();
    this.#toolbar = toolbar;
    toolbar.addEventListener(TOOLBAR_MENU, this.#onToolbarMenu);
    toolbar.syncStops();
    return toolbar;
  }

  #onToolbarMenu = ({ detail }) => {
    this.open(detail.action, detail.trigger, { keyboard: true });
  };

  attachPip(doc) {
    const element = createElement('div', 'menu pip-menu hidden', doc);
    doc.body.append(element);
    this.#pip = new Menu(element, {});
  }

  detachPip() {
    this.#pip?.close();
    this.#pip = null;
    this.#active = this.#menu;
  }

  handle(button) {
    const { action } = button.dataset;
    const opener = OPENERS[action];
    if (action === 'leave') return this.askLeave(button);
    if (!opener) {
      if (this.#toolbar?.footer.contains(button)) dismissMenu('pointer');
      return false;
    }
    const isOwn = this.#active.isOpen && this.#trigger === button;
    if (isOwn) this.#active.close();
    else this.open(action, button);
    return true;
  }

  open(action, trigger, options = {}) {
    const stage = this.#stage;
    const { kind, label: labelKey, placement } = OPENERS[action];
    const label = t(labelKey);
    if (!stage.media) return;
    const doc = trigger.ownerDocument;
    const menu = doc === document ? this.#menu : this.#pip;
    if (!menu) return;
    const items = ITEMS[kind](stage);
    const anchor = trigger.closest('.call-split') ?? trigger;
    const reactions =
      kind === 'reactions' ? () => createReactionButtons(doc) : null;
    this.#active = menu;
    this.#kind = kind;
    this.#trigger = trigger;
    this.#key = deviceKey(stage.media);
    if (menu === this.#menu) {
      const parent = document.fullscreenElement ?? document.body;
      parent.append(this.element);
    }
    menu.open({
      id: kind,
      items,
      anchor,
      placement,
      trigger,
      label,
      reactions,
      select: (entry, button, event) => this.#choose(entry, event),
      close: () => this.#forget(),
      ...options,
    });
  }

  reopen() {
    const trigger = this.#trigger;
    const menu = this.#active;
    if (!trigger || !menu.isOpen) return;
    const keyboard = menu.hasFocusedItem;
    const action = Object.keys(OPENERS).find(
      (name) => OPENERS[name].kind === this.#kind,
    );
    this.open(action, trigger, { keyboard });
  }

  refresh() {
    const kind = this.#kind;
    const isDevice = kind === 'mic' || kind === 'camera';
    if (!this.#active.isOpen || !isDevice) return;
    if (deviceKey(this.#stage.media) === this.#key) return;
    this.reopen();
  }

  stop() {
    this.#toolbar?.removeEventListener(TOOLBAR_MENU, this.#onToolbarMenu);
    this.#toolbar = null;
    this.#menu.close();
    this.#pip?.close();
    const dialog = this.#dialog;
    this.#dialog = null;
    dialog?.close();
    this.element.remove();
  }

  showShortcuts() {
    if (this.#dialog) return;
    dismissMenu('pointer');
    const dialog = createKeysDialog();
    const decide = (value) => {
      if (value === 'all') this.#stage.hooks.shortcuts?.();
    };
    const focus = () => dialog.querySelector('[data-choice="close"]').focus();
    this.#present(dialog, decide, focus);
  }

  #forget() {
    this.#kind = '';
    this.#key = '';
  }

  #choose(entry, event) {
    event.stopPropagation();
    const stage = this.#stage;
    const choice = CHOICES[entry.action];
    const result = choice ? choice(stage, entry) : stage.onAction(entry.action);
    if (result?.catch) result.catch((error) => stage.hooks.fail(error));
    if (entry.action === 'hand') this.#active.close();
  }

  #present(dialog, decide, onShown) {
    this.#dialog = dialog;
    const { hooks } = this.#stage;
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      dialog.close('cancel');
    });
    dialog.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-choice]');
      if (choice) dialog.close(choice.dataset.choice);
      else if (event.target === dialog) dialog.close('cancel');
    });
    dialog.addEventListener('close', () => {
      hooks.popLayer?.(DIALOG_LAYER);
      this.#dialog = null;
      dialog.remove();
      decide(dialog.returnValue);
    });
    const show = () => {
      if (this.#dialog !== dialog) return;
      document.body.append(dialog);
      dialog.showModal();
      hooks.pushLayer?.(DIALOG_LAYER);
      onShown();
    };
    if (hooks.afterPop) hooks.afterPop(show);
    else show();
  }

  closeDialog() {
    this.#dialog?.close('cancel');
  }

  askLeave(button) {
    const stage = this.#stage;
    const isNeeded = stage.isAdmin && stage.inCall;
    if (!isNeeded || button.ownerDocument !== document) return false;
    dismissMenu('pointer');
    if (this.#dialog) return true;
    const dialog = createLeaveDialog();
    const place = () => {
      placeDialog(dialog, button);
      dialog.querySelector('.call-leave-now').focus();
    };
    this.#present(dialog, (value) => this.#decide(value), place);
    return true;
  }

  #decide(choice) {
    const stage = this.#stage;
    const leave = choice === 'leave' ? stage.leave() : null;
    const end = choice === 'end' ? stage.endEveryone() : null;
    const result = leave ?? end;
    if (result?.catch) result.catch((error) => stage.hooks.fail(error));
  }

  paint() {
    const toolbar = this.#toolbar;
    const media = this.#stage.media;
    if (!toolbar || !media) return;
    const isPhone = this.#stage.phone?.matches === true;
    toolbar.paintMedia(media, isPhone, this.#stage.isHandRaised());
    this.#paintPanels(isPhone);
    this.#paintSharing(media);
    toolbar.syncStops();
    this.refresh();
  }

  #paintPanels(isPhone = this.#stage.phone?.matches === true) {
    const stage = this.#stage;
    const waiting = stage.isAdmin ? stage.lobby.length : 0;
    const isPeople = stage.isPanelShown('people');
    const isChat = stage.isPanelShown('chat');
    const unread = isChat ? 0 : unreadOf(stage);
    this.#toolbar.paintPanels({
      isPhone,
      waiting,
      peopleCount: stage.people.length,
      isPeople,
      isChat,
      unread,
    });
    stage.paintTabs?.();
  }

  #paintSharing(media) {
    const pill = this.#sharing;
    if (!pill) return;
    const isOn = hasScreen(media);
    pill.classList.toggle('hidden', !isOn);
    if (!isOn && this.#kind === 'sharing') this.#active.close();
  }

  paintCounts() {
    if (!this.#toolbar || !this.#stage.media) return;
    this.#paintPanels();
  }
}

export { CallControls, createSharing, createIconButton, pipSupported };
export { paintDeviceToggles, paintReaction, pipMissing };
export { micHint, cameraHint, reactHint };
