import { OPTIONS, targetLabel, segmentLabel } from './call-settings.js';
import { TITLE_LIMIT } from './call-settings.js';
import { canSink } from './media.js';
import { emit, optionOf } from './view.js';
import { createRow, createSwitch, createSelect } from './settings-rows.js';
import { createSegments, createInput, createSaved } from './settings-rows.js';

const labels = {
  joinMicOff: 'Join with mic off',
  joinCameraOff: 'Join with camera off',
  mirror: 'Mirror camera',
  noise: 'Noise suppression',
  pushToTalk: 'Push-to-talk',
  autoLower: 'Auto-lower raised hand when speaking',
  title: 'Title for lower thirds',
  recordingLayout: 'Layout',
  recordingAudio: 'Audio mode',
  recordingQuality: 'Quality',
  recordingTarget: 'Save recordings to',
  recordingSegment: 'Part length',
};

const notes = {
  joinMicOff: 'Start every call with the microphone muted',
  joinCameraOff: 'Start every call with the camera off',
  mirror: 'Flip your own camera picture, others see it as it is',
  noise: 'How hard the browser filters background noise',
  pushToTalk: 'Hold Space to talk while muted',
  autoLower: 'Lower the raised hand when you start speaking',
  title: 'Shown under your name in studio banners and recordings',
  recordingLayout: 'Picture of the recording',
  recordingAudio: 'Which voices go into the recording',
  recordingQuality: 'Resolution and frame rate',
  recordingTarget: 'Where finished recordings are written',
  recordingSegment: 'A folder recording is saved in parts this long',
};

const deviceNames = {
  mic: 'Microphone',
  camera: 'Camera',
  speaker: 'Speaker',
};

const GROUPS = {
  profile: ['title'],
  audio: ['mic', 'level', 'speaker', 'noise', 'pushToTalk'],
  video: ['camera', 'mirror'],
  joining: ['joinMicOff', 'joinCameraOff'],
  hands: ['autoLower'],
  recording: [
    'recordingLayout',
    'recordingAudio',
    'recordingQuality',
    'recordingTarget',
    'folder',
    'recordingSegment',
  ],
};

const valueLabels = {
  recordingTarget: targetLabel,
  recordingSegment: segmentLabel,
};

const fillDevice = (select, devices, selected, noun) => {
  if (!select) return;
  const options = [{ deviceId: '', label: 'default' }];
  options.push(...devices.filter((device) => device.deviceId));
  select.replaceChildren(
    ...options.map(({ deviceId, label }, index) =>
      optionOf(deviceId, label || `${noun} ${index}`),
    ),
  );
  select.value = options.some((item) => item.deviceId === selected)
    ? selected
    : '';
};

const syncFields = (root, settings) => {
  for (const control of root.querySelectorAll('[data-setting]')) {
    const value = settings[control.dataset.setting];
    if (control.type === 'checkbox') {
      control.checked = value;
    } else if (control.type === 'radio') {
      control.checked = control.value === value;
    } else {
      control.value = value;
    }
  }
};

const createFolderButton = () => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'record-folder link-btn';
  button.textContent = 'choose folder';
  return button;
};

const createAllow = () => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'allow-devices link-btn';
  button.textContent = 'allow';
  button.hidden = true;
  return button;
};

const createDeviceRow = (name) => {
  const select = document.createElement('select');
  select.dataset.device = name;
  const hasAccess = name === 'mic' || name === 'camera';
  const allow = hasAccess ? createAllow() : null;
  const row = createRow(deviceNames[name], '', select, allow);
  if (name !== 'camera') return row;
  const video = document.createElement('video');
  video.className = 'device-preview';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-label', 'Camera preview');
  row.insertBefore(video, row.lastChild);
  return row;
};

const createLevelRow = () => {
  const meter = document.createElement('div');
  meter.className = 'settings-meter';
  meter.setAttribute('role', 'meter');
  meter.setAttribute('aria-label', 'Microphone level');
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', '100');
  meter.setAttribute('aria-valuenow', '0');
  const bar = document.createElement('div');
  bar.className = 'level-bar';
  meter.append(bar);
  const row = createRow('Level', '', meter);
  row.classList.add('meter-row');
  return row;
};

const fillAccess = (select, text) => {
  select.replaceChildren(optionOf('', text));
  select.value = '';
  select.disabled = true;
};

const createSettingRow = (name) => {
  const choices = OPTIONS[name];
  const caption = labels[name];
  const note = notes[name];
  if (name === 'noise') return createSegments(caption, note, name, choices);
  if (name === 'title') {
    const control = createInput(name, TITLE_LIMIT, 'e.g. Producer');
    return createRow(caption, note, control, createSaved());
  }
  if (!choices) return createRow(caption, note, createSwitch(name));
  const control = createSelect(name, choices, valueLabels[name]);
  return createRow(caption, note, control);
};

const createSpeakerRow = () => {
  const select = document.createElement('select');
  select.dataset.device = 'speaker';
  const test = document.createElement('button');
  test.type = 'button';
  test.className = 'test-speaker link-btn';
  test.textContent = 'test speaker';
  const row = createRow(deviceNames.speaker, '', select, test);
  row.hidden = !canSink();
  return row;
};

const createField = (name) => {
  if (name === 'speaker') return createSpeakerRow();
  if (name === 'level') return createLevelRow();
  if (name === 'folder') {
    const note = 'Used when saving to a folder';
    return createRow('Folder', note, createFolderButton());
  }
  if (deviceNames[name]) return createDeviceRow(name);
  return createSettingRow(name);
};

const mountCallFields = (host, groups) => {
  for (const group of groups) {
    const box = host.querySelector(`[data-group="${group}"]`);
    box.append(...GROUPS[group].map(createField));
  }
};

const callFieldChange = (host, control) => {
  const { setting, device } = control.dataset;
  const { type, checked, value } = control;
  if (device) emit(host, 'xxii-device-change', { device, value });
  if (!setting || (type === 'radio' && !checked)) return;
  const saved = type === 'checkbox' ? checked : value;
  const next = setting === 'recordingSegment' ? Number(saved) : saved;
  emit(host, 'xxii-call-setting', { name: setting, value: next });
};

export { mountCallFields, callFieldChange, syncFields, fillDevice, fillAccess };
