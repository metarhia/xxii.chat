import { PLACEHOLDER, isolate, raw, t } from './locale.js';

const ATTRS = [
  ['data-t', (element, text) => (element.textContent = text)],
  ['data-t-aria', (element, text) => element.setAttribute('aria-label', text)],
  ['data-t-title', (element, text) => (element.title = text)],
  [
    'data-t-placeholder',
    (element, text) => {
      element.placeholder = text;
    },
  ],
];

const fill = (root = document) => {
  for (const [name, apply] of ATTRS) {
    const nodes = root.querySelectorAll(`[${name}]`);
    for (const element of nodes) apply(element, t(element.getAttribute(name)));
  }
};

const isNode = (value) =>
  Boolean(value) && typeof value === 'object' && value.nodeType > 0;

const appendValue = (parent, value) => {
  if (isNode(value)) parent.append(value);
  else parent.append(isolate(value ?? ''));
};

const sentence = (key, slots = {}) => {
  const template = raw(key, slots);
  const fragment = document.createDocumentFragment();
  let position = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    fragment.append(template.slice(position, match.index));
    appendValue(fragment, slots[match[1]]);
    position = match.index + match[0].length;
  }
  fragment.append(template.slice(position));
  return fragment;
};

export { fill, sentence };
