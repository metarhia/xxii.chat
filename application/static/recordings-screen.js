const IN_CALL_TITLE = 'Use the record control in your call';
const OPEN = '.app[data-view="recordings"]';

const template = document.createElement('template');
template.innerHTML = `
  <header class="settings-header">
    <h2 class="settings-title">Recordings</h2>
    <button id="recordings-capture" class="link-btn" type="button">
      new capture
    </button>
    <button id="recordings-import" class="link-btn" type="button">
      import videos
    </button>
    <input
      id="recordings-files"
      type="file"
      accept="video/*,.m4v"
      multiple
      hidden
    />
    <button
      id="recordings-close"
      class="link-btn"
      type="button"
      title="Close recordings (Esc)"
      aria-label="Close recordings"
    >
      ×
    </button>
  </header>
  <div class="recordings-body">
    <p class="recordings-storage muted"></p>
    <p class="recordings-status muted hidden" role="status"></p>
    <p class="recordings-repair muted" role="status" hidden></p>
    <video
      class="recordings-player hidden"
      controls
      playsinline
      preload="metadata"
    ></video>
    <ul class="recordings-list list"></ul>
  </div>
`;

class RecordingsScreen extends globalThis.HTMLElement {
  #capture = null;
  #close = null;
  #captureBusy = false;

  connectedCallback() {
    if (!this.#capture) {
      this.append(template.content.cloneNode(true));
      this.#capture = this.querySelector('#recordings-capture');
      this.#close = this.querySelector('#recordings-close');
      const canRecord = typeof globalThis.MediaRecorder === 'function';
      this.#capture.classList.toggle('hidden', !canRecord);
      this.#paintCapture();
    }
    this.#capture.addEventListener('click', this.#act);
    this.#close.addEventListener('click', this.#act);
  }

  disconnectedCallback() {
    this.#capture?.removeEventListener('click', this.#act);
    this.#close?.removeEventListener('click', this.#act);
  }

  get isOpen() {
    return this.closest(OPEN) !== null;
  }

  set captureBusy(isBusy) {
    this.#captureBusy = isBusy;
    this.#paintCapture();
  }

  #paintCapture() {
    if (!this.#capture) return;
    this.#capture.disabled = this.#captureBusy;
    this.#capture.title = this.#captureBusy ? IN_CALL_TITLE : '';
  }

  #act = ({ currentTarget }) => {
    const type =
      currentTarget === this.#capture
        ? 'xxii-recordings-capture'
        : 'xxii-recordings-close';
    this.dispatchEvent(
      new globalThis.CustomEvent(type, { bubbles: true, composed: true }),
    );
  };
}

globalThis.customElements.define('xxii-recordings-screen', RecordingsScreen);
