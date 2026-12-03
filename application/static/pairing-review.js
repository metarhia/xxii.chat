import { element } from './view.js';
import { encodeQr, qrSvg } from './qr.js';
import { errorText, statusText, countdown } from './pairing-text.js';
import { impactLines } from './pairing-text.js';

const SAS_DIGITS = 8;
const PERMS_NOTE =
  'The new device may read and write chats, direct messages and files.';

const button = (label, action, className = 'link-btn') => {
  const node = element('button', className, label);
  node.type = 'button';
  node.dataset.act = action;
  return node;
};

const rowsOf = (rows) => {
  const box = element('div', 'pairing-rows');
  for (const row of rows) box.append(element('code', '', row));
  return box;
};

const labelled = (title, child) => {
  const box = element('div', 'pairing-field');
  box.append(element('span', 'row-label', title), child);
  return box;
};

const svgOf = (text) => {
  const template = document.createElement('template');
  template.innerHTML = qrSvg(encodeQr(text), { label: 'Invitation QR code' });
  const svg = template.content.firstElementChild;
  svg.setAttribute('class', 'pairing-qr');
  return svg;
};

const buildWait = (view) => {
  const box = element('div', 'pairing-wait');
  const { material } = view;
  if (material?.qr) box.append(svgOf(material.qr));
  if (material?.link) {
    const input = element('input');
    input.readOnly = true;
    input.value = material.link;
    input.dataset.p = 'link';
    input.setAttribute('aria-label', 'Invitation link');
    box.append(input, button('Copy link', 'copy-link'));
  }
  if (material?.code) {
    box.append(
      labelled('Code', element('strong', 'pairing-code', material.code)),
    );
  }
  const isMesh = view.transport === 'mesh';
  const note = isMesh
    ? 'Waiting for the device you chose. Compare the codes next.'
    : 'Waiting for the other device. It must be online.';
  box.append(element('p', 'muted', note));
  const timer = element('p', 'hint', '');
  timer.dataset.p = 'countdown';
  timer.textContent = `Expires in ${countdown(view.expires)}`;
  box.append(timer);
  return box;
};

const deviceBox = (title, device) => {
  const box = element('div', 'pairing-device');
  box.append(element('h3', '', title));
  box.append(element('p', '', `${device.name} (${device.kind})`));
  box.append(rowsOf(device.fingerprint));
  box.append(button('Copy full fingerprint', 'copy-print'));
  box.querySelector('[data-act="copy-print"]').dataset.text = device.deviceId;
  return box;
};

const buildReview = (view) => {
  const box = element('div', 'pairing-review');
  const isJoin = view.role === 'join';
  if (isJoin && view.userRows?.length) {
    const user = element('div', 'pairing-device');
    user.append(element('h3', '', `Account on ${view.origin}`));
    user.append(rowsOf(view.userRows));
    box.append(user);
  }
  if (view.peer) {
    const title = isJoin ? 'Device that invites you' : 'Device that joins';
    box.append(deviceBox(title, view.peer));
  }
  if (view.sas) {
    const sas = element('strong', 'pairing-code', view.sas);
    box.append(labelled('Your verification code', sas));
  }
  if (isJoin) {
    const list = element('ul', 'pairing-impact');
    for (const line of impactLines(view)) list.append(element('li', '', line));
    list.dataset.p = 'impact';
    box.append(list);
  }
  if (!isJoin && view.terms) box.append(element('p', 'muted', PERMS_NOTE));
  if (view.approved) {
    box.append(element('p', 'muted', 'Waiting for the other device.'));
    return box;
  }
  const input = element('input');
  input.dataset.p = 'sas';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.maxLength = SAS_DIGITS + 1;
  input.setAttribute('aria-label', 'Code shown on the other device');
  const ask =
    view.needs === 'fingerprint' ? 'code or full fingerprint' : 'code';
  box.append(labelled(`Type the ${ask} shown on the other device`, input));
  const approve = button('Approve', 'approve', 'link-btn confirm-action');
  approve.disabled = true;
  approve.dataset.rev = view.rev;
  box.append(approve);
  return box;
};

const doneText = (view) => {
  if (view.role === 'join') {
    if (view.policy === 'merge') {
      return view.mergeStatus?.state === 'complete'
        ? 'This device is linked. The approved merge is complete.'
        : 'This device is linked. The merge is waiting for personal sync.';
    }
    return (
      'This device is linked. It now uses the other account; the data it ' +
      'had stays on this device.'
    );
  }
  return 'The device was added.';
};

const buildDone = (view) => {
  const box = element('div', 'pairing-done');
  const failed = ['failed', 'cancelled', 'expired'].includes(view.status);
  const code = view.error || view.notice;
  if (failed) {
    box.append(element('p', 'pairing-error', errorText(code)));
  } else if (view.status === 'ready') {
    box.append(element('p', '', doneText(view)));
  } else {
    box.append(element('p', 'muted', statusText(view.status)));
  }
  if (view.notice === 'pairing/send-failed') {
    box.append(
      element('p', 'muted', 'The device was added but could not be told yet.'),
    );
  }
  return box;
};

const screenOf = (view) => {
  if (['ready', 'cancelled', 'expired', 'failed'].includes(view.status)) {
    return 'done';
  }
  if (view.role === 'relay') {
    return view.status === 'forwarded' ? 'done' : 'wait';
  }
  if (view.status === 'created' && view.role === 'admin') return 'wait';
  if (view.status === 'created') return 'done';
  const isReview = ['authenticated', 'confirmed'].includes(view.status);
  return isReview && view.peer ? 'review' : 'done';
};

const keyOf = (view) =>
  JSON.stringify([
    view.id,
    view.status,
    view.error,
    view.notice,
    view.rev,
    view.approved,
    view.peerApproved,
    view.peer?.deviceId,
    view.material?.code,
    view.merge,
    view.mergeStatus?.state,
  ]);

export { SAS_DIGITS, buildWait, buildReview, buildDone, screenOf, keyOf };
