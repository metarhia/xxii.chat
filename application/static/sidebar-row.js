import { createIcon } from './icons.js';

const sidebarButton = (doc, { icon, label }) => {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'sidebar-row';
  button.append(createIcon(icon, doc));
  const text = doc.createElement('span');
  text.className = 'sidebar-row-label';
  text.textContent = label;
  button.append(text);
  return button;
};

export { sidebarButton };
