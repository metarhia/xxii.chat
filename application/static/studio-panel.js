import { createButton, createSceneFields } from './record-panel.js';
import { SCENE_TYPES, TRANSITIONS, CORNERS, FONTS } from './studio-layout.js';
import { CHIP_STYLES, OVERLAYS } from './studio-layout.js';
import { groupOf } from './studio-storage.js';
import { t } from './locale.js';
import { optionOf, labeled, paintRange } from './view.js';

const TYPE_LABELS = {
  live: 'studio.type.live',
  countdown: 'studio.type.countdown',
  intermission: 'studio.type.intermission',
  fade: 'studio.transition.fade',
  cut: 'studio.transition.cut',
  'top-left': 'studio.corner.topLeft',
  'top-right': 'studio.corner.topRight',
  'bottom-left': 'studio.corner.bottomLeft',
  'bottom-right': 'studio.corner.bottomRight',
  'system-ui': 'studio.font.system',
  block: 'studio.chip.block',
  bubble: 'studio.chip.bubble',
  bar: 'studio.chip.bar',
};

const SHOW_LABELS = {
  logo: 'studio.show.logo',
  banner: 'studio.show.banner',
  ticker: 'studio.show.ticker',
  lowerThird: 'studio.show.lowerThird',
  comment: 'studio.show.comment',
};

const fieldset = (name, label) => {
  const box = document.createElement('fieldset');
  box.className = 'studio-options';
  box.dataset.studioSection = name;
  const legend = document.createElement('legend');
  legend.textContent = t(label);
  box.append(legend);
  return box;
};

const input = (name, label, type, attributes = {}) => {
  const control = document.createElement('input');
  control.dataset.studio = name;
  control.type = type;
  Object.assign(control, attributes);
  if (type === 'range') {
    control.addEventListener('input', () => paintRange(control));
  }
  return labeled(control, t(label));
};

const select = (name, label, values = []) => {
  const control = document.createElement('select');
  control.dataset.studio = name;
  control.append(
    ...values.map((value) =>
      optionOf(value, TYPE_LABELS[value] ? t(TYPE_LABELS[value]) : value),
    ),
  );
  return labeled(control, t(label));
};

const assetSelect = (name, label, group) => {
  const field = select(name, label);
  field.querySelector('select').dataset.assetGroup = group;
  return field;
};

const action = (name, label, id = '') => {
  const button = createButton(name, t(label));
  delete button.dataset.action;
  button.dataset.studioAction = name;
  if (id) button.dataset.id = id;
  return button;
};

const list = (name) => {
  const node = document.createElement('ul');
  node.className = 'call-roster';
  node.dataset.studioList = name;
  return node;
};

const actions = (...buttons) => {
  const row = document.createElement('div');
  row.className = 'record-actions';
  row.append(...buttons);
  return row;
};

const createSceneEditor = () => {
  const box = fieldset('editor', 'studio.scene');
  box.hidden = true;
  box.append(
    input('name', 'studio.sceneName', 'text'),
    select('type', 'studio.sceneType', SCENE_TYPES),
    input('text', 'studio.title', 'text'),
    input('minutes', 'studio.countdownMinutes', 'number', { min: 1, max: 60 }),
    input('color', 'studio.background', 'color'),
    assetSelect('image', 'studio.backgroundImage', 'image'),
    assetSelect('music', 'studio.music', 'audio'),
    ...OVERLAYS.map((name) => input(name, SHOW_LABELS[name], 'checkbox')),
    createSceneFields(),
    actions(
      action('save-scene', 'studio.saveScene'),
      action('cancel-scene', 'studio.cancel'),
      action('delete-scene', 'studio.deleteScene'),
    ),
  );
  return box;
};

const createSceneControls = () => {
  const box = fieldset('scenes', 'studio.scenes');
  box.append(
    select('transition', 'studio.transition', TRANSITIONS),
    list('scenes'),
    action('add-scene', 'studio.addScene'),
  );
  return box;
};

const createBrandControls = () => {
  const box = fieldset('brand', 'studio.branding');
  box.append(
    input('accent', 'studio.accent', 'color'),
    input('brandText', 'studio.textColor', 'color'),
    input('chip', 'studio.chipColor', 'text', { maxLength: 32 }),
    select('chipStyle', 'studio.chipStyle', CHIP_STYLES),
    select('font', 'studio.font', FONTS),
    assetSelect('logoAsset', 'studio.logoImage', 'image'),
    select('corner', 'studio.logoCorner', CORNERS),
    input('size', 'studio.logoSize', 'number', { min: 48, max: 192, step: 1 }),
  );
  return box;
};

const createAssetControls = () => {
  const box = fieldset('assets', 'studio.assets');
  box.append(
    input('upload', 'studio.addAsset', 'file', {
      accept: 'image/*,audio/*,video/*',
    }),
    input('musicVolume', 'studio.musicVolume', 'range', { min: 0, max: 100 }),
    list('assets'),
  );
  return box;
};

const createTextControls = () => {
  const box = fieldset('texts', 'studio.texts');
  const editor = fieldset('banner-editor', 'studio.banner');
  editor.hidden = true;
  editor.append(
    input('bannerText', 'studio.bannerText', 'text'),
    actions(
      action('save-banner', 'studio.saveBanner'),
      action('cancel-banner', 'studio.cancel'),
    ),
  );
  box.append(
    list('banners'),
    action('add-banner', 'studio.addBanner'),
    editor,
    input('tickerText', 'studio.tickerText', 'text'),
  );
  return box;
};

const createBannerRow = ({ id, text }) => {
  const row = document.createElement('li');
  const caption = document.createElement('span');
  caption.textContent = text;
  row.append(
    caption,
    action('show-banner', 'studio.show', id),
    action('edit-banner', 'studio.edit', id),
    action('delete-banner', 'studio.delete', id),
  );
  for (const button of row.querySelectorAll('button')) {
    button.setAttribute(
      'aria-label',
      t('studio.bannerAria', { action: button.textContent, text }),
    );
  }
  return row;
};

const createLowerThird = (person) =>
  action('lower-third', 'studio.lowerThird', person.endpoint);

const createSceneRow = (scene) => {
  const row = document.createElement('li');
  const choose = createButton('switch-scene', scene.name);
  delete choose.dataset.action;
  choose.dataset.studioAction = 'switch-scene';
  choose.dataset.id = scene.id;
  const edit = action('edit-scene', 'studio.edit', scene.id);
  edit.setAttribute('aria-label', t('studio.editScene', { name: scene.name }));
  row.append(choose, edit);
  return row;
};

const createAssetRow = (asset) => {
  const row = document.createElement('li');
  const name = document.createElement('span');
  name.textContent = asset.name;
  const remove = action('delete-asset', 'studio.delete', asset.checksum);
  remove.setAttribute(
    'aria-label',
    t('studio.deleteAsset', { name: asset.name }),
  );
  row.append(name);
  if (groupOf(asset.type) === 'video') {
    row.append(
      action('play-full', 'studio.playFull', asset.checksum),
      action('play-tile', 'studio.playTile', asset.checksum),
      action('stop-clip', 'studio.stopClip', asset.checksum),
    );
  }
  row.append(remove);
  return row;
};

const paintValues = (box, values) => {
  for (const name in values) {
    const value = values[name];
    const control = box.querySelector(`[data-studio="${name}"]`);
    if (control.type === 'checkbox') control.checked = value;
    else if (control !== document.activeElement) control.value = value;
    if (control.type === 'range') paintRange(control);
  }
};

const paintOptions = (panel, assets, key) => {
  for (const control of panel.querySelectorAll('[data-asset-group]')) {
    if (control.dataset.key === key) continue;
    control.dataset.key = key;
    const group = control.dataset.assetGroup;
    const options = [...assets.values()]
      .filter((asset) => groupOf(asset.type) === group)
      .map((asset) => optionOf(asset.checksum, asset.name));
    control.replaceChildren(optionOf('', t('studio.none')), ...options);
  }
};

const paintList = (panel, name, key, items, createRow) => {
  const target = panel.querySelector(`[data-studio-list="${name}"]`);
  if (target.dataset.key === key) return;
  target.dataset.key = key;
  target.replaceChildren(...items.map(createRow));
};

export { createSceneControls, createSceneEditor, createBrandControls };
export { createAssetControls, createSceneRow, createAssetRow, paintValues };
export { paintOptions, paintList };
export { createTextControls, createBannerRow, createLowerThird };
