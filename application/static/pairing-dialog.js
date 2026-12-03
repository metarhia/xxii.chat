import { element, emit } from './view.js';
import { inspectText } from './pairing-link.js';
import { canScan, startScan } from './pairing-scan.js';
import { errorText, countdown, mergeSummary } from './pairing-text.js';
import { SAS_DIGITS, buildWait, buildReview } from './pairing-review.js';
import { buildDone, screenOf, keyOf } from './pairing-review.js';

const TITLES = { link: 'Link a new device', join: 'Join another device' };
const WRONG_ORIGIN =
  'This invitation belongs to another XXII address. Open it there to link ' +
  'a device on that address.';

const markup = `
  <dialog class="confirm pairing" aria-label="Link devices">
    <header>
      <h2 data-p="title"></h2>
      <button class="link-btn" type="button" data-act="close"
        aria-label="Close">×</button>
    </header>
    <p data-p="message" role="status" hidden></p>
    <p data-p="merge-status" role="status" hidden></p>
    <section data-screen="choose" hidden>
      <div class="watch-actions">
        <button class="link-btn" type="button" data-act="invite-qr">
          Show QR code
        </button>
        <button class="link-btn" type="button" data-act="invite-link">
          Create link
        </button>
        <button class="link-btn" type="button" data-act="invite-code">
          Show code
        </button>
      </div>
      <div data-p="peers"></div>
    </section>
    <section data-screen="join" hidden>
      <div data-p="offer"></div>
      <label>
        Invitation link or QR text
        <textarea data-p="text" rows="3" spellcheck="false"
          autocomplete="off"></textarea>
      </label>
      <label>
        Code from the other device
        <input data-p="code" inputmode="numeric" autocomplete="off"
          maxlength="9" />
      </label>
      <p data-p="where" class="hint"></p>
      <fieldset class="pairing-policy">
        <legend>Data on this device</legend>
        <label>
          <input type="radio" name="policy" value="merge" disabled />
          Merge eligible personal data
        </label>
        <label>
          <input type="radio" name="policy" value="replace" checked />
          Replace the active account and keep the previous data on this device
        </label>
        <p data-p="merge-summary" class="hint" hidden></p>
      </fieldset>
      <video data-p="video" playsinline muted hidden></video>
      <div class="watch-actions">
        <button class="link-btn" type="button" data-act="scan" hidden>
          Scan QR code
        </button>
        <button class="link-btn confirm-action" type="button"
          data-act="join">Join</button>
      </div>
    </section>
    <section data-screen="flow" hidden></section>
    <div class="watch-actions" data-p="footer">
      <button class="link-btn" type="button" data-act="cancel" hidden>
        Cancel pairing
      </button>
      <button class="link-btn" type="button" data-act="dismiss" hidden>
        Close
      </button>
    </div>
  </dialog>
`;

const Element = globalThis.HTMLElement ?? class {};

class PairingDialog extends Element {
  #dialog = null;
  #mode = 'link';
  #view = null;
  #key = '';
  #scan = null;
  #timer = null;
  #expires = 0;

  connectedCallback() {
    if (!this.#dialog) {
      this.innerHTML = markup;
      this.#dialog = this.querySelector('dialog');
      this.#dialog.addEventListener('close', () => this.#closed());
    }
    this.addEventListener('click', this.#click);
    this.addEventListener('input', this.#input);
    const scan = this.#part('[data-act="scan"]');
    scan.hidden = !canScan();
  }

  disconnectedCallback() {
    this.#stopScan();
    clearInterval(this.#timer);
    this.#timer = null;
    this.removeEventListener('click', this.#click);
    this.removeEventListener('input', this.#input);
  }

  get isOpen() {
    return this.#dialog?.open === true;
  }

  #part(selector) {
    return this.querySelector(selector);
  }

  #data(name) {
    return this.querySelector(`[data-p="${name}"]`);
  }

  open(mode, text = '') {
    this.#mode = mode;
    this.#key = '';
    this.#data('title').textContent = TITLES[mode];
    this.#data('text').value = text;
    this.#data('code').value = '';
    this.#paintWhere();
    if (!this.#dialog.open) this.#dialog.showModal();
    this.paint();
    this.#timer ??= setInterval(() => this.#tick(), 1000);
  }

  close() {
    if (this.#dialog?.open) this.#dialog.close();
  }

  #closed() {
    if (this.#dialog.open) return;
    this.#stopScan();
    clearInterval(this.#timer);
    this.#timer = null;
    emit(this, 'xxii-pairing-close', this.#view?.flow ?? null);
  }

  set view(view) {
    this.#view = view;
    if (this.isOpen) this.paint();
  }

  set message(text) {
    const node = this.#data('message');
    node.textContent = text;
    node.hidden = text === '';
  }

  set mergePreview(counts) {
    const merge = this.#part('input[name="policy"][value="merge"]');
    const summary = this.#data('merge-summary');
    const items = mergeSummary(counts);
    merge.disabled = items === '';
    if (merge.disabled && merge.checked) {
      this.#part('input[name="policy"][value="replace"]').checked = true;
    }
    summary.hidden = counts === null;
    summary.textContent =
      items === ''
        ? 'No eligible personal data to merge on this device.'
        : `Eligible for review: ${items}.`;
  }

  set mergeStatus(status) {
    const note = this.#data('merge-status');
    note.hidden = status.state !== 'pending' || this.#view?.flow !== null;
    note.textContent = note.hidden
      ? ''
      : 'The approved merge is waiting for personal sync.';
  }

  #show(screen) {
    for (const section of this.querySelectorAll('[data-screen]')) {
      section.hidden = section.dataset.screen !== screen;
    }
  }

  #buttons(cancel, dismiss) {
    this.#part('[data-act="cancel"]').hidden = !cancel;
    this.#part('[data-act="dismiss"]').hidden = !dismiss;
  }

  paint() {
    const flow = this.#view?.flow ?? null;
    if (flow === null) {
      this.#paintIdle();
      return;
    }
    this.#stopScan();
    this.#paintFlow(flow);
  }

  #paintIdle() {
    this.#key = '';
    const isLink = this.#mode === 'link';
    this.#show(isLink ? 'choose' : 'join');
    this.#buttons(false, false);
    if (isLink) this.#paintPeers();
    else this.#paintOffer();
  }

  #paintPeers() {
    const peers = this.#view?.peers ?? [];
    const box = this.#data('peers');
    const nodes = [];
    if (peers.length > 0) nodes.push(element('h3', '', 'Link directly'));
    for (const peer of peers) {
      const label = `${peer.name || 'Device'} ${peer.fingerprint[0]}`;
      const node = element('button', 'link-btn', label);
      node.type = 'button';
      node.dataset.act = 'invite-mesh';
      node.dataset.device = peer.deviceId;
      nodes.push(node);
    }
    box.replaceChildren(...nodes);
  }

  #paintOffer() {
    const box = this.#data('offer');
    const offer = this.#view?.incoming ?? null;
    if (offer === null) {
      box.replaceChildren();
      return;
    }
    const text = `Device ${offer.from.slice(0, 8)} invites you. Join it?`;
    const accept = element('button', 'link-btn confirm-action', 'Join');
    accept.type = 'button';
    accept.dataset.act = 'accept';
    const decline = element('button', 'link-btn', 'Decline');
    decline.type = 'button';
    decline.dataset.act = 'decline';
    const row = element('div', 'watch-actions');
    row.append(accept, decline);
    box.replaceChildren(element('p', '', text), row);
  }

  #paintFlow(flow) {
    const screen = screenOf(flow);
    this.#show('flow');
    const key = keyOf(flow);
    const box = this.#part('[data-screen="flow"]');
    this.#expires = flow.expires;
    if (key !== this.#key) {
      this.#key = key;
      const builders = {
        wait: buildWait,
        review: buildReview,
        done: buildDone,
      };
      box.replaceChildren(builders[screen](flow));
    }
    const isDone = screen === 'done' && flow.status !== 'created';
    const isOpen = !['ready', 'cancelled', 'expired', 'failed'].includes(
      flow.status,
    );
    this.#buttons(isOpen, !isOpen || isDone);
    if (flow.status === 'failed') this.message = errorText(flow.error);
    else this.message = '';
  }

  #tick() {
    const node = this.#data('countdown');
    if (node) node.textContent = `Expires in ${countdown(this.#expires)}`;
  }

  #paintWhere() {
    const value = this.#data('text').value;
    const origin = this.ownerDocument.defaultView.location.origin;
    const found = inspectText(value, origin);
    const where = this.#data('where');
    const join = this.#part('[data-act="join"]');
    const hasCode = this.#data('code').value.trim() !== '';
    let note = '';
    let isBlocked = false;
    if (found.kind === 'invite') {
      note = `Invitation for ${found.origin}`;
      isBlocked = !found.isHere;
      if (isBlocked) note = WRONG_ORIGIN;
    } else if (found.kind === 'invalid') {
      note = errorText(found.code);
      isBlocked = !hasCode;
    }
    where.textContent = note;
    join.disabled = isBlocked;
  }

  #policy() {
    const checked = this.querySelector('input[name="policy"]:checked');
    return checked?.value ?? 'replace';
  }

  #input = ({ target }) => {
    const part = target.dataset?.p;
    if (part === 'text' || part === 'code') this.#paintWhere();
    if (part !== 'sas') return;
    const digits = target.value.replace(/\D/g, '');
    const approve = this.#part('[data-act="approve"]');
    if (approve) approve.disabled = digits.length !== SAS_DIGITS;
  };

  async #scanStart() {
    this.#stopScan();
    const scan = new AbortController();
    this.#scan = scan;
    const video = this.#data('video');
    video.hidden = false;
    try {
      const found = (text) => {
        this.#stopScan();
        this.#data('text').value = text;
        this.#paintWhere();
      };
      await startScan(video, found, scan.signal);
    } catch {
      if (scan.signal.aborted) return;
      this.#stopScan();
      this.message = 'The camera is not available. Paste the link instead.';
    }
  }

  #stopScan() {
    this.#scan?.abort();
    this.#scan = null;
    const video = this.#data('video');
    if (video) video.hidden = true;
  }

  #click = ({ target }) => {
    const control = target.closest?.('[data-act]');
    if (!control) return;
    const { act } = control.dataset;
    if (act === 'scan') return void this.#scanStart();
    if (act === 'close') return void this.close();
    const detail = this.#detail(act, control);
    if (detail !== null) emit(this, `xxii-pairing-${act}`, detail);
  };

  #detail(act, control) {
    if (act.startsWith('invite-')) {
      const method = act.slice('invite-'.length);
      const device = control.dataset.device ?? '';
      if (method === 'mesh') {
        return { method: 'code', transport: 'mesh', device };
      }
      return { method };
    }
    if (act === 'join') {
      const text = this.#data('text').value.trim();
      const code = this.#data('code').value.trim();
      return { text, code, policy: this.#policy() };
    }
    if (act === 'accept') return { policy: this.#policy() };
    if (act === 'approve') {
      const input = this.#data('sas');
      const sas = input.value.replace(/\D/g, '');
      return { rev: Number(control.dataset.rev), sas };
    }
    if (act === 'copy-link') return { text: this.#data('link').value };
    if (act === 'copy-print') return { text: control.dataset.text };
    return {};
  }
}

if (globalThis.customElements) {
  globalThis.customElements.define('xxii-pairing', PairingDialog);
}
