import { cloneTemplate, showHosted } from './view.js';

const TAG = 'xxii-confirm';
const CONFIRMED = 'confirm';

const markup = `
  <dialog class="confirm">
    <form method="dialog">
      <h2 class="confirm-title"></h2>
      <div class="confirm-body"></div>
      <div class="confirm-actions">
        <button
          class="link-btn confirm-cancel"
          type="submit"
          value="cancel"
          autofocus
        >
          cancel
        </button>
        <button
          class="link-btn confirm-action"
          type="submit"
          value="confirm"
        ></button>
      </div>
    </form>
  </dialog>
`;

const canShowModal = () =>
  typeof globalThis.HTMLDialogElement?.prototype.showModal === 'function';

const createLine = (text) => {
  const line = document.createElement('p');
  line.textContent = text;
  return line;
};

const build = ({ title, lines, action }) => {
  const template = document.createElement('template');
  template.innerHTML = markup;
  const dialog = cloneTemplate(template, 'dialog');
  dialog.setAttribute('aria-label', title);
  dialog.querySelector('.confirm-title').textContent = title;
  dialog.querySelector('.confirm-body').append(...lines.map(createLine));
  dialog.querySelector('.confirm-action').textContent = action;
  return dialog;
};

const confirmDialogType = () => {
  const registry = globalThis.customElements;
  const known = registry.get(TAG);
  if (known) return known;

  class ConfirmDialog extends globalThis.HTMLElement {
    #finish = null;

    ask(options) {
      const dialog = build(options);
      const lifetime = new AbortController();
      const { signal } = lifetime;
      const { promise, resolve } = Promise.withResolvers();
      this.#finish = (confirmed) => {
        this.#finish = null;
        lifetime.abort();
        dialog.close();
        this.remove();
        resolve(confirmed);
      };
      dialog.addEventListener(
        'close',
        () => this.#finish?.(dialog.returnValue === CONFIRMED),
        { signal },
      );
      try {
        this.append(dialog);
        showHosted(this, dialog, signal);
        dialog.querySelector('.confirm-cancel').focus();
      } catch (error) {
        this.#finish?.(false);
        throw error;
      }
      return promise;
    }

    disconnectedCallback() {
      this.#finish?.(false);
    }
  }
  registry.define(TAG, ConfirmDialog);
  return ConfirmDialog;
};

const askConfirm = async (options) => {
  if (globalThis.customElements && canShowModal()) {
    const Dialog = confirmDialogType();
    return new Dialog().ask(options);
  }
  return window.confirm(`${options.title}\n${options.lines.join('\n')}`);
};

export { askConfirm };
