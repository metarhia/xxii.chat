import { element } from './view.js';
import { createIcon } from './icons.js';
import { encodeQr, qrSvg } from './qr.js';
import { errorText, statusText, countdown } from './pairing-text.js';
import { impactLines } from './pairing-text.js';

const SAS_DIGITS = 8;
const KINDS = [
  ['full', 'Everything', 'It reads and writes chats, messages and files.'],
  ['storage', 'Encrypted copies only', 'It keeps them and can not read them.'],
];

const button = (label, action, className = 'link-btn') => {
  const node = element('button', className, label);
  node.type = 'button';
  node.dataset.act = action;
  return node;
};

const copyButton = (label, action) => {
  const node = button('', action, 'icon-btn');
  node.setAttribute('aria-label', label);
  node.title = label;
  node.append(createIcon('copy'));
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
  const share = element('div', 'pairing-share');
  if (material?.qr) share.append(svgOf(material.qr));
  const details = element('div', 'pairing-share-details');
  if (material?.code) {
    const code = element('strong', 'pairing-code', material.code);
    const copy = copyButton('Copy code', 'copy-code');
    copy.dataset.text = material.code;
    const controls = element('div', 'pairing-share-row');
    controls.append(code, copy);
    details.append(labelled('Invitation code', controls));
  }
  if (material?.link) {
    const input = element('input');
    input.type = 'text';
    input.readOnly = true;
    input.value = material.link;
    input.dataset.p = 'link';
    input.setAttribute('aria-label', 'Invitation link');
    const controls = element('div', 'pairing-share-row');
    controls.append(input, copyButton('Copy link', 'copy-link'));
    details.append(labelled('Invitation link', controls));
  }
  if (details.childNodes.length > 0) share.append(details);
  if (share.childNodes.length > 0) box.append(share);
  const isMesh = view.transport === 'mesh';
  const note = isMesh
    ? 'Waiting for the nearby device.'
    : 'On the other device, open Use an invitation.';
  box.append(element('p', 'muted', note));
  const timer = element('p', 'hint', '');
  timer.dataset.p = 'countdown';
  timer.textContent = `Expires in ${countdown(view.expires)}`;
  box.append(timer);
  return box;
};

const deviceBox = (title, device) => {
  const box = element('div', 'pairing-device');
  const prefix = `${device.deviceId.slice(0, 8)}…`;
  const copy = button('Copy full Device ID', 'copy-print');
  copy.dataset.text = device.deviceId;
  const id = element('div', 'pairing-share-row');
  id.append(element('code', 'id-preview', prefix), copy);
  box.append(
    element('h5', '', title),
    element('p', '', `${device.name} (${device.kind})`),
    labelled('Device ID', id),
  );
  return box;
};

const kindChoice = (chosen, [kind, label, text]) => {
  const input = element('input');
  input.type = 'radio';
  input.name = 'pairing-kind';
  input.value = kind;
  input.checked = kind === chosen;
  input.dataset.act = 'terms';
  const choice = element('label', 'group-mode');
  choice.append(input, element('strong', '', label), element('span', '', text));
  return choice;
};

const kindFields = (terms) => {
  const box = element('fieldset', 'group-modes');
  const legend = 'May it read everything, or only keep encrypted copies?';
  box.append(element('legend', '', legend));
  box.append(...KINDS.map((item) => kindChoice(terms.kind, item)));
  box.append(element('p', '', 'For fewer rights later, remove it.'));
  return box;
};

const buildReview = (view) => {
  const box = element('div', 'pairing-review');
  const isJoin = view.role === 'join';
  if (isJoin && view.userRows?.length) {
    const user = element('div', 'pairing-device');
    user.append(
      element('h5', '', `Account ID on ${view.origin}`),
      rowsOf(view.userRows),
    );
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
    if (view.notice === 'pairing/merge-updated') {
      const notice = element('p', 'hint', errorText(view.notice));
      notice.dataset.p = 'merge-update';
      notice.setAttribute('role', 'status');
      box.append(notice);
    }
  }
  if (!isJoin && view.terms) box.append(kindFields(view.terms));
  if (!view.terms || view.rev < 1) return box;
  if (view.approved) {
    box.append(element('p', 'muted', 'Waiting for the other device.'));
    return box;
  }
  const input = element('input');
  input.dataset.p = 'sas';
  const useFingerprint = view.needs === 'fingerprint';
  input.inputMode = useFingerprint ? 'text' : 'numeric';
  input.autocomplete = 'off';
  input.maxLength = useFingerprint ? 80 : SAS_DIGITS + 1;
  input.dataset.fingerprint = String(useFingerprint);
  const ask = useFingerprint ? 'Code or full Device ID' : 'Other device’s code';
  input.setAttribute('aria-label', ask);
  box.append(labelled(ask, input));
  const approve = button('Approve', 'approve', 'link-btn');
  approve.disabled = true;
  approve.dataset.rev = view.rev;
  approve.dataset.mergeRevision = view.mergeRevision ?? 0;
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

const buildDone = (view, mode) => {
  const box = element('div', 'pairing-done');
  const failed = ['failed', 'cancelled', 'expired'].includes(view.status);
  const code = view.error || view.notice;
  if (failed) {
    box.append(element('p', 'pairing-error', errorText(code)));
    if (mode === 'link') box.append(button('New invitation', 'invite'));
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
    view.terms?.kind,
    view.approved,
    view.peer?.deviceId,
    view.material?.code,
    view.merge,
    view.mergeRevision,
    view.mergeStatus?.state,
  ]);

export { SAS_DIGITS, buildWait, buildReview, buildDone, screenOf, keyOf };
