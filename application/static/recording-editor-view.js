import { showHosted } from './view.js';

const TAG = 'xxii-recording-editor';
const CLOSE = 'xxii-recording-editor-close';

const markup = `
  <dialog class="recording-editor" aria-label="Edit recording">
    <header class="settings-header">
      <h2 class="settings-title" data-edit="title"></h2>
      <div class="recording-edit-header-actions">
        <button class="link-btn" type="button" data-edit="chapters">
          Chapters
        </button>
        <button class="link-btn" type="button" data-edit="publish">
          Save and publish…
        </button>
        <button
          class="link-btn"
          type="button"
          data-edit="close"
          aria-label="Close recording editor"
        >
          ×
        </button>
      </div>
    </header>
    <div class="recording-edit-content">
      <p data-edit="status" role="status"></p>
      <button class="link-btn" type="button" data-edit="retry" hidden>
        retry
      </button>
      <fieldset class="recording-edit-body" data-edit="body" hidden>
        <legend class="visually-hidden">Recording edit</legend>
        <div class="recording-edit-workspace">
          <div class="recording-edit-player">
            <div class="recording-edit-visual">
              <video
                playsinline
                preload="auto"
                aria-label="Recording preview"
              ></video>
              <canvas
                data-edit="frame"
                aria-label="Edited picture"
                hidden
              ></canvas>
            </div>
            <div class="recording-edit-row">
              <button
                class="link-btn recording-edit-icon"
                type="button"
                data-edit="play"
                aria-label="Play"
                title="Play"
              ></button>
              <span data-edit="time"></span>
            </div>
            <input
              class="recording-edit-scrub"
              type="range"
              min="0"
              step="1"
              value="0"
              aria-label="Source playhead"
              data-edit="scrub"
            />
          </div>
          <aside
            class="recording-edit-inspector"
            aria-label="Editing tools"
          >
            <div
              class="call-tablist"
              role="tablist"
              aria-label="Video editing"
            >
              <button
                id="recording-tab-cuts"
                class="call-tab open"
                type="button"
                role="tab"
                data-editor-tab="cuts"
                aria-controls="recording-panel-cuts"
                aria-selected="true"
              >
                Trim &amp; cut
              </button>
              <button
                id="recording-tab-clips"
                class="call-tab"
                type="button"
                role="tab"
                data-editor-tab="clips"
                aria-controls="recording-panel-clips"
                aria-selected="false"
                tabindex="-1"
              >
                Clips
              </button>
              <button
                id="recording-tab-picture"
                class="call-tab"
                type="button"
                role="tab"
                data-editor-tab="picture"
                aria-controls="recording-panel-picture"
                aria-selected="false"
                tabindex="-1"
              >
                Picture
              </button>
              <button
                id="recording-tab-output"
                class="call-tab"
                type="button"
                role="tab"
                data-editor-tab="output"
                aria-controls="recording-panel-output"
                aria-selected="false"
                tabindex="-1"
              >
                Output
              </button>
            </div>
            <div
              id="recording-panel-cuts"
              class="recording-edit-panel"
              role="tabpanel"
              aria-labelledby="recording-tab-cuts"
            >
              <div class="recording-edit-cut-columns" aria-hidden="true">
                <span>Start</span>
                <span>End</span>
                <span>Length</span>
              </div>
              <ul
                class="recording-edit-cuts"
                data-edit="cuts"
                aria-label="Cut ranges"
              ></ul>
              <div class="recording-edit-pause" data-edit="pause-controls">
                <label for="recording-pause-minimum">Minimum pause</label>
                <select id="recording-pause-minimum" data-edit="pause-minimum">
                  <option value="500">0.5 s</option>
                  <option value="1000" selected>1 s</option>
                  <option value="2000">2 s</option>
                  <option value="4000">4 s</option>
                </select>
                <button class="link-btn" type="button" data-edit="silence">
                  cut silent pauses
                </button>
              </div>
            </div>
            <div
              id="recording-panel-clips"
              class="recording-edit-panel"
              role="tabpanel"
              aria-labelledby="recording-tab-clips"
              hidden
            >
              <ol data-edit="clips" class="recording-edit-clips"></ol>
              <div class="recording-edit-row">
                <button
                  class="link-btn"
                  type="button"
                  data-edit="add-recording"
                  aria-haspopup="dialog"
                >
                  insert
                </button>
                <button
                  class="link-btn"
                  type="button"
                  data-edit="add-videos"
                >
                  upload
                </button>
                <input
                  type="file"
                  data-edit="video-files"
                  accept="video/*,.m4v"
                  multiple
                  hidden
                />
              </div>
            </div>
            <div
              id="recording-panel-picture"
              class="recording-edit-panel"
              role="tabpanel"
              aria-labelledby="recording-tab-picture"
              hidden
            >
              <div class="recording-edit-parameters">
                <label>
                  Aspect ratio
                  <select data-option="aspect">
                    <option value="">Original</option>
                    <option value="1:1">1:1 square</option>
                    <option value="1:2">1:2</option>
                    <option value="9:16">9:16 shorts</option>
                    <option value="2:3">2:3</option>
                    <option value="3:4">3:4</option>
                    <option value="4:5">4:5</option>
                    <option value="16:9">16:9</option>
                    <option value="4:3">4:3</option>
                    <option value="3:2">3:2</option>
                    <option value="2:1">2:1</option>
                    <option value="21:9">21:9</option>
                  </select>
                </label>
                <label>
                  Framing
                  <select data-option="framing">
                    <option value="fit">Fit inside</option>
                    <option value="fill">Fill and crop</option>
                  </select>
                </label>
                <label>
                  Rotation
                  <select data-option="rotation">
                    <option value="0">0°</option>
                    <option value="90">90°</option>
                    <option value="180">180°</option>
                    <option value="270">270°</option>
                  </select>
                </label>
                <label>
                  Mirror
                  <input
                    type="checkbox"
                    role="switch"
                    data-option="mirror"
                    aria-label="Mirror horizontally"
                  />
                </label>
                <label>
                  Crop left %
                  <input
                    type="number"
                    data-option="cropLeft"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
                <label>
                  Crop right %
                  <input
                    type="number"
                    data-option="cropRight"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
                <label>
                  Crop top %
                  <input
                    type="number"
                    data-option="cropTop"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
                <label>
                  Crop bottom %
                  <input
                    type="number"
                    data-option="cropBottom"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
              </div>
            </div>
            <div
              id="recording-panel-output"
              class="recording-edit-panel"
              role="tabpanel"
              aria-labelledby="recording-tab-output"
              hidden
            >
              <div class="recording-edit-parameters">
                <label class="recording-edit-speed">
                  <span>
                    Output speed <output data-edit="speed-value">1×</output>
                  </span>
                  <input
                    type="range"
                    min="0.5"
                    max="2"
                    step="0.05"
                    value="1"
                    data-edit="speed"
                    data-option="speed"
                    aria-label="Output speed"
                  />
                </label>
                <label>
                  Short edge limit
                  <select data-option="resolution">
                    <option value="0">Original</option>
                    <option value="240">240 px</option>
                    <option value="360">360 px</option>
                    <option value="480">480 px</option>
                    <option value="720">720 px</option>
                    <option value="1080">1080 px</option>
                    <option value="1440">1440 px</option>
                    <option value="2160">2160 px</option>
                  </select>
                </label>
                <label data-edit="cut-mode-label">
                  Cut mode
                  <select data-edit="cut-mode">
                    <option value="smart">Exact · re-encode cut edges</option>
                    <option value="copy">Lossless · whole GOPs</option>
                    <option value="encode">Frame-accurate · re-encode</option>
                  </select>
                </label>
                <label>
                  Quality
                  <select data-option="quality">
                    <option value="small">Smaller file</option>
                    <option value="standard" selected>Standard</option>
                    <option value="high">High</option>
                  </select>
                </label>
                <label>
                  Size limit (MB)
                  <input
                    type="number"
                    data-option="target"
                    min="0"
                    step="0.1"
                    placeholder="No limit"
                  />
                </label>
                <label>
                  Export
                  <select data-option="output">
                    <option value="video">Video with sound</option>
                    <option value="mute">Silent video</option>
                    <option value="audio">Audio only</option>
                  </select>
                </label>
              </div>
              <p class="muted" data-edit="format"></p>
            </div>
          </aside>
        </div>
        <section class="recording-edit-timeline" aria-label="Timeline">
          <div class="recording-timeline-toolbar">
            <button
              class="link-btn"
              type="button"
              data-edit="new-cut"
              aria-label="New cut"
              title="New cut"
            >
              <span>new cut</span>
            </button>
            <button
              class="link-btn recording-edit-icon"
              type="button"
              data-edit="undo"
              aria-label="Undo"
              title="Undo"
            ></button>
            <button
              class="link-btn recording-edit-icon"
              type="button"
              data-edit="redo"
              aria-label="Redo"
              title="Redo"
            ></button>
            <label class="recording-preview-speed" title="Preview speed">
              <span>Preview</span>
              <select data-edit="preview-speed" aria-label="Preview speed">
                <option value="0.5">0.5×</option>
                <option value="0.75">0.75×</option>
                <option value="1" selected>1×</option>
                <option value="1.25">1.25×</option>
                <option value="1.5">1.5×</option>
                <option value="1.75">1.75×</option>
                <option value="2">2×</option>
              </select>
            </label>
            <div
              class="recording-timeline-zoom"
              role="group"
              aria-label="Timeline zoom"
            >
              <button
                class="link-btn"
                type="button"
                data-edit="zoom-out"
                aria-label="Zoom out"
                title="Zoom out"
              >
                −
              </button>
              <output data-edit="zoom-level">1×</output>
              <button
                class="link-btn"
                type="button"
                data-edit="zoom-in"
                aria-label="Zoom in"
                title="Zoom in"
              >
                +
              </button>
              <button
                class="link-btn recording-edit-icon"
                type="button"
                data-edit="zoom-fit"
                aria-label="Fit timeline"
                title="Fit timeline"
              ></button>
            </div>
          </div>
          <div
            class="recording-timeline-viewport"
            data-edit="viewport"
            tabindex="0"
            role="region"
            aria-label="Scrollable timeline"
          >
            <div class="recording-timeline-strip" data-edit="strip">
              <div class="recording-timeline-lanes">
                <div
                  class="recording-timeline-ruler"
                  data-edit="ruler"
                  aria-hidden="true"
                ></div>
                <div class="recording-edit-track" data-edit="track">
                  <canvas
                    class="recording-edit-waveform"
                    data-edit="waveform"
                    aria-hidden="true"
                  ></canvas>
                  <div
                    class="recording-edit-cut-lane"
                    data-edit="cut-lane"
                  ></div>
                  <div
                    class="recording-edit-boundaries"
                    data-edit="boundaries"
                  ></div>
                  <button
                    class="recording-edit-handle"
                    type="button"
                    data-handle="cut-start"
                    aria-label="Cut start handle"
                    hidden
                  ></button>
                  <button
                    class="recording-edit-handle"
                    type="button"
                    data-handle="cut-end"
                    aria-label="Cut end handle"
                    hidden
                  ></button>
                </div>
                <div
                  class="recording-timeline-playhead"
                  data-edit="playhead"
                  aria-hidden="true"
                ></div>
              </div>
            </div>
          </div>
          <p
            class="muted recording-timeline-hint"
            data-edit="timeline-hint"
          >
            Drag to mark ranges. Save skips them. Save spans exports each
            one separately. Tap the ruler to seek.
          </p>
        </section>
        <p data-edit="validation" role="status" hidden></p>
        <div class="recording-edit-row recording-edit-save">
          <label>
            File name:
            <input type="text" data-edit="copy-title" />
          </label>
          <button class="link-btn" type="button" data-edit="discard">
            Discard
          </button>
          <button class="link-btn" type="button" data-edit="save">
            Save
          </button>
          <button
            class="link-btn"
            type="button"
            data-edit="save-spans"
            title="Save each marked range as a separate recording"
          >
            Save spans
          </button>
          <button class="link-btn" type="button" data-edit="save-as">
            Download
          </button>
        </div>
      </fieldset>
      <div data-edit="save-status" hidden>
        <div class="recording-edit-row">
          <progress
            data-edit="progress"
            aria-label="Saving edited copy"
          ></progress>
          <button class="link-btn" type="button" data-edit="cancel-save">
            cancel
          </button>
        </div>
      </div>
    </div>
    <dialog
      class="confirm recording-edit-insert"
      data-edit="insert-dialog"
      aria-labelledby="recording-insert-title"
    >
      <h2 class="confirm-title" id="recording-insert-title">
        Insert recording
      </h2>
      <ul data-edit="insert-list"></ul>
      <form class="confirm-actions" method="dialog">
        <button class="link-btn confirm-cancel" type="submit">Cancel</button>
      </form>
    </dialog>
  </dialog>
`;

const editorViewType = () => {
  const registry = globalThis.customElements;
  const known = registry.get(TAG);
  if (known) return known;
  const template = document.createElement('template');
  template.innerHTML = markup;

  class RecordingEditorView extends globalThis.HTMLElement {
    #dialog = null;
    #lifetime = null;

    get dialog() {
      if (!this.#dialog) {
        const content = template.content.cloneNode(true);
        this.#dialog = content.firstElementChild;
        this.append(content);
      }
      return this.#dialog;
    }

    connectedCallback() {
      if (this.#lifetime || !this.isConnected) return;
      this.#lifetime = new AbortController();
      const { signal } = this.#lifetime;
      const { dialog } = this;
      const close = dialog.querySelector('[data-edit="close"]');
      close.addEventListener('click', this.#requestClose, { signal });
      dialog.addEventListener(
        'cancel',
        (event) => {
          event.preventDefault();
          this.#requestClose();
        },
        { signal },
      );
    }

    disconnectedCallback() {
      this.#lifetime?.abort();
      this.#lifetime = null;
      this.#dialog?.close();
    }

    open() {
      showHosted(this, this.dialog);
    }

    close() {
      this.#dialog?.querySelector('[data-edit="insert-dialog"]').close();
      this.#dialog?.close();
      this.remove();
    }

    #requestClose = () => {
      this.dispatchEvent(
        new globalThis.CustomEvent(CLOSE, { bubbles: true, composed: true }),
      );
    };
  }

  registry.define(TAG, RecordingEditorView);
  return RecordingEditorView;
};

const createEditorView = () => {
  const View = editorViewType();
  return new View();
};

const cutRowOf = () => {
  const element = document.createElement('li');
  element.innerHTML = `
    <button class="link-btn" type="button" data-cut="select"></button>
    <input type="text" data-time="cut-start" />
    <input type="text" data-time="cut-end" />
    <span class="recording-edit-cut-length" tabindex="0"></span>
    <button class="link-btn" type="button" data-cut="remove">×</button>
  `;
  const marker = document.createElement('button');
  marker.type = 'button';
  marker.className = 'recording-edit-cut-range';
  return {
    element,
    marker,
    select: element.querySelector('[data-cut="select"]'),
    remove: element.querySelector('[data-cut="remove"]'),
    start: element.querySelector('[data-time="cut-start"]'),
    end: element.querySelector('[data-time="cut-end"]'),
    length: element.querySelector('.recording-edit-cut-length'),
    invalid: false,
  };
};

export { createEditorView, cutRowOf, CLOSE };
