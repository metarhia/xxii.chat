import { tileId } from './call-layout.js';
import { t } from './locale.js';

const TAG = 'xxii-call-grid';

const camerasOf = (grid) =>
  grid.querySelectorAll('.call-tile:not(.screen-tile)');

const dropTile = (tile) => {
  tile.clearVideo();
  tile.remove();
};

const registerGrid = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CallGrid extends globalThis.HTMLElement {
    #strip = null;
    #size = null;

    connectedCallback() {
      this.#ensure();
    }

    #ensure() {
      if (this.#strip) return;
      const strip = this.ownerDocument.createElement('div');
      strip.className = 'phone-strip';
      strip.tabIndex = 0;
      strip.setAttribute('aria-label', t('call.grid.others'));
      strip.setAttribute('role', 'region');
      strip.hidden = true;
      this.append(strip);
      this.#strip = strip;
    }

    retainCameras(endpoints) {
      const kept = new Map();
      for (const tile of camerasOf(this)) {
        const endpoint = tile.endpoint;
        if (endpoints.has(endpoint)) kept.set(endpoint, tile);
        else dropTile(tile);
      }
      return kept;
    }

    retainScreens(endpoints) {
      const kept = new Map();
      for (const tile of this.querySelectorAll('.screen-tile')) {
        const endpoint = tile.endpoint;
        if (endpoints.has(endpoint)) kept.set(endpoint, tile);
        else dropTile(tile);
      }
      return kept;
    }

    tile(endpoint, slot) {
      for (const tile of this.querySelectorAll('.call-tile')) {
        if (tile.endpoint === endpoint && tile.slot === slot) return tile;
      }
      return null;
    }

    remoteTiles(self) {
      const tiles = [];
      for (const tile of this.querySelectorAll('.call-tile')) {
        if (tile.endpoint && tile.endpoint !== self) tiles.push(tile);
      }
      return tiles;
    }

    showReaction(endpoint, text) {
      for (const tile of camerasOf(this)) {
        if (tile.endpoint === endpoint) tile.showReaction(text);
      }
    }

    paintSpeaking(levelOf) {
      for (const tile of camerasOf(this)) {
        const { speaking, level } = levelOf(tile.endpoint);
        tile.setSpeaking(speaking, level);
      }
    }

    paintStats(describe) {
      for (const tile of this.querySelectorAll('.call-tile')) {
        const view = describe(tile);
        if (view) tile.paintStats(view);
      }
    }

    watchSize(callback) {
      this.unwatchSize();
      const Observer = globalThis.ResizeObserver;
      if (typeof Observer !== 'function') return false;
      this.#size = new Observer(callback);
      this.#size.observe(this);
      return true;
    }

    unwatchSize() {
      this.#size?.disconnect();
      this.#size = null;
    }

    place(result, pin) {
      this.#ensure();
      const inset = result.inset ?? 8;
      const placed = new Map(result.tiles.map((tile) => [tile.id, tile]));
      this.dataset.layout = result.layout;
      const tray = this.#strip;
      tray.hidden = !result.strip;
      if (result.strip) {
        tray.style.top = `${result.strip.y + 8}px`;
        tray.style.height = `${result.strip.height}px`;
      }
      for (const tile of this.querySelectorAll('.call-tile')) {
        const id = tileId(tile.endpoint, tile.slot);
        const position = placed.get(id);
        tile.hidden = !position;
        tile.classList.toggle('pinned', id === pin);
        tile.classList.toggle('featured', position?.featured === true);
        if (position?.shape) tile.dataset.shape = position.shape;
        else delete tile.dataset.shape;
        const parent = position?.strip ? tray : this;
        if (tile.parentNode !== parent) parent.append(tile);
        if (!position) continue;
        tile.style.left = `${position.x + inset}px`;
        tile.style.top = `${position.y + (position.strip ? 0 : inset)}px`;
        tile.style.width = `${position.width}px`;
        tile.style.height = `${position.height}px`;
      }
    }

    disconnectedCallback() {
      const observer = this.#size;
      queueMicrotask(() => {
        if (this.isConnected) return;
        observer?.disconnect();
        if (this.#size === observer) this.#size = null;
      });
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
