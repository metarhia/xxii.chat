import { fill } from './locale-view.js';

const SHELL = `
<xxii-chat-sidebar
  class="sidebar"
  id="sidebar"
  role="complementary"
></xxii-chat-sidebar>
<main id="chat-view" class="chat-view">
  <xxii-chat-header></xxii-chat-header>
  <xxii-access-notice
    id="access-notice"
    class="access-notice hidden"
    role="status"
  ></xxii-access-notice>
  <xxii-recovery-notice
    id="recovery-notice"
    class="access-notice hidden"
    role="status"
  ></xxii-recovery-notice>
  <xxii-thread-bar
    id="selection-bar"
    class="selection-bar hidden"
    aria-live="polite"
  ></xxii-thread-bar>
  <xxii-chat-scroll>
    <xxii-chat-timeline
      id="message-list"
      class="message-list"
    ></xxii-chat-timeline>
  </xxii-chat-scroll>
  <xxii-pick-bar
    id="pick-bar"
    class="pick-bar hidden"
    aria-live="polite"
  ></xxii-pick-bar>
  <xxii-contact-request
    id="contact-request"
    class="contact-request hidden"
    role="region"
    data-t-aria="shell.request.aria"
  ></xxii-contact-request>
  <xxii-chat-composer></xxii-chat-composer>
</main>
<xxii-settings
  id="settings-view"
  class="settings-view"
  role="region"
  data-t-aria="shell.settings.aria"
  data-pane="list"
></xxii-settings>
<xxii-recordings-screen
  id="recordings-view"
  class="recordings-view"
  role="region"
  data-t-aria="shell.recordings.aria"
></xxii-recordings-screen>
<xxii-collections-screen
  id="collections-view"
  class="collections-view"
  role="main"
  aria-labelledby="collections-title"
></xxii-collections-screen>
<xxii-dashboard
  id="dashboard-view"
  class="dashboard-view"
  role="region"
  data-t-aria="shell.dashboard.aria"
></xxii-dashboard>
<xxii-chat-panel
  id="panel"
  class="panel"
  role="complementary"
></xxii-chat-panel>
`;

const OVERLAYS = `
<div id="backdrop" class="backdrop hidden"></div>
<xxii-menu id="menu" class="menu hidden" role="menu"></xxii-menu>
<xxii-menu id="nav-menu" class="menu nav-menu hidden" role="menu"></xxii-menu>
<xxii-switcher
  id="switcher"
  class="switcher hidden"
  role="dialog"
  data-t-aria="shell.switcher.aria"
></xxii-switcher>
<xxii-lightbox
  id="lightbox"
  class="lightbox hidden"
  role="dialog"
  data-t-aria="shell.lightbox.aria"
></xxii-lightbox>
<xxii-emoji-palette id="palette" class="palette hidden"></xxii-emoji-palette>
<xxii-call-status></xxii-call-status>
<xxii-protection data-view="notice"></xxii-protection>
<xxii-toast></xxii-toast>
`;

const stamp = (host, markup) => {
  const template = host.ownerDocument.createElement('template');
  template.innerHTML = markup;
  return template.content;
};

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get('xxii-app')) return;

  class AppShell extends globalThis.HTMLElement {
    #layers = null;
    #chat = null;
    #messages = null;
    #scroll = 0;
    #backdrop = null;
    #menu = null;
    #navMenu = null;
    #switcher = null;
    #lightbox = null;
    #palette = null;
    #toast = null;
    #status = null;
    #protection = null;

    connectedCallback() {
      this.classList.add('app');
      if (!this.#chat) this.#mount();
      fill(this.ownerDocument);
      this.#placeOverlays();
      this.#watchMessages();
      queueMicrotask(() => this.#watchMessages());
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.#layers?.remove();
      });
    }

    #mount() {
      this.append(stamp(this, SHELL));
      fill(this);
      this.#chat = this.querySelector('#chat-view');
      const layers = this.ownerDocument.createElement('div');
      layers.className = 'app-overlays';
      layers.append(stamp(this, OVERLAYS));
      fill(layers);
      this.#layers = layers;
      this.#backdrop = layers.querySelector('#backdrop');
      this.#menu = layers.querySelector('#menu');
      this.#navMenu = layers.querySelector('#nav-menu');
      this.#switcher = layers.querySelector('#switcher');
      this.#lightbox = layers.querySelector('#lightbox');
      this.#palette = layers.querySelector('#palette');
      this.#toast = layers.querySelector('xxii-toast');
      this.#status = layers.querySelector('xxii-call-status');
      this.#protection = layers.querySelector('xxii-protection');
    }

    #watchMessages() {
      const box = this.querySelector('#chat-messages');
      if (!box || this.#messages === box) return;
      this.#messages = box;
      box.addEventListener('scroll', () => {
        this.#scroll = box.scrollTop;
      });
    }

    #placeOverlays() {
      const layers = this.#layers;
      if (!layers || !this.parentNode) return;
      if (this.nextElementSibling !== layers) this.after(layers);
    }

    get sidebar() {
      return this.querySelector('#sidebar');
    }

    get settings() {
      return this.querySelector('#settings-view');
    }

    get recordings() {
      return this.querySelector('#recordings-view');
    }

    get collections() {
      return this.querySelector('#collections-view');
    }

    get dashboard() {
      return this.querySelector('#dashboard-view');
    }

    get panel() {
      return this.querySelector('#panel');
    }

    get chat() {
      return this.#chat;
    }

    get header() {
      return this.querySelector('xxii-chat-header');
    }

    get composer() {
      return this.querySelector('xxii-chat-composer');
    }

    get timeline() {
      return this.querySelector('#message-list');
    }

    get scroll() {
      return this.querySelector('xxii-chat-scroll');
    }

    get thread() {
      return this.querySelector('#selection-bar');
    }

    get pick() {
      return this.querySelector('#pick-bar');
    }

    get request() {
      return this.querySelector('#contact-request');
    }

    get access() {
      return this.querySelector('#access-notice');
    }

    get recovery() {
      return this.querySelector('#recovery-notice');
    }

    get palette() {
      return this.#palette;
    }

    get menu() {
      return this.#menu;
    }

    get navMenu() {
      return this.#navMenu;
    }

    get switcher() {
      return this.#switcher;
    }

    get lightbox() {
      return this.#lightbox;
    }

    get toast() {
      return this.#toast;
    }

    get callStatus() {
      return this.#status;
    }

    get protection() {
      return this.#protection;
    }

    get backdrop() {
      return this.#backdrop;
    }

    get viewName() {
      return this.dataset.view ?? '';
    }

    setView(name) {
      if (name) this.dataset.view = name;
      else delete this.dataset.view;
    }

    setPanel(name) {
      this.dataset.panel = name;
    }

    setCall(mode) {
      if (mode) this.dataset.call = mode;
      else this.removeAttribute('data-call');
    }

    setSide(name) {
      if (name) this.dataset.side = name;
      else this.removeAttribute('data-side');
    }

    setSidebarHidden(hidden) {
      this.classList.toggle('sidebar-hidden', hidden);
    }

    toggleSidebarHidden() {
      return this.classList.toggle('sidebar-hidden');
    }

    get menuOpen() {
      return this.classList.contains('menu-open');
    }

    set menuOpen(open) {
      this.classList.toggle('menu-open', open);
    }

    #moveChat(chat, place) {
      if (chat !== this.#chat) return;
      const box = this.#messages;
      const top = Math.max(box?.scrollTop ?? 0, this.#scroll);
      place();
      if (box) box.scrollTop = top;
    }

    dockChat(side) {
      const chat = this.#chat;
      if (!chat || !side) return;
      this.#moveChat(chat, () => side.append(chat));
    }

    releaseChat(host) {
      const chat = this.#chat;
      if (!chat || !host?.contains(chat)) return;
      this.#moveChat(chat, () => host.after(chat));
    }
  }

  registry.define('xxii-app', AppShell);
};

register();
