import { OPTIONS } from './call-settings.js';
import { TITLE_LIMIT } from './call-settings.js';
import { canSink } from './media.js';
import { emit, optionOf } from './view.js';
import { createRow, createSwitch, createSelect } from './settings-rows.js';
import { createSegments, createInput, createSaved } from './settings-rows.js';
import { createCaption } from './settings-rows.js';

const labels = {
  joinMicOff: 'Join with mic off',
  joinCameraOff: 'Join with camera off',
  mirror: 'Mirror camera',
  noise: 'Noise suppression',
  pushToTalk: 'Push-to-talk',
  autoLower: 'Auto-lower raised hand when speaking',
  title: 'Title',
  recordingLayout: 'Layout',
  recordingAudio: 'Audio mode',
  recordingQuality: 'Quality',
  recordingCamera: 'Camera',
  recordingMic: 'Mic',
  recordingScreen: 'Screen or window',
  recordingScreenAudio: 'Screen audio',
};

const notes = {
  mirror: 'Flip your own camera picture, others see it as it is',
  noise: 'How hard the browser filters background noise',
  pushToTalk: 'Hold Space to talk while muted',
};

const deviceNames = {
  mic: 'Microphone',
  camera: 'Camera',
  speaker: 'Speaker',
};

const BUTTON_GROUPS = new Set(['recordingLayout', 'recordingAudio']);

const QUALITIES = [
  { resolution: '720p', rate: '30', value: '720p30' },
  { resolution: '1080p', rate: '30', value: '1080p30' },
  { resolution: '1080p', rate: '60', value: '1080p60' },
];

const RESOLUTIONS = ['720p', '1080p'];

const GROUPS = {
  profile: ['title'],
  audio: ['mic', 'speaker', 'noise', 'pushToTalk'],
  video: ['camera', 'mirror'],
  joining: ['joinMicOff', 'joinCameraOff'],
  hands: ['autoLower'],
  recording: [
    'recordingCamera',
    'recordingMic',
    'recordingScreen',
    'recordingScreenAudio',
    'recordingLayout',
    'recordingAudio',
    'recordingQuality',
  ],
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

const ratesOf = (resolution) =>
  QUALITIES.filter((item) => item.resolution === resolution).map(
    (item) => item.rate,
  );

const partsOf = (value) =>
  QUALITIES.find((item) => item.value === value) ?? QUALITIES[1];

const qualityValue = (resolution, rate) => {
  const match = QUALITIES.find(
    (item) => item.resolution === resolution && item.rate === rate,
  );
  if (match) return match.value;
  const fallback = QUALITIES.find((item) => item.resolution === resolution);
  return fallback.value;
};

const fillRates = (select, resolution, rate) => {
  const rates = ratesOf(resolution);
  const chosen = rates.includes(rate) ? rate : rates[0];
  const options = rates.map((item) => optionOf(item, `${item} fps`));
  select.replaceChildren(...options);
  select.value = chosen;
  return chosen;
};

const applyQuality = (row, value) => {
  const resolution = row.querySelector('[data-quality="resolution"]');
  const rate = row.querySelector('[data-quality="rate"]');
  const parts = partsOf(value);
  resolution.value = parts.resolution;
  fillRates(rate, parts.resolution, parts.rate);
};

const syncQuality = (root, value) => {
  const row = root.querySelector('.quality-row');
  if (row) applyQuality(row, value);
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
  syncQuality(root, settings.recordingQuality);
};

const createAllow = () => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'allow-devices link-btn';
  button.textContent = 'allow';
  button.hidden = true;
  return button;
};

const createLevel = () => {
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
  return meter;
};

const createDeviceRow = (name) => {
  const select = document.createElement('select');
  select.dataset.device = name;
  const allow = createAllow();
  const row = createRow(deviceNames[name], '', select, allow);
  if (name === 'mic') {
    row.classList.add('microphone-row');
    allow.before(createLevel());
    return row;
  }
  const video = document.createElement('video');
  video.className = 'device-preview';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-label', 'Camera preview');
  allow.before(video);
  return row;
};

const fillAccess = (select, text) => {
  select.replaceChildren(optionOf('', text));
  select.value = '';
  select.disabled = true;
};

const qualityField = (kind, caption) => {
  const field = document.createElement('label');
  field.className = 'quality-field';
  const name = document.createElement('span');
  name.className = 'quality-name';
  name.textContent = caption;
  const select = document.createElement('select');
  select.dataset.quality = kind;
  field.append(name, select);
  return field;
};

const createQualityRow = () => {
  const row = document.createElement('div');
  row.className = 'row quality-row';
  const resolution = qualityField('resolution', 'Resolution');
  const rate = qualityField('rate', 'Frame rate');
  const select = resolution.querySelector('select');
  select.append(...RESOLUTIONS.map((value) => optionOf(value, value)));
  row.append(createCaption('Quality', ''), resolution, rate);
  applyQuality(row, '1080p30');
  return row;
};

const emitQuality = (host, control) => {
  const row = control.closest('.quality-row');
  const resolution = row.querySelector('[data-quality="resolution"]');
  const rate = row.querySelector('[data-quality="rate"]');
  const chosen = fillRates(rate, resolution.value, rate.value);
  const value = qualityValue(resolution.value, chosen);
  emit(host, 'xxii-call-setting', { name: 'recordingQuality', value });
};

const createSettingRow = (name) => {
  const choices = OPTIONS[name];
  const caption = labels[name];
  const note = notes[name];
  if (name === 'noise' || BUTTON_GROUPS.has(name)) {
    return createSegments(caption, note, name, choices);
  }
  if (name === 'recordingQuality') return createQualityRow();
  if (name === 'title') {
    const control = createInput(name, TITLE_LIMIT, 'e.g. Moderator');
    return createRow(caption, note, control, createSaved());
  }
  if (!choices) return createRow(caption, note, createSwitch(name));
  const control = createSelect(name, choices);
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
  const { setting, device, quality } = control.dataset;
  const { type, checked, value } = control;
  if (quality) return void emitQuality(host, control);
  if (device) emit(host, 'xxii-device-change', { device, value });
  if (!setting || (type === 'radio' && !checked)) return;
  const saved = type === 'checkbox' ? checked : value;
  emit(host, 'xxii-call-setting', { name: setting, value: saved });
};

export { mountCallFields, callFieldChange, syncFields, fillDevice, fillAccess };
export { partsOf, fillRates, qualityValue };
