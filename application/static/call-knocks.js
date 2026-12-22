import { t } from './locale.js';
import { userName } from './names.js';
import { createButton } from './record-panel.js';
import { emit } from './view.js';

const TAG = 'xxii-call-knocks';

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CallKnocks extends globalThis.HTMLElement {
    #connection = null;

    connectedCallback() {
      if (this.#connection) return;
      this.#connection = new AbortController();
      this.addEventListener('click', this.#click, {
        signal: this.#connection.signal,
      });
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.#connection?.abort();
        this.#connection = null;
      });
    }

    paint(items) {
      const seen = new Set();
      for (const item of items) {
        seen.add(item.endpoint);
        let toast = null;
        for (const node of this.children) {
          if (node.dataset.endpoint === item.endpoint) toast = node;
        }
        const nick = userName(item.nick) || t('call.someone.low');
        const text = t('call.knock.wants', { name: nick });
        if (!toast) {
          this.append(this.#toast(item, text));
          continue;
        }
        const label = toast.querySelector('p');
        if (label) label.textContent = text;
      }
      const stale = [];
      for (const node of this.children) {
        if (!seen.has(node.dataset.endpoint)) stale.push(node);
      }
      for (const node of stale) node.remove();
    }

    #toast(item, text) {
      const doc = this.ownerDocument;
      const toast = doc.createElement('aside');
      toast.className = 'knock';
      toast.dataset.endpoint = item.endpoint;
      const label = doc.createElement('p');
      label.textContent = text;
      const actions = doc.createElement('div');
      actions.className = 'knock-actions';
      const admit = createButton('admit', t('call.knock.admit'));
      const deny = createButton('deny', t('call.knock.deny'));
      actions.append(admit, deny);
      toast.append(label, actions);
      return toast;
    }

    #click = (event) => {
      const button = event.target.closest('[data-action]');
      if (!button || !this.contains(button)) return;
      const host = button.closest('[data-endpoint]');
      const endpoint = host?.dataset.endpoint ?? '';
      emit(this, 'xxii-call-action', {
        action: button.dataset.action,
        endpoint,
      });
    };
  }

  registry.define(TAG, CallKnocks);
};

const createKnocks = () => {
  register();
  const root = document.createElement(TAG);
  root.id = 'knock-toasts';
  return root;
};

export { createKnocks };
