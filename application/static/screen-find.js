import { createIcon } from './icons.js';

const findButton = (doc, label, id = '') => {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn';
  if (id) button.id = id;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', 'false');
  button.append(createIcon('search', doc));
  return button;
};

const findField = (doc, placeholder, id = '') => {
  const bar = doc.createElement('div');
  bar.className = 'search hidden';
  const input = doc.createElement('input');
  input.type = 'search';
  if (id) input.id = id;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  bar.append(input);
  return { bar, input };
};

class ScreenFind {
  #pointer = false;

  constructor(doc, button, bar, input, keep) {
    this.doc = doc;
    this.button = button;
    this.bar = bar;
    this.input = input;
    this.keep = keep;
    this.onInput = () => {};
    this.onClose = () => {};
  }

  connect(signal) {
    this.#pointer = false;
    this.input.addEventListener(
      'input',
      () => {
        this.onInput(this.input.value.trim().toLowerCase());
      },
      { signal },
    );
    this.bar.addEventListener('focusout', this.#blur, { signal });
    this.doc.addEventListener(
      'pointerdown',
      ({ target }) => {
        this.#pointer = target.closest(this.keep) !== null;
      },
      { signal, capture: true },
    );
    this.doc.addEventListener(
      'keydown',
      (event) => {
        if (!event.isComposing && !event.target.closest?.('dialog')) {
          this.#pointer = false;
        }
      },
      { signal },
    );
    this.doc.defaultView.addEventListener(
      'blur',
      () => {
        if (this.open && this.input.value.trim() === '') this.onClose();
      },
      { signal },
    );
  }

  get open() {
    return !this.bar.classList.contains('hidden');
  }

  set open(value) {
    this.bar.classList.toggle('hidden', !value);
    this.button.classList.toggle('active', value);
    this.button.setAttribute('aria-pressed', String(value));
    if (!value) this.input.value = '';
  }

  focus() {
    this.input.focus();
  }

  get focused() {
    return this.doc.activeElement === this.input;
  }

  #blur = ({ relatedTarget }) => {
    const isPointer = this.#pointer;
    this.#pointer = false;
    if (relatedTarget) {
      if (!relatedTarget.closest(this.keep)) this.onClose();
    } else if (!isPointer) {
      queueMicrotask(() => {
        if (this.button.isConnected && !this.focused) this.onClose();
      });
    }
  };
}

export { findButton, findField, ScreenFind };
