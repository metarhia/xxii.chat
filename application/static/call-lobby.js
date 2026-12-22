import { createButton } from './record-panel.js';
import { createSideBar, createSideBody } from './call-side.js';
import { t } from './locale.js';

const TAG = 'xxii-call-lobby';

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CallLobby extends globalThis.HTMLElement {
    #ready = false;

    connectedCallback() {
      this.#mount();
    }

    prepare() {
      this.#mount();
    }

    #mount() {
      if (this.#ready) return;
      const doc = this.ownerDocument;
      const text = doc.createElement('p');
      text.setAttribute('role', 'status');
      text.textContent = t('call.lobby.wait');
      const body = createSideBody(text);
      const footer = createSideBar(
        createButton('cancel', t('call.lobby.cancel')),
      );
      this.append(body, footer);
      this.#ready = true;
    }
  }

  registry.define(TAG, CallLobby);
};

const createLobby = () => {
  register();
  const view = document.createElement(TAG);
  view.id = 'lobby';
  view.className = 'lobby';
  view.prepare();
  return view;
};

export { createLobby };
