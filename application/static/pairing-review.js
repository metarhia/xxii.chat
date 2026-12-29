import { element } from './view.js';
import { createIcon } from './icons.js';
import { encodeQr, qrSvg } from './qr.js';
import { errorText, statusText, countdown } from './pairing-text.js';
import { impactLines } from './pairing-text.js';
import { t } from './locale.js';
import { sentence } from './locale-view.js';
import { kindLabel } from './devices-view.js';

const SAS_DIGITS = 8;
const KINDS = [
  ['full', 'pairing.kind.full', 'pairing.kind.full.note'],
  ['storage', 'pairing.kind.storage', 'pairing.kind.storage.note'],
];

const ascii = (node) => {
  node.setAttribute('translate', 'no');
  return node;
};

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
  for (const row of rows) box.append(ascii(element('code', '', row)));
  return box;
};

const labelled = (title, child) => {
  const box = element('div', 'pairing-field');
  box.append(element('span', 'row-label', title), child);
  return box;
};

const svgOf = (text) => {
  const template = document.createElement('template');
  template.innerHTML = qrSvg(encodeQr(text));
  const svg = template.content.firstElementChild;
  svg.setAttribute('aria-label', t('pairing.qr.aria'));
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
    const code = ascii(element('strong', 'pairing-code', material.code));
    const copy = copyButton(t('pairing.code.copy'), 'copy-code');
    copy.dataset.text = material.code;
    const controls = element('div', 'pairing-share-row');
    controls.append(code, copy);
    details.append(labelled(t('pairing.code'), controls));
  }
  if (material?.link) {
    const input = element('input');
    input.type = 'text';
    input.readOnly = true;
    input.value = material.link;
    input.dataset.p = 'link';
    input.setAttribute('aria-label', t('pairing.link.aria'));
    input.setAttribute('translate', 'no');
    const controls = element('div', 'pairing-share-row');
    controls.append(input, copyButton(t('pairing.link.copy'), 'copy-link'));
    details.append(labelled(t('pairing.link'), controls));
  }
  if (details.childNodes.length > 0) share.append(details);
  if (share.childNodes.length > 0) box.append(share);
  const isMesh = view.transport === 'mesh';
  const note = isMesh ? t('pairing.wait.mesh') : t('pairing.wait.other');
  box.append(element('p', 'muted', note));
  const timer = element('p', 'hint', '');
  timer.dataset.p = 'countdown';
  timer.textContent = t('pairing.expires', {
    time: countdown(view.expires),
  });
  box.append(timer);
  return box;
};

const deviceBox = (title, device) => {
  const box = element('div', 'pairing-device');
  const prefix = `${device.deviceId.slice(0, 8)}…`;
  const copy = button(t('pairing.device.copy'), 'copy-print');
  copy.dataset.text = device.deviceId;
  const id = element('div', 'pairing-share-row');
  id.append(ascii(element('code', 'id-preview', prefix)), copy);
  const line = element('p');
  const kind = kindLabel(device.kind);
  line.append(sentence('pairing.device.line', { name: device.name, kind }));
  box.append(
    element('h5', '', title),
    line,
    labelled(t('pairing.device.id'), id),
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
  choice.append(
    input,
    element('strong', '', t(label)),
    element('span', '', t(text)),
  );
  return choice;
};

const kindFields = (terms) => {
  const box = element('fieldset', 'group-modes');
  box.append(element('legend', '', t('pairing.kind.legend')));
  box.append(...KINDS.map((item) => kindChoice(terms.kind, item)));
  box.append(element('p', '', t('pairing.kind.later')));
  return box;
};

const impactItem = (line, account) => {
  const item = element('li');
  if (account) {
    const node = ascii(element('span', '', account));
    item.append(sentence('pairing.impact.joining', { account: node }));
    return item;
  }
  item.textContent = line;
  return item;
};

const buildReview = (view) => {
  const box = element('div', 'pairing-review');
  const isJoin = view.role === 'join';
  if (isJoin && view.userRows?.length) {
    const user = element('div', 'pairing-device');
    const heading = element('h5');
    const origin = ascii(element('span', '', view.origin));
    heading.append(sentence('pairing.account.on', { origin }));
    user.append(heading, rowsOf(view.userRows));
    box.append(user);
  }
  if (view.peer) {
    const title = isJoin ? t('pairing.peer.invites') : t('pairing.peer.joins');
    box.append(deviceBox(title, view.peer));
  }
  if (view.sas) {
    const sas = ascii(element('strong', 'pairing-code', view.sas));
    box.append(labelled(t('pairing.sas.yours'), sas));
  }
  if (isJoin) {
    const list = element('ul', 'pairing-impact');
    const lines = impactLines(view);
    const account = view.userRows?.[0] ?? '';
    list.append(impactItem(lines[0], account));
    for (const line of lines.slice(1)) list.append(element('li', '', line));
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
    box.append(element('p', 'muted', t('pairing.wait.peer')));
    return box;
  }
  const input = element('input');
  input.dataset.p = 'sas';
  const useFingerprint = view.needs === 'fingerprint';
  input.inputMode = useFingerprint ? 'text' : 'numeric';
  input.autocomplete = 'off';
  input.maxLength = useFingerprint ? 80 : SAS_DIGITS + 1;
  input.dataset.fingerprint = String(useFingerprint);
  input.setAttribute('translate', 'no');
  const ask = useFingerprint ? t('pairing.sas.orId') : t('pairing.sas.other');
  input.setAttribute('aria-label', ask);
  box.append(labelled(ask, input));
  const approve = button(t('pairing.approve'), 'approve', 'link-btn');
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
        ? t('pairing.done.merge')
        : t('pairing.done.mergeWait');
    }
    return t('pairing.done.join');
  }
  return t('pairing.done.added');
};

const buildDone = (view, mode) => {
  const box = element('div', 'pairing-done');
  const failed = ['failed', 'cancelled', 'expired'].includes(view.status);
  const code = view.error || view.notice;
  if (failed) {
    box.append(element('p', 'pairing-error', errorText(code)));
    if (mode === 'link') {
      box.append(button(t('pairing.invite.new'), 'invite'));
    }
  } else if (view.status === 'ready') {
    box.append(element('p', '', doneText(view)));
  } else {
    box.append(element('p', 'muted', statusText(view.status)));
  }
  if (view.notice === 'pairing/send-failed') {
    box.append(element('p', 'muted', t('pairing.sendFailed')));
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
