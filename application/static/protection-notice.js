import { fill } from './locale-view.js';

const markup = `<p class="protection-label"></p><p
  class="protection-warning"
  role="alert"
></p><p class="protection-warning" data-part="actions" hidden>
  <button class="link-btn" type="button" data-act="retry" hidden
    data-t="shell.protection.retry"></button>
  <button class="link-btn" type="button" data-act="review" hidden
    data-t="shell.protection.review"></button>
</p>`;

const Element = globalThis.HTMLElement ?? class {};

class ProtectionNotice extends Element {
  #label = null;
  #warning = null;
  #actions = null;
  #retry = null;
  #review = null;
  #blocking = null;
  #board = null;
  #listener = null;

  connectedCallback() {
    if (!this.#label) {
      this.innerHTML = markup;
      fill(this);
      this.#label = this.querySelector('.protection-label');
      this.#warning = this.querySelector('.protection-warning');
      this.#actions = this.querySelector('[data-part="actions"]');
      this.#retry = this.querySelector('[data-act="retry"]');
      this.#review = this.querySelector('[data-act="review"]');
      this.addEventListener('click', this.#click);
    }
    this.#subscribe();
    this.paint(this.#board?.summary ?? null);
  }

  disconnectedCallback() {
    this.#unsubscribe();
  }

  set board(board) {
    this.#unsubscribe();
    this.#board = board;
    if (this.isConnected) this.#subscribe();
    this.paint(board?.summary ?? null);
  }

  #subscribe() {
    const board = this.#board;
    if (!board || this.#listener) return;
    this.#listener = (summary) => this.paint(summary);
    board.on('change', this.#listener);
  }

  #unsubscribe() {
    if (this.#board && this.#listener) {
      this.#board.off('change', this.#listener);
    }
    this.#listener = null;
  }

  #click = ({ target }) => {
    const act = target.closest?.('button[data-act]')?.dataset.act;
    const blocking = this.#blocking;
    if (!blocking || (act !== 'retry' && act !== 'review')) return;
    const { name, code } = blocking;
    if (act === 'retry') this.#board?.retry(name);
    const detail = act === 'retry' ? name : { name, code };
    const init = { bubbles: true, composed: true, detail };
    this.dispatchEvent(new CustomEvent(`xxii-protection-${act}`, init));
  };

  paint(summary) {
    if (!this.#label) return;
    const { level = 'idle', label = '', notice = '' } = summary ?? {};
    const blocking = summary?.blocking ?? null;
    this.#blocking = blocking;
    this.#retry.hidden = blocking?.retry !== true;
    this.#review.hidden = blocking?.review !== true;
    this.#actions.hidden = this.#retry.hidden && this.#review.hidden;
    const isQuiet = this.dataset.view === 'notice';
    const hasLabel = label !== '' && !isQuiet;
    const hasNotice = notice !== '';
    this.#label.textContent = hasLabel ? label : '';
    this.#label.hidden = !hasLabel;
    this.#warning.textContent = notice;
    this.#warning.hidden = !hasNotice;
    this.dataset.level = level;
    this.hidden = !hasLabel && !hasNotice;
  }
}

if (globalThis.customElements) {
  globalThis.customElements.define('xxii-protection', ProtectionNotice);
}
