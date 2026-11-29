const TAG = 'xxii-call-stage';

const registerStage = () => {
  const registry = globalThis.customElements;
  if (registry.get(TAG)) return;

  class CallStageView extends globalThis.HTMLElement {
    connectedCallback() {
      this.addEventListener('contextmenu', this.#openMenu);
      this.addEventListener('dblclick', this.#pin);
    }

    disconnectedCallback() {
      this.removeEventListener('contextmenu', this.#openMenu);
      this.removeEventListener('dblclick', this.#pin);
    }

    #openMenu = (event) => {
      const tile = event.target.closest('.call-tile');
      if (!tile) return;
      event.preventDefault();
      const detail = { tile, x: event.clientX, y: event.clientY };
      this.dispatchEvent(new CustomEvent('xxii-call-tile-menu', { detail }));
    };

    #pin = (event) => {
      if (event.target.closest('button, select')) return;
      const tile = event.target.closest('.call-tile');
      if (!tile) return;
      const { endpoint, slot = 'camera' } = tile.dataset;
      const detail = { endpoint, slot };
      this.dispatchEvent(new CustomEvent('xxii-call-tile-pin', { detail }));
    };
  }
  registry.define(TAG, CallStageView);
};

const createStageView = () => {
  registerStage();
  const host = document.createElement(TAG);
  host.className = 'call-stage';
  return host;
};

export { createStageView };
