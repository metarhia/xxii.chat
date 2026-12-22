import { element, button, showHosted } from './view.js';
import { t } from './locale.js';

const COLLECTION_TAG = 'xxii-collection-dialog';

const collectionDialogType = () => {
  const registry = globalThis.customElements;
  const known = registry.get(COLLECTION_TAG);
  if (known) return known;

  class CollectionDialog extends globalThis.HTMLElement {
    #dialog = null;
    #lifetime = null;

    open(title, build) {
      const dialog = element('dialog', 'collection-dialog');
      const header = element('header');
      const dismiss = () => dialog.close();
      const close = button('×', dismiss);
      close.setAttribute('aria-label', t('shell.dialog.close'));
      header.append(element('h2', '', title), close);
      const body = element('div', 'collection-body');
      dialog.setAttribute('aria-label', title);
      dialog.append(header, body);
      build(body, dismiss);
      this.#dialog = dialog;
      this.#lifetime = new AbortController();
      const { signal } = this.#lifetime;
      dialog.addEventListener(
        'click',
        (event) => {
          if (event.target === dialog) dismiss();
        },
        { signal },
      );
      dialog.addEventListener(
        'close',
        () => {
          this.remove();
          dialog.remove();
        },
        { signal },
      );
      this.append(dialog);
      showHosted(this, dialog, signal);
      return dialog;
    }

    disconnectedCallback() {
      this.#lifetime?.abort();
      this.#dialog?.close();
    }
  }
  registry.define(COLLECTION_TAG, CollectionDialog);
  return CollectionDialog;
};

const openCollection = (title, build) => {
  const Dialog = collectionDialogType();
  return new Dialog().open(title, build);
};

const openInline = (host, title, build, trigger) => {
  let panel = element('section', 'inline-media');
  panel.setAttribute('aria-label', title);
  panel.tabIndex = -1;
  panel.append(element('strong', '', title));
  let opener = trigger;
  let release;
  const close = (restoreFocus = false) => {
    if (!panel) return false;
    release();
    release = null;
    panel.remove();
    panel = null;
    opener?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) opener?.focus({ preventScroll: true });
    opener = null;
    return true;
  };
  release = build(panel, close);
  host.append(panel);
  opener?.setAttribute('aria-expanded', 'true');
  const focus = panel.querySelector('[autofocus]') ?? panel;
  focus.focus();
  return close;
};

export { openCollection, openInline };
