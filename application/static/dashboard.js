import { element } from './view.js';
import { sizeText } from './recording-files.js';
import { usageSize, usageTotal } from './storage-usage.js';
import { t } from './locale.js';

const SECTIONS = [
  ['connection', 'shell.dashboard.connection'],
  ['messages', 'shell.dashboard.messages'],
  ['storage', 'shell.dashboard.storage'],
];

const fact = (label, value) => {
  const row = element('p', 'dashboard-fact');
  row.append(
    element('span', 'dashboard-fact-label', label),
    element('span', 'dashboard-fact-value', value),
  );
  return row;
};

export const usageEntry = (part) => {
  const entry = element('div', 'usage-entry');
  entry.dataset.part = part.key;
  entry.append(
    element('dt', '', part.label),
    element('dd', '', usageSize(part)),
  );
  return entry;
};

const partsOf = ({ rows, recordings }) => {
  const parts = [];
  if (rows) {
    for (const row of rows) {
      if (row.bytes !== 0) parts.push(row);
    }
  }
  if (recordings > 0) {
    parts.push({
      key: 'recordings',
      label: t('shell.dashboard.recordings'),
      bytes: recordings,
    });
  }
  return parts;
};

const paintBar = (bar, parts, measured) => {
  bar.replaceChildren();
  for (const part of parts) {
    const segment = element('span');
    segment.dataset.part = part.key;
    const share = measured > 0 ? ((part.bytes ?? 0) / measured) * 100 : 0;
    segment.style.width = `${share}%`;
    bar.append(segment);
  }
  const size = sizeText(measured);
  bar.setAttribute('aria-label', t('shell.dashboard.files.aria', { size }));
  bar.hidden = measured === 0;
};

const storageNodes = (details) => {
  if (!details) {
    return [fact(t('shell.dashboard.files'), t('shell.dashboard.measuring'))];
  }
  const { rows, quota } = details;
  const parts = partsOf(details);
  const total = usageTotal(parts);
  const measured = total.bytes;
  if (rows === null && parts.length === 0) {
    return [
      fact(t('shell.dashboard.files'), t('shell.dashboard.measureFailed')),
    ];
  }
  const bar = element('div', 'usage-bar');
  bar.setAttribute('role', 'img');
  paintBar(bar, parts, measured);
  const legend = element('div', 'dashboard-legend');
  legend.append(...parts.map(usageEntry));
  const nodes = [bar, legend];
  if (rows === null) {
    nodes.push(
      fact(t('shell.dashboard.files'), t('shell.dashboard.measureFailed')),
    );
  } else if (measured === 0) {
    nodes.push(fact(t('shell.dashboard.files'), t('shell.dashboard.empty')));
  } else {
    nodes.push(fact(t('shell.dashboard.files'), usageSize(total)));
  }
  if (quota?.quota > 0) {
    const used = t('shell.dashboard.quota.used', {
      used: sizeText(quota.usage),
      quota: sizeText(quota.quota),
    });
    nodes.push(fact(t('shell.dashboard.quota'), used));
  }
  return nodes;
};

const sectionOf = (title) => {
  const card = element('article', 'dashboard-panel');
  const body = element('div', 'dashboard-body');
  card.append(element('h2', 'dashboard-label', title), body);
  return { card, body };
};

class Dashboard extends globalThis.HTMLElement {
  #bodies = null;

  connectedCallback() {
    if (this.#bodies) return;
    this.#bodies = new Map();
    const board = element('div', 'dashboard-board');
    for (const [id, key] of SECTIONS) {
      const section = sectionOf(t(key));
      board.append(section.card);
      this.#bodies.set(id, section.body);
    }
    this.append(board);
  }

  paint({ status, peers, unread }) {
    this.#fill('connection', [
      fact(t('shell.dashboard.status'), status),
      fact(
        t('shell.dashboard.peers'),
        t('shell.dashboard.peerCount', { count: peers }),
      ),
    ]);
    this.#fill('messages', [
      fact(
        t('shell.dashboard.unread'),
        t('shell.dashboard.messageCount', { count: unread }),
      ),
    ]);
  }

  paintStorage(details) {
    this.#fill('storage', storageNodes(details));
  }

  clear() {
    for (const body of this.#bodies.values()) body.replaceChildren();
  }

  #fill(id, nodes) {
    this.#bodies.get(id).replaceChildren(...nodes);
  }
}

globalThis.customElements.define('xxii-dashboard', Dashboard);
