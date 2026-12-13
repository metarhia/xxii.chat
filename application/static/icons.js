const SVG_NS = 'http://www.w3.org/2000/svg';

const MIC = [
  'M8 1.5a2 2 0 0 0-2 2v4a2 2 0 0 0 4 0v-4a2 2 0 0 0-2-2z',
  'M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M5.5 14.5h5',
];
const CAMERA = ['M1.5 4.5h9v7h-9z', 'M10.5 7.2 15 4.8v6.4l-4.5-2.4'];
const SCREEN = ['M1.5 2.5h13V11h-13z', 'M5.5 14h5M8 11v3'];
const SLASH = 'M2.5 1.5l11 13';
const CIRCLE = 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z';

const GEAR_TEETH = 8;
const GEAR_BASE = 5;
const GEAR_TIP = 6.9;
const GEAR_FLANK = 15;
const GEAR_CROWN = 8;

const pointAt = (degrees, radius) => {
  const angle = ((degrees - 90) * Math.PI) / 180;
  const x = 8 + radius * Math.cos(angle);
  const y = 8 + radius * Math.sin(angle);
  return `${x.toFixed(2)} ${y.toFixed(2)}`;
};

const toothAt = (center) => [
  pointAt(center - GEAR_FLANK, GEAR_BASE),
  pointAt(center - GEAR_CROWN, GEAR_TIP),
  pointAt(center + GEAR_CROWN, GEAR_TIP),
  pointAt(center + GEAR_FLANK, GEAR_BASE),
];

const createGear = () => {
  const step = 360 / GEAR_TEETH;
  const teeth = Array.from({ length: GEAR_TEETH }, (_, i) => toothAt(i * step));
  return `M${teeth.flat().join('L')}z`;
};

const ICONS = {
  mic: { paths: MIC },
  'mic-off': { paths: [...MIC, SLASH] },
  camera: { paths: CAMERA },
  'camera-off': { paths: [...CAMERA, SLASH] },
  screen: { paths: [...SCREEN, 'M8 9V5M6 6.8 8 4.8l2 2'] },
  'screen-off': { paths: [...SCREEN, SLASH] },
  hand: {
    paths: [
      'M5 7.5V3.2a1 1 0 0 1 2 0V7M7 7V2.2a1 1 0 0 1 2 0V7',
      'M9 7V3.2a1 1 0 0 1 2 0V8',
      'M11 6.2a1 1 0 0 1 2 0V10c0 2.8-1.8 4.5-4.8 4.5-2 0-3.2-.8-4.3-2.4',
      'L2.3 9.6a1 1 0 0 1 1.6-1.2L5 9.8V7.5',
    ],
  },
  react: {
    paths: [
      CIRCLE,
      'M5.2 9.6a3.2 3.2 0 0 0 5.6 0',
      'M5.8 6.2h.01M10.2 6.2h.01',
    ],
  },
  record: {
    paths: [CIRCLE],
    fills: ['M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  },
  seed: { paths: ['M3 12.5h10', 'M8 10V3', 'M5 6l3-3 3 3'] },
  phone: {
    paths: [
      'M3 2h2.6l1.2 3.3-1.6 1.4a10 10 0 0 0 4.1 4.1l1.4-1.6L14 10.4V13',
      'M14 13c0 .7-.6 1.2-1.3 1.1C6.9 13.7 2.3 9.1 1.9 3.3 1.8 2.6 2.3 2 3 2',
    ],
  },
  pin: { paths: ['m6 2 6 0-1 2v3l2 2v1H5V9l2-2V4z', 'M9 10v4'] },
  'pin-list': {
    paths: ['M2 2h5l-1 2v2l1.5 2h-6L3 6V4zM4.5 8v4', 'M10 4h4M10 8h4M8 12h6'],
  },
  media: {
    paths: ['M2 4h10v9H2zM5 1.5h9.5v9', 'm3 11 3-3 2 2 1.5-1.5 1.5 2'],
  },
  sync: {
    paths: [
      'M2 7a6 6 0 0 1 10.8-2M13 2v3.5H9.5',
      'M14 9a6 6 0 0 1-10.8 2M3 14v-3.5h3.5',
    ],
  },
  search: {
    paths: ['M6.8 1.8a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'M10.4 10.4l4 4'],
  },
  plus: { paths: ['M8 2.5v11M2.5 8h11'] },
  copy: { paths: ['M5.5 5.5h8.5v8.5H5.5z', 'M2 10.5V2h8.5'] },
  more: {
    fills: [
      'M3.5 6.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z',
      'M8 6.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z',
      'M12.5 6.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z',
    ],
  },
  people: {
    paths: [
      'M6 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
      'M1.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4',
      'M10.8 2.8a2.3 2.3 0 0 1 0 4.4M12.2 9.6c1.5.5 2.3 1.8 2.3 3.9',
    ],
  },
  chat: {
    paths: ['M2 2.5h12V11H8l-3.5 3V11H2z'],
  },
  bookmark: { paths: ['M4 2h8v12l-4-3-4 3z'] },
  threads: {
    paths: ['M2 2.5h9v6H6L3 11V8.5H2z', 'M11 5.5h3v6h-1V14l-3-2.5H7'],
  },
  playlist: {
    paths: ['M2 3.5h11M2 7.5h6M2 11.5h6'],
    fills: ['M10 7v7l5-3.5z'],
  },
  clock: { paths: [CIRCLE, 'M8 4.5V8l2.5 1.5'] },
  resume: {
    paths: ['M1.5 2.5h13v9h-13zM2 14h12'],
    fills: [
      'M6.5 4.5v5l4-2.5z',
      'M7 12.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
    ],
  },
  transcript: {
    paths: ['M2 2.5h12V11H8l-3.5 3V11H2z', 'M4.5 5.5h7M4.5 8.2h5'],
  },
  speaker: {
    paths: [
      'M2 6h3l3.5-3v10L5 10H2z',
      'M11 5.5a3.5 3.5 0 0 1 0 5',
      'M13 3.5a6.3 6.3 0 0 1 0 9',
    ],
  },
  'speaker-off': {
    paths: ['M2 6h3l3.5-3v10L5 10H2z', 'M11 6l4 4m0-4-4 4'],
  },
  leave: {
    paths: [
      'M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3',
      'M10 5l3 3-3 3M13 8H6',
    ],
  },
  caret: { paths: ['m4 10 4-4 4 4'] },
  check: { paths: ['M3 8.5 6.5 12 13 4.5'] },
  settings: {
    paths: [createGear(), 'M8 6.1a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8z'],
  },
  devices: {
    paths: ['M8 10.5H1.5V3h11v2.5M5 13h3M6.5 10.5V13M10.5 7.5h4V14h-4z'],
  },
  recordings: {
    paths: ['M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z'],
    fills: ['M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'],
  },
  pip: { paths: ['M2 3.5h12v9H2z', 'M8.5 8h4.5v3.5H8.5z'] },
  layout: {
    paths: ['M2 2.5h5v5H2zM9 2.5h5v5H9zM2 9.5h5v4H2zM9 9.5h5v4H9z'],
  },
  keyboard: {
    paths: [
      'M1.5 4h13v8h-13z',
      'M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M5 9.5h6',
    ],
  },
  link: {
    paths: [
      'M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1',
      'M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1',
    ],
  },
  back: { paths: ['M10 3 5 8l5 5'] },
  expand: {
    paths: ['M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9'],
  },
  collapse: {
    paths: ['M9 3v4h4M13.5 2.5 9 7M7 13V9H3M2.5 13.5 7 9'],
  },
  play: { fills: ['M5 2.8v10.4l8.5-5.2z'] },
  pause: { fills: ['M4 3h3v10H4zM9 3h3v10H9z'] },
  stop: { fills: ['M4 4h8v8H4z'] },
  undo: { paths: ['M7 3 3 6.5 7 10M3 6.5h6a3.75 3.75 0 0 1 0 7.5H7'] },
  redo: { paths: ['m9 3 4 3.5L9 10m4-3.5H7a3.75 3.75 0 0 0 0 7.5h2'] },
  fit: { paths: ['M2 3v10M14 3v10M4.5 8h7m-5-2-2 2 2 2m3-4 2 2-2 2'] },
  edit: {
    paths: ['m3 10.5-.7 3.2 3.2-.7 7.6-7.6-2.5-2.5z', 'm9.5 4 2.5 2.5'],
  },
  close: { paths: ['m4 4 8 8m0-8-8 8'] },
  download: { paths: ['M8 2v8.5M4.5 7.2 8 10.7l3.5-3.5M2.5 13.5h11'] },
  delete: {
    paths: [
      'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4',
      'M6.7 6.5v4.5M9.3 6.5v4.5',
    ],
  },
  folder: { paths: ['M1.5 3.5h4.5l1.5 1.8h7v7.7h-13z'] },
  import: {
    paths: ['M2.5 8.5V13h11V8.5', 'M8 10.2V2.6M4.8 5.8 8 2.6l3.2 3.2'],
  },
  studio: {
    paths: [
      'M1.5 6h13v7.5h-13z',
      'M1.5 6l1.5-3.5h2L3.5 6M5.5 6 7 2.5h2L7.5 6M9.5 6 11 2.5h2L11.5 6',
    ],
  },
  menu: { paths: ['M2.5 4h11M2.5 8h11M2.5 12h11'] },
  profile: {
    paths: [
      'M8 7.8a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z',
      'M3.2 13.6c.5-2.3 2.3-3.6 4.8-3.6s4.3 1.3 4.8 3.6',
    ],
  },
  appearance: {
    paths: [
      'M8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z',
      'M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5',
      'M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1',
      'M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1',
    ],
  },
  bell: {
    paths: [
      'M5 11.2 5.6 10V7.2a2.4 2.4 0 0 1 4.8 0V10l.6 1.2z',
      'M4 11.2h8',
      'M7.1 12.4a.9.9 0 0 0 1.8 0',
    ],
  },
  av: {
    paths: [
      'M1.5 5h6.5v5H1.5z',
      'M8 6.6 11.2 4.8v5.4L8 8.4',
      'M12.2 6.2a2.2 2.2 0 0 1 0 2.6',
    ],
  },
  network: {
    paths: [
      'M4 2.6a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z',
      'M12 2.6a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z',
      'M8 10.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z',
      'M5.3 5.4 7.1 10.4M10.7 5.4 8.9 10.4',
    ],
  },
  storage: {
    paths: [
      'M3 4.2c0-1 2.2-1.8 5-1.8s5 .8 5 1.8v7.2',
      'M3 4.2c0 1 2.2 1.8 5 1.8s5-.8 5-1.8',
      'M3 11.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8v-7.2',
      'M3 7.8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8',
    ],
  },
  info: { paths: [CIRCLE, 'M8 7.2v4.2', 'M8 4.7h.01'] },
  lock: { paths: ['M3.5 7.5h9v6h-9z', 'M5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5'] },
};

const createShape = (doc, d, isFilled) => {
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  if (!isFilled) return path;
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('stroke', 'none');
  return path;
};

const createIcon = (name, doc = document) => {
  const icon = ICONS[name];
  if (!icon) throw new Error(`Unknown icon ${name}`);
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.icon = name;
  const { paths = [], fills = [] } = icon;
  for (const d of paths) svg.append(createShape(doc, d, false));
  for (const d of fills) svg.append(createShape(doc, d, true));
  return svg;
};

const menuButton = (doc = document) => {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn menu-btn';
  button.title = 'Chats';
  button.setAttribute('aria-label', 'Chats');
  button.append(createIcon('menu', doc));
  return button;
};

export { createIcon, menuButton };
