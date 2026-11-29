import { emit } from './view.js';

const markup = `
  <dialog class="confirm video-share" aria-label="Share video">
    <header>
      <h2>Share video</h2>
      <button
        class="link-btn"
        type="button"
        data-share="close"
        aria-label="Close video sharing"
      >
        ×
      </button>
    </header>
    <p data-share="status" role="status">Checking video pieces…</p>
    <progress max="1" value="0" aria-label="Preparing video link"></progress>
    <div data-share="details" hidden>
      <label>
        Video link
        <input type="url" readonly />
      </label>
      <div class="watch-actions">
        <button type="button" class="link-btn" data-share="copy">
          copy link
        </button>
        <a class="link-btn" target="_blank" rel="noopener noreferrer">
          open player
        </a>
        <button type="button" class="link-btn" data-share="stop">
          stop seeding here
        </button>
      </div>
    </div>
  </dialog>
`;

const Element = globalThis.HTMLElement ?? class {};

class VideoShareDialog extends Element {
  #dialog = null;
  #status = null;
  #details = null;
  #input = null;
  #watch = null;
  #progress = null;

  connectedCallback() {
    if (this.#dialog) return;
    this.innerHTML = markup;
    this.#dialog = this.querySelector('dialog');
    this.#status = this.querySelector('[data-share="status"]');
    this.#details = this.querySelector('[data-share="details"]');
    this.#input = this.querySelector('input');
    this.#watch = this.querySelector('a');
    this.#progress = this.querySelector('progress');
    this.querySelector('[data-share="close"]').addEventListener('click', () => {
      this.#dialog.close();
    });
    this.#dialog.addEventListener(
      'close',
      () => {
        emit(this, 'xxii-video-share-close');
      },
      { once: true },
    );
    this.querySelector('[data-share="copy"]').addEventListener(
      'click',
      this.#copy,
    );
    this.querySelector('[data-share="stop"]').addEventListener('click', () => {
      emit(this, 'xxii-video-share-stop');
    });
  }

  open() {
    this.#dialog.showModal();
  }

  close() {
    this.#dialog?.close();
  }

  showLink(url) {
    this.#input.value = url;
    this.#watch.href = url;
    this.#details.hidden = false;
    this.#progress.hidden = true;
  }

  hideProgress() {
    this.#progress.hidden = true;
  }

  set status(text) {
    this.#status.textContent = text;
  }

  set progress(value) {
    this.#progress.value = value;
  }

  #copy = async () => {
    const input = this.#input;
    try {
      await navigator.clipboard.writeText(input.value);
      this.status = 'Video link copied.';
    } catch {
      input.focus();
      input.select();
      this.status = 'Select and copy the video link.';
    }
  };
}

if (globalThis.customElements) {
  globalThis.customElements.define('xxii-video-share', VideoShareDialog);
}
