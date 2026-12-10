import { createIconButton, MIC_HINT, CAMERA_HINT } from './call-controls.js';
import { textButton } from './call-tile.js';
import { pipClass } from './pip-call.js';

const TAG = 'xxii-mini-call';

const miniControls = (doc) => {
  const controls = doc.createElement('div');
  controls.className = 'mini-controls';
  const mic = createIconButton('mic', 'mic', 'Microphone', MIC_HINT, doc);
  const camera = createIconButton(
    'camera',
    'camera',
    'Camera',
    CAMERA_HINT,
    doc,
  );
  const sound = textButton(doc, 'enable-sound', 'enable sound');
  controls.append(
    mic,
    camera,
    createIconButton('leave', 'leave', 'Leave call', 'Leave', doc),
    createIconButton('expand', 'expand', 'Expand the call', 'Expand', doc),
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
