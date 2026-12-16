import { element, plural } from './view.js';
import { sizeText } from './recording-files.js';
import { usageSize, usageTotal } from './storage-usage.js';

const SECTIONS = [
  ['connection', 'Connection'],
  ['messages', 'Messages'],
  ['storage', 'Storage'],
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
    parts.push({ key: 'recordings', label: 'Recordings', bytes: recordings });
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
  const label = `Local files, ${sizeText(measured)}`;
  bar.setAttribute('aria-label', label);
  bar.hidden = measured === 0;
};

const storageNodes = (details) => {
  if (!details) return [fact('Local files', 'Measuring')];
  const { rows, quota } = details;
  const parts = partsOf(details);
  const total = usageTotal(parts);
  const measured = total.bytes;
  if (rows === null && parts.length === 0) {
    return [fact('Local files', 'Could not measure')];
  }
  const bar = element('div', 'usage-bar');
  bar.setAttribute('role', 'img');
  paintBar(bar, parts, measured);
  const legend = element('div', 'dashboard-legend');
  legend.append(...parts.map(usageEntry));
  const nodes = [bar, legend];
  if (rows === null) nodes.push(fact('Local files', 'Could not measure'));
  else if (measured === 0) nodes.push(fact('Local files', 'Nothing stored'));
  else nodes.push(fact('Local files', usageSize(total)));
  if (quota?.quota > 0) {
    const used = `${sizeText(quota.usage)} of ${sizeText(quota.quota)}`;
    nodes.push(fact('Browser quota', used));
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
    for (const [id, title] of SECTIONS) {
      const section = sectionOf(title);
      board.append(section.card);
      this.#bodies.set(id, section.body);
    }
    this.append(board);
  }

  paint({ status, peers, unread }) {
    this.#fill('connection', [
      fact('Status', status),
      fact('Peers', plural(peers, 'peer', 'peers')),
    ]);
    const messages = plural(unread, 'message', 'messages');
    this.#fill('messages', [fact('Unread', messages)]);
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
