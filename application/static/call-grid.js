import { tileId } from './call-layout.js';

const TAG = 'xxii-call-grid';

const registerGrid = () => {
  const registry = globalThis.customElements;
  if (registry.get(TAG)) return;

  class CallGrid extends globalThis.HTMLElement {
    #strip = null;

    connectedCallback() {
      if (this.#strip) return;
      const strip = this.ownerDocument.createElement('div');
      strip.className = 'phone-strip';
      strip.tabIndex = 0;
      strip.setAttribute('aria-label', 'Other call tiles');
      strip.setAttribute('role', 'region');
      strip.hidden = true;
      this.append(strip);
      this.#strip = strip;
    }

    place(result, pin) {
      const placed = new Map(result.tiles.map((tile) => [tile.id, tile]));
      this.dataset.layout = result.layout;
      const tray = this.#strip;
      tray.hidden = !result.strip;
      if (result.strip) {
        tray.style.top = `${result.strip.y + 8}px`;
        tray.style.height = `${result.strip.height}px`;
      }
      for (const tile of this.querySelectorAll('.call-tile')) {
        const id = tileId(tile.dataset.endpoint, tile.dataset.slot);
        const position = placed.get(id);
        tile.hidden = !position;
        tile.classList.toggle('pinned', id === pin);
        tile.classList.toggle('featured', position?.featured === true);
        const parent = position?.strip ? tray : this;
        if (tile.parentNode !== parent) parent.append(tile);
        if (!position) continue;
        tile.style.left = `${position.x + 8}px`;
        tile.style.top = `${position.y + (position.strip ? 0 : 8)}px`;
        tile.style.width = `${position.width}px`;
        tile.style.height = `${position.height}px`;
      }
    }
  }
  registry.define(TAG, CallGrid);
};

const createCallGrid = () => {
  registerGrid();
  const grid = document.createElement(TAG);
  grid.className = 'call-grid';
  return grid;
};

export { createCallGrid };
