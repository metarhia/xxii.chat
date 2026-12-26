import { createIconButton, micHint, cameraHint } from './call-controls.js';
import { t } from './locale.js';
import { textButton } from './call-tile.js';
import { pipClass } from './pip-call.js';

const TAG = 'xxii-mini-call';

const miniControls = (doc) => {
  const controls = doc.createElement('div');
  controls.className = 'mini-controls';
  const mic = createIconButton(
    'mic',
    'mic',
    t('call.mini.mic'),
    micHint(),
    doc,
  );
  const camera = createIconButton(
    'camera',
    'camera',
    t('call.mini.camera'),
    cameraHint(),
    doc,
  );
  const sound = textButton(doc, 'enable-sound', t('call.mini.sound'));
  controls.append(
    mic,
    camera,
    createIconButton(
      'leave',
      'leave',
      t('call.mini.leave'),
      t('call.mini.leave.hint'),
      doc,
    ),
    createIconButton(
      'expand',
      'expand',
      t('call.mini.expand'),
      t('call.mini.expand.hint'),
      doc,
    ),
    sound,
  );
  return { nodes: [controls], mic, camera, sound };
};

const createMini = () => {
  const registry = globalThis.customElements;
  if (registry && !registry.get(TAG)) {
    registry.define(TAG, pipClass(globalThis.HTMLElement, miniControls));
  }
  const tile = document.createElement(TAG);
  tile.id = 'mini-call';
  tile.prepare();
  return tile;
};

export { createMini };
