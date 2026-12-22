import { fill } from './locale-view.js';
import { showHosted } from './view.js';

const TAG = 'xxii-recording-editor';
const CLOSE = 'xxii-recording-editor-close';

const markup = `
  <dialog class="recording-editor" data-t-aria="recording.editor.label">
    <header class="settings-header">
      <h2 class="settings-title" data-edit="title"></h2>
      <div class="recording-edit-header-actions">
        <button
          class="link-btn"
          type="button"
          data-edit="chapters"
          data-t="recording.editor.chapters"
        ></button>
        <button
          class="link-btn"
          type="button"
          data-edit="publish"
          data-t="recording.editor.publish"
        ></button>
        <button
          class="link-btn"
          type="button"
          data-edit="close"
          data-t-aria="recording.editor.close"
        >
          ×
        </button>
      </div>
    </header>
    <div class="recording-edit-content">
      <p data-edit="status" role="status"></p>
      <button
        class="link-btn"
        type="button"
        data-edit="retry"
        data-t="recording.editor.retry"
        hidden
      ></button>
      <fieldset class="recording-edit-body" data-edit="body" hidden>
        <legend
          class="visually-hidden"
          data-t="recording.editor.legend"
        ></legend>
        <div class="recording-edit-workspace">
          <div class="recording-edit-player">
            <div class="recording-edit-visual">
              <video
                playsinline
                preload="auto"
                data-t-aria="recording.editor.preview"
              ></video>
              <canvas
                data-edit="frame"
                data-t-aria="recording.editor.picture"
                hidden
              ></canvas>
            </div>
            <div class="recording-edit-row">
              <button
                class="link-btn recording-edit-icon"
                type="button"
                data-edit="play"
                data-t-aria="recording.editor.play"
                data-t-title="recording.editor.play"
              ></button>
              <span data-edit="time"></span>
            </div>
            <input
              class="recording-edit-scrub"
              type="range"
              min="0"
              step="1"
              value="0"
              data-t-aria="recording.editor.scrub"
              data-edit="scrub"
            />
          </div>
          <aside
            class="recording-edit-inspector"
            data-t-aria="recording.editor.tools"
          >
            <div
              class="call-tablist"
              role="tablist"
              data-t-aria="recording.editor.tabs"
            >
              <button
                id="recording-tab-cuts"
                class="call-tab open"
                type="button"
                role="tab"
                data-editor-tab="cuts"
                aria-controls="recording-panel-cuts"
                aria-selected="true"
                data-t="recording.editor.tab.cuts"
              ></button>
              <button
                id="recording-tab-clips"
                class="call-tab"
                type="button"
                role="tab"
                data-editor-tab="clips"
                aria-controls="recording-panel-clips"
                aria-selected="false"
                tabindex="-1"
                data-t="recording.editor.tab.clips"
              ></button>
              <button
                id="recording-tab-picture"
                class="call-tab"
                type="button"
                role="tab"
                data-editor-tab="picture"
                aria-controls="recording-panel-picture"
                aria-selected="false"
                tabindex="-1"
                data-t="recording.editor.tab.picture"
              ></button>
              <button
                id="recording-tab-output"
                class="call-tab"
                type="button"
                role="tab"
                data-editor-tab="output"
                aria-controls="recording-panel-output"
                aria-selected="false"
                tabindex="-1"
                data-t="recording.editor.tab.output"
              ></button>
            </div>
            <div
              id="recording-panel-cuts"
              class="recording-edit-panel"
              role="tabpanel"
              aria-labelledby="recording-tab-cuts"
            >
              <div class="recording-edit-cut-columns" aria-hidden="true">
                <span data-t="recording.editor.start"></span>
                <span data-t="recording.editor.end"></span>
                <span data-t="recording.editor.length"></span>
              </div>
              <ul
                class="recording-edit-cuts"
                data-edit="cuts"
                data-t-aria="recording.editor.cutRanges"
              ></ul>
              <div class="recording-edit-pause" data-edit="pause-controls">
                <label
                  for="recording-pause-minimum"
                  data-t="recording.editor.minPause"
                ></label>
                <select id="recording-pause-minimum" data-edit="pause-minimum">
                  <option value="500" data-t="recording.editor.pause.half">
                  </option>
                  <option
                    value="1000"
                    selected
                    data-t="recording.editor.pause.one"
                  ></option>
                  <option value="2000" data-t="recording.editor.pause.two">
                  </option>
                  <option value="4000" data-t="recording.editor.pause.four">
                  </option>
                </select>
                <button
                  class="link-btn"
                  type="button"
                  data-edit="silence"
                  data-t="recording.editor.cutSilence"
                ></button>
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
                  data-t="recording.editor.insert"
                ></button>
                <button
                  class="link-btn"
                  type="button"
                  data-edit="add-videos"
                  data-t="recording.editor.upload"
                ></button>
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
                  <span data-t="recording.editor.aspect"></span>
                  <select data-option="aspect">
                    <option
                      value=""
                      data-t="recording.editor.aspect.original"
                    ></option>
                    <option
                      value="1:1"
                      data-t="recording.editor.aspect.square"
                    ></option>
                    <option value="1:2">1:2</option>
                    <option
                      value="9:16"
                      data-t="recording.editor.aspect.shorts"
                    ></option>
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
                  <span data-t="recording.editor.framing"></span>
                  <select data-option="framing">
                    <option
                      value="fit"
                      data-t="recording.editor.framing.fit"
                    ></option>
                    <option
                      value="fill"
                      data-t="recording.editor.framing.fill"
                    ></option>
                  </select>
                </label>
                <label>
                  <span data-t="recording.editor.rotation"></span>
                  <select data-option="rotation">
                    <option value="0">0°</option>
                    <option value="90">90°</option>
                    <option value="180">180°</option>
                    <option value="270">270°</option>
                  </select>
                </label>
                <label>
                  <span data-t="recording.editor.mirror"></span>
                  <input
                    type="checkbox"
                    role="switch"
                    data-option="mirror"
                    data-t-aria="recording.editor.mirrorAria"
                  />
                </label>
                <label>
                  <span data-t="recording.editor.cropLeft"></span>
                  <input
                    type="number"
                    data-option="cropLeft"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
                <label>
                  <span data-t="recording.editor.cropRight"></span>
                  <input
                    type="number"
                    data-option="cropRight"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
                <label>
                  <span data-t="recording.editor.cropTop"></span>
                  <input
                    type="number"
                    data-option="cropTop"
                    min="0"
                    max="95"
                    step="0.1"
                  />
                </label>
                <label>
                  <span data-t="recording.editor.cropBottom"></span>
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
                    <span data-t="recording.editor.speed"></span>
                    <output data-edit="speed-value">1×</output>
                  </span>
                  <input
                    type="range"
                    min="0.5"
                    max="2"
                    step="0.05"
                    value="1"
                    data-edit="speed"
                    data-option="speed"
                    data-t-aria="recording.editor.speed"
                  />
                </label>
                <label>
                  <span data-t="recording.editor.shortEdge"></span>
                  <select data-option="resolution">
                    <option
                      value="0"
                      data-t="recording.editor.aspect.original"
                    ></option>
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
                  <span data-t="recording.editor.cutMode"></span>
                  <select data-edit="cut-mode">
                    <option
                      value="smart"
                      data-t="recording.editor.cut.smart"
                    ></option>
                    <option
                      value="copy"
                      data-t="recording.editor.cut.copy"
                    ></option>
                    <option
                      value="encode"
                      data-t="recording.editor.cut.encode"
                    ></option>
                  </select>
                </label>
                <label>
                  <span data-t="recording.editor.quality"></span>
                  <select data-option="quality">
                    <option
                      value="small"
                      data-t="recording.editor.quality.small"
                    ></option>
                    <option
                      value="standard"
                      selected
                      data-t="recording.editor.quality.standard"
                    ></option>
                    <option
                      value="high"
                      data-t="recording.editor.quality.high"
                    ></option>
                  </select>
                </label>
                <label>
                  <span data-t="recording.editor.sizeLimit"></span>
                  <input
                    type="number"
                    data-option="target"
                    min="0"
                    step="0.1"
                    data-t-placeholder="recording.editor.noLimit"
                  />
                </label>
                <label>
                  <span data-t="recording.editor.export"></span>
                  <select data-option="output">
                    <option
                      value="video"
                      data-t="recording.editor.export.video"
                    ></option>
                    <option
                      value="mute"
                      data-t="recording.editor.export.mute"
                    ></option>
                    <option
                      value="audio"
                      data-t="recording.editor.export.audio"
                    ></option>
                  </select>
                </label>
              </div>
              <p class="muted" data-edit="format"></p>
            </div>
          </aside>
        </div>
        <section
          class="recording-edit-timeline"
          data-t-aria="recording.editor.timeline"
        >
          <div class="recording-timeline-toolbar">
            <button
              class="link-btn"
              type="button"
              data-edit="new-cut"
              data-t-aria="recording.editor.newCut"
              data-t-title="recording.editor.newCut"
            >
              <span data-t="recording.editor.newCutLabel"></span>
            </button>
            <button
              class="link-btn recording-edit-icon"
              type="button"
              data-edit="undo"
              data-t-aria="recording.editor.undo"
              data-t-title="recording.editor.undo"
            ></button>
            <button
              class="link-btn recording-edit-icon"
              type="button"
              data-edit="redo"
              data-t-aria="recording.editor.redo"
              data-t-title="recording.editor.redo"
            ></button>
            <label
              class="recording-preview-speed"
              data-t-title="recording.editor.previewSpeed"
            >
              <span data-t="recording.editor.previewLabel"></span>
              <select
                data-edit="preview-speed"
                data-t-aria="recording.editor.previewSpeed"
              >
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
              data-t-aria="recording.editor.zoom"
            >
              <button
                class="link-btn"
                type="button"
                data-edit="zoom-out"
                data-t-aria="recording.editor.zoomOut"
                data-t-title="recording.editor.zoomOut"
              >
                −
              </button>
              <output data-edit="zoom-level">1×</output>
              <button
                class="link-btn"
                type="button"
                data-edit="zoom-in"
                data-t-aria="recording.editor.zoomIn"
                data-t-title="recording.editor.zoomIn"
              >
                +
              </button>
              <button
                class="link-btn recording-edit-icon"
                type="button"
                data-edit="zoom-fit"
                data-t-aria="recording.editor.zoomFit"
                data-t-title="recording.editor.zoomFit"
              ></button>
            </div>
          </div>
          <div
            class="recording-timeline-viewport"
            data-edit="viewport"
            tabindex="0"
            role="region"
            data-t-aria="recording.editor.scroll"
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
                    data-t-aria="recording.editor.cutStart"
                    hidden
                  ></button>
                  <button
                    class="recording-edit-handle"
                    type="button"
                    data-handle="cut-end"
                    data-t-aria="recording.editor.cutEnd"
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
            data-t="recording.editor.hint"
          ></p>
        </section>
        <p data-edit="validation" role="status" hidden></p>
        <div class="recording-edit-row recording-edit-save">
          <label>
            <span data-t="recording.editor.fileName"></span>
            <input type="text" data-edit="copy-title" />
          </label>
          <button
            class="link-btn"
            type="button"
            data-edit="discard"
            data-t="recording.editor.discard"
          ></button>
          <button
            class="link-btn"
            type="button"
            data-edit="save"
            data-t="recording.editor.save"
          ></button>
          <button
            class="link-btn"
            type="button"
            data-edit="save-spans"
            data-t="recording.editor.saveSpans"
            data-t-title="recording.editor.saveSpansTitle"
          ></button>
          <button
            class="link-btn"
            type="button"
            data-edit="save-as"
            data-t="recording.editor.download"
          ></button>
        </div>
      </fieldset>
      <div data-edit="save-status" hidden>
        <div class="recording-edit-row">
          <progress
            data-edit="progress"
            data-t-aria="recording.editor.savingCopy"
          ></progress>
          <button
            class="link-btn"
            type="button"
            data-edit="cancel-save"
            data-t="recording.editor.cancel"
          ></button>
        </div>
      </div>
    </div>
    <dialog
      class="confirm recording-edit-insert"
      data-edit="insert-dialog"
      aria-labelledby="recording-insert-title"
    >
      <h2
        class="confirm-title"
        id="recording-insert-title"
        data-t="recording.editor.insertTitle"
      ></h2>
      <ul data-edit="insert-list"></ul>
      <form class="confirm-actions" method="dialog">
        <button
          class="link-btn confirm-cancel"
          type="submit"
          data-t="recording.editor.insertCancel"
        ></button>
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
        fill(this);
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
