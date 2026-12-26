import { userName } from './names.js';
import { canCapture, element, emit } from './view.js';
import { inspectText } from './pairing-link.js';
import { scanPhoto, startScan } from './pairing-scan.js';
import { errorText, countdown } from './pairing-text.js';
import { SAS_DIGITS, buildWait, buildReview } from './pairing-review.js';
import { buildDone, screenOf, keyOf } from './pairing-review.js';
import { isDeviceId } from './ids.js';
import { t } from './locale.js';
import { fill, sentence } from './locale-view.js';

const markup = `
  <section class="pairing" aria-labelledby="profile-link-title">
    <header>
      <h4 id="profile-link-title" data-p="title"></h4>
      <button class="link-btn" type="button" data-act="close"
        data-t-aria="pairing.close">×</button>
    </header>
    <p data-p="message" role="status" hidden></p>
    <p data-p="merge-status" role="status" hidden></p>
    <section data-screen="invite" hidden>
      <button class="link-btn" type="button" data-act="invite"
        data-t="pairing.invite.create">
      </button>
    </section>
    <section data-screen="choose" hidden>
      <div data-p="offer"></div>
      <label>
        <span data-t="pairing.invite.field"></span>
        <input type="text" data-p="text" spellcheck="false"
          autocomplete="off" aria-describedby="profile-link-note"
          translate="no" />
      </label>
      <p id="profile-link-note" data-p="where" class="hint"></p>
      <video data-p="video" playsinline muted hidden></video>
      <div class="watch-actions pairing-input-actions">
        <button class="link-btn" type="button" data-act="scan"
          data-t="pairing.scan.use">
        </button>
        <button class="link-btn" type="button" data-act="photo"
          data-t="pairing.scan.photo">
        </button>
        <input type="file" data-p="photo" accept="image/*" hidden />
        <button class="link-btn" type="button" data-act="join" disabled
          data-t="pairing.join">
        </button>
      </div>
    </section>
    <section data-screen="flow" hidden></section>
    <section class="pairing-nearby" data-p="nearby" hidden>
      <h5 data-t="pairing.nearby"></h5>
      <div class="watch-actions" data-p="peers"></div>
    </section>
  </section>
`;

const Element = globalThis.HTMLElement ?? class {};

const ascii = (text) => {
  const node = element('span', '', text);
  node.setAttribute('translate', 'no');
  return node;
};

const verification = (input) => {
  const value = input.value.replace(/\s/g, '').toLowerCase();
  if (input.dataset.fingerprint === 'true' && isDeviceId(value)) {
    return { fingerprint: value };
  }
  return /^\d+$/.test(value) && value.length === SAS_DIGITS
    ? { sas: value }
    : null;
};

class PairingPanel extends Element {
  #mounted = false;
  #mode = 'link';
  #view = null;
  #key = '';
  #scan = null;
  #timer = null;
  #expires = 0;

  connectedCallback() {
    if (!this.#mounted) {
      this.innerHTML = markup;
      fill(this);
      this.#mounted = true;
    }
    this.addEventListener('click', this.#click);
    this.addEventListener('input', this.#input);
    this.#data('photo').addEventListener('change', this.#photoChanged);
    this.addEventListener('keydown', this.#keydown);
    const scan = this.#part('[data-act="scan"]');
    scan.disabled = !canCapture();
  }

  disconnectedCallback() {
    this.#stopScan();
    clearInterval(this.#timer);
    this.#timer = null;
    this.#data('photo').removeEventListener('change', this.#photoChanged);
    this.removeEventListener('click', this.#click);
    this.removeEventListener('input', this.#input);
    this.removeEventListener('keydown', this.#keydown);
  }

  get isOpen() {
    return !this.hidden;
  }

  get mode() {
    return this.#mode;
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
    this.#data('title').textContent =
      mode === 'join' ? t('pairing.title.join') : t('pairing.title.link');
    this.#data('text').value = text;
    this.message = '';
    this.#paintWhere();
    this.hidden = false;
    this.paint();
    emit(this, 'xxii-pairing-toggle', { open: true, mode });
    requestAnimationFrame(() => {
      if (!this.isOpen) return;
      const first = mode === 'join' ? '[data-p="text"]' : '[data-act="close"]';
      const target = this.#part(first);
      if (target.getClientRects().length) target.focus();
      else this.#part('[data-act="close"]').focus();
    });
    this.#timer ??= setInterval(() => this.#tick(), 1000);
  }

  close() {
    if (!this.isOpen) return;
    this.hidden = true;
    this.#data('text').value = '';
    this.#part('[data-screen="flow"]').replaceChildren();
    this.#stopScan();
    clearInterval(this.#timer);
    this.#timer = null;
    emit(this, 'xxii-pairing-toggle', { open: false, mode: this.#mode });
    emit(this, 'xxii-pairing-close');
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

  set mergeStatus(status) {
    const note = this.#data('merge-status');
    note.hidden = status.state !== 'pending' || this.#view?.flow !== null;
    note.textContent = note.hidden ? '' : t('pairing.merge.waiting');
  }

  #show(screen) {
    for (const section of this.querySelectorAll('[data-screen]')) {
      section.hidden = section.dataset.screen !== screen;
    }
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
    const receiving = this.#mode === 'join';
    this.#show(receiving ? 'choose' : 'invite');
    this.#paintPeers(!receiving);
    this.#paintOffer();
    this.#paintWhere();
  }

  #paintPeers(visible) {
    const peers = this.#view?.peers ?? [];
    const box = this.#data('peers');
    this.#data('nearby').hidden = !visible || peers.length === 0;
    if (!visible) return;
    const nodes = [];
    for (const peer of peers) {
      const name = userName(peer.name) || t('pairing.peer.fallback');
      const id = ascii(`${peer.deviceId.slice(0, 8)}…`);
      const node = element('button', 'link-btn');
      node.type = 'button';
      node.dataset.act = 'invite-mesh';
      node.dataset.device = peer.deviceId;
      node.append(sentence('pairing.peer.line', { name, id }));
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
    const id = ascii(`${offer.from.slice(0, 8)}…`);
    const line = element('p');
    line.append(sentence('pairing.offer.from', { id }));
    const accept = element('button', 'link-btn', t('pairing.offer.accept'));
    accept.type = 'button';
    accept.dataset.act = 'accept';
    const row = element('div', 'watch-actions');
    row.append(accept);
    box.replaceChildren(line, row);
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
      box.replaceChildren(builders[screen](flow, this.#mode));
    }
    const canSwitch =
      this.#mode === 'link' && screen === 'wait' && flow.transport === 'server';
    this.#paintPeers(canSwitch);
    this.message = '';
  }

  #tick() {
    const node = this.#data('countdown');
    if (node) {
      node.textContent = t('pairing.expires', {
        time: countdown(this.#expires),
      });
    }
  }

  #paintWhere() {
    const value = this.#data('text').value;
    const origin = this.ownerDocument.defaultView.location.origin;
    const found = inspectText(value, origin);
    const where = this.#data('where');
    const join = this.#part('[data-act="join"]');
    let isBlocked = found.kind === 'empty';
    where.replaceChildren();
    if (found.kind === 'invite') {
      isBlocked = !found.isHere;
      if (isBlocked) {
        where.textContent = t('pairing.invite.wrongOrigin');
      } else {
        const node = ascii(found.origin);
        where.append(sentence('pairing.invite.for', { origin: node }));
      }
    } else if (found.kind === 'invalid') {
      where.textContent = errorText(found.code);
      isBlocked = true;
    }
    where.hidden = where.textContent === '' && where.childNodes.length === 0;
    join.disabled = isBlocked;
  }

  #input = ({ target }) => {
    const part = target.dataset?.p;
    if (part === 'text') this.#paintWhere();
    if (part !== 'sas') return;
    const approve = this.#part('[data-act="approve"]');
    if (approve) approve.disabled = verification(target) === null;
  };

  #keydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    } else if (event.key === 'Enter' && event.target === this.#data('text')) {
      this.#part('[data-act="join"]').click();
    }
  };

  async #scanStart() {
    this.#stopScan();
    const scan = new AbortController();
    this.#scan = scan;
    const video = this.#data('video');
    video.hidden = false;
    this.#part('[data-act="scan"]').textContent = t('pairing.scan.stop');
    this.message = '';
    try {
      await startScan(video, this.#fillText, scan.signal);
    } catch {
      if (scan.signal.aborted) return;
      this.#stopScan();
      this.message = t('pairing.scan.unavailable');
    }
  }

  #fillText = (text) => {
    this.#stopScan();
    this.#data('text').value = text;
    this.message = '';
    this.#paintWhere();
  };

  #photoChanged = async ({ target }) => {
    const file = target.files[0];
    target.value = '';
    if (!file) return;
    this.#stopScan();
    const scan = new AbortController();
    this.#scan = scan;
    this.message = t('pairing.scan.reading');
    try {
      const text = await scanPhoto(file);
      if (scan.signal.aborted) return;
      if (text) this.#fillText(text);
      else this.message = t('pairing.scan.noQr');
    } catch (error) {
      if (scan.signal.aborted) return;
      this.message =
        error.message === 'photo/too-large'
          ? t('error.pairing.photoLarge')
          : t('error.pairing.photoRead');
    } finally {
      if (this.#scan === scan) this.#stopScan();
    }
  };

  #stopScan() {
    this.#scan?.abort();
    this.#scan = null;
    const video = this.#data('video');
    if (video) video.hidden = true;
    const button = this.#part('[data-act="scan"]');
    if (button) button.textContent = t('pairing.scan.use');
  }

  #click = ({ target }) => {
    const control = target.closest?.('[data-act]');
    if (!control) return;
    const { act } = control.dataset;
    if (act === 'scan') {
      if (!this.#data('video').hidden) return void this.#stopScan();
      return void this.#scanStart();
    }
    if (act === 'photo') return void this.#data('photo').click();
    if (act === 'close') return void this.close();
    const detail = this.#detail(act, control);
    if (detail !== null) emit(this, `xxii-pairing-${act}`, detail);
  };

  #detail(act, control) {
    if (act === 'invite-mesh') {
      const device = control.dataset.device ?? '';
      return { method: 'code', transport: 'mesh', device };
    }
    if (act === 'join') {
      const text = this.#data('text').value.trim();
      return { text };
    }
    if (act === 'approve') {
      const proof = verification(this.#data('sas'));
      const rev = Number(control.dataset.rev);
      const mergeRevision = Number(control.dataset.mergeRevision);
      return proof ? { rev, mergeRevision, ...proof } : null;
    }
    if (act === 'terms') return { kind: control.value };
    if (act === 'copy-link') return { text: this.#data('link').value };
    if (act === 'copy-code') return { text: control.dataset.text };
    if (act === 'copy-print') return { text: control.dataset.text };
    return {};
  }
}

if (globalThis.customElements) {
  globalThis.customElements.define('xxii-pairing', PairingPanel);
}
