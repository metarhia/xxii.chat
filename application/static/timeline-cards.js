import { createButton } from './record-panel.js';
import { t } from './locale.js';

const CALL = 'xxii-call-card';
const RECORDING = 'xxii-recording-card';

const register = (tag, className) => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(tag)) return;

  class TimelineCard extends globalThis.HTMLElement {
    #label = null;

    connectedCallback() {
      this.#mount();
    }

    paint({ id, label, action, watch }) {
      this.#mount();
      this.dataset.id = id;
      this.#label.textContent = label;
      for (const node of [...this.children]) {
        if (node !== this.#label) node.remove();
      }
      if (action) this.append(createButton(action.action, action.label));
      if (action?.action === 'join-call') {
        this.append(createButton('join-video', t('chat.card.joinVideo')));
      }
      if (!watch) return;
      const link = createButton('watch-recording', watch.label);
      link.dataset.ids = watch.ids;
      this.append(link);
    }

    #mount() {
      if (this.#label) return;
      this.classList.add('call-card');
      if (className) this.classList.add(className);
      const label = this.ownerDocument.createElement('span');
      this.append(label);
      this.#label = label;
    }
  }

  registry.define(tag, TimelineCard);
};

register(CALL, '');
register(RECORDING, 'recording-card');
