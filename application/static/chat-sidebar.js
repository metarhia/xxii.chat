import { channelName, userName } from './names.js';
import { colorOf, initialsOf, showPhoto } from './avatar.js';
import { createIcon } from './icons.js';
import { protectionBoard } from './protection-board.js';
import { sidebarButton } from './sidebar-row.js';
import { t } from './locale.js';
import { fill } from './locale-view.js';
import {
  cloneTemplate,
  element,
  emit,
  setBadge,
  syncChildren,
} from './view.js';

const VISIBLE_ITEMS = 10;

const statusNote = ({ id, statusLabel }) =>
  protectionBoard.annotate(statusLabel, id);
const SECTIONS = ['contact', 'feed', 'chat', 'group'];
const NAV_BUTTONS = '.nav-item .name, .sidebar-row';

const channelSection = (kind) => `
  <section class="section">
    <div class="sidebar-section-heading">
      <h3 class="${kind === 'chat' ? 'small' : ''}"
        data-t="sidebar.${kind}s"></h3>
      <button type="button" class="icon-btn" data-catalogue="${kind}"
        data-t-aria="sidebar.browse.${kind}"
        data-t-title="sidebar.browse.${kind}"></button>
      <button type="button" class="icon-btn" data-create="${kind}"
        data-t-aria="sidebar.create.${kind}"
        data-t-title="sidebar.create.${kind}"
        aria-haspopup="dialog"></button>
    </div>
    <ul id="${kind}-list" class="list"></ul>
    <button type="button" class="sidebar-action hidden" data-show="${kind}"
      aria-controls="${kind}-list" aria-expanded="false"></button>
  </section>
`;

const markup = `
<header class="brand">
  <button id="brand-home" class="brand-home" type="button"
    data-t-aria="sidebar.brand">
    <img class="logo" src="/icon.svg" alt="" />
    <span class="brand-name" translate="no" data-t="sidebar.brand"></span>
  </button>
  <span id="brand-context" class="brand-context" hidden></span>
</header>

<div class="sidebar-scroll">
  <section class="section">
    <h3 data-t="sidebar.contacts"></h3>
    <ul id="contact-list" class="list"></ul>
    <button type="button" class="sidebar-action hidden" data-show="contact"
      aria-controls="contact-list" aria-expanded="false"></button>
    <p id="contacts-empty" class="hint" data-t="sidebar.contacts.empty"></p>
    <button id="contact-invite" class="sidebar-action" type="button"
      data-t="sidebar.invite"></button>
  </section>

  ${channelSection('feed')}
  ${channelSection('chat')}

  <section class="section">
    <div class="sidebar-section-heading">
      <h3 class="small" data-t="sidebar.groups"></h3>
      <button type="button" class="icon-btn" data-create="group"
        data-t-aria="sidebar.create.group"
        data-t-title="sidebar.create.group"
        aria-haspopup="dialog"></button>
    </div>
    <ul id="group-list" class="list"></ul>
    <button type="button" class="sidebar-action hidden" data-show="group"
      aria-controls="group-list" aria-expanded="false"></button>
  </section>

  <section class="section">
    <h3 class="small" data-t="sidebar.collections"></h3>
    <ul id="collection-list" class="list"></ul>
  </section>

  <section id="activity-section" class="section" hidden>
    <h3 class="small" data-t="sidebar.progress"></h3>
    <ul id="activity-list" class="list"></ul>
  </section>

  <section class="section">
    <h3 class="small" data-t="sidebar.settings"></h3>
    <xxii-settings-nav></xxii-settings-nav>
  </section>
</div>

<xxii-profile-row class="profile-row"></xxii-profile-row>
`;

const contactItemTemplate = document.createElement('template');
contactItemTemplate.innerHTML = `
<li class="nav-item contact-item">
  <span class="icon">👤</span>
  <button class="name" type="button"><span class="dot">@</span><span
    class="handle-text"></span></button>
  <span class="sidebar-pin" role="img" data-t-aria="sidebar.pinned"
    hidden>📌</span>
  <span class="call-mark hidden"></span>
  <button
    class="link-btn mine hidden"
    type="button"
    data-action="mine"
    data-t-title="sidebar.mine"
  ></button>
  <button
    class="link-btn row-more"
    type="button"
    data-action="more"
    aria-haspopup="menu"
    aria-expanded="false"
    data-t-title="sidebar.actions"
    data-t-aria="sidebar.actions"
  >
    ⋯
  </button>
  <span class="badge hidden"></span>
  <span class="time"></span>
</li>
`;

const chatItemTemplate = document.createElement('template');
chatItemTemplate.innerHTML = `
<li class="nav-item chat-item">
  <span class="icon"></span>
  <button class="name" type="button"></button>
  <span class="sidebar-pin" role="img" data-t-aria="sidebar.pinned"
    hidden>📌</span>
  <button
    class="link-btn row-more"
    type="button"
    data-action="more"
    aria-haspopup="menu"
    aria-expanded="false"
    data-t-title="sidebar.actions"
    data-t-aria="sidebar.actions"
  >
    ⋯
  </button>
  <span class="call-mark hidden"></span>
  <button
    class="link-btn mine hidden"
    type="button"
    data-action="mine"
    data-t-title="sidebar.mine"
  ></button>
  <span class="badge hidden"></span>
  <span class="time"></span>
</li>
`;

fill(contactItemTemplate.content);
fill(chatItemTemplate.content);

const activityCancel = (item, doc) => {
  const cancel = element('button', 'icon-btn activity-cancel');
  cancel.type = 'button';
  cancel.dataset.activity = item.id;
  cancel.title = t('sidebar.activity.cancel');
  cancel.setAttribute(
    'aria-label',
    t('sidebar.activity.cancelNamed', { title: item.title }),
  );
  cancel.append(createIcon('close', doc));
  return cancel;
};

const paintActivityProgress = (row, { detail, progress }) => {
  const percent = Number.isFinite(progress)
    ? Math.round(Math.min(1, Math.max(0, progress)) * 100)
    : null;
  const label = row.querySelector('.activity-detail');
  const value = percent === null ? '' : `${percent}%`;
  const text = [detail, value].filter(Boolean).join(' · ');
  if (label.textContent !== text) label.textContent = text;
  const track = row.querySelector('.activity-track');
  const fillBar = track.querySelector('.activity-fill');
  fillBar.style.width = value;
  if (percent === null) {
    track.removeAttribute('aria-valuenow');
    return;
  }
  track.setAttribute('aria-valuenow', String(percent));
};

const activityRow = (item, doc) => {
  const row = element('li', 'activity-item');
  row.dataset.activity = item.id;
  const title = element('span', 'activity-title', item.title);
  const detail = element('span', 'activity-detail');
  const track = element('div', 'activity-track');
  const fillBar = element('span', 'activity-fill');
  track.append(fillBar);
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  track.setAttribute('aria-label', item.title);
  row.append(title, detail, track);
  paintActivityProgress(row, item);
  if (item.canCancel) row.append(activityCancel(item, doc));
  return row;
};

const updateActivity = (row, item) => {
  const title = row.querySelector('.activity-title');
  if (title.textContent !== item.title) title.textContent = item.title;
  row.querySelector('.activity-track').setAttribute('aria-label', item.title);
  paintActivityProgress(row, item);
  const cancel = row.querySelector('.activity-cancel');
  if (item.canCancel && !cancel) {
    row.append(activityCancel(item, row.ownerDocument));
  } else if (!item.canCancel && cancel) {
    cancel.remove();
  } else if (cancel) {
    cancel.setAttribute(
      'aria-label',
      t('sidebar.activity.cancelNamed', { title: item.title }),
    );
  }
  return row;
};

const paintMark = (icon, id, name, url, isPerson) => {
  icon.classList.toggle('person-avatar', isPerson);
  icon.classList.toggle('chat-image', !isPerson);
  icon.style.background = colorOf(id);
  if (!showPhoto(icon, url)) icon.textContent = initialsOf(name);
};

const item = (view, existing) => {
  const contact = view.kind === 'contact';
  const template = contact ? contactItemTemplate : chatItemTemplate;
  const node = existing ?? cloneTemplate(template, '.nav-item');
  const name = node.querySelector('.name');
  if (contact) {
    node.dataset.peer = view.id;
    const dot = node.querySelector('.dot');
    dot.dataset.status = view.status;
    const note = statusNote(view);
    node.dataset.note = view.statusLabel;
    dot.title = note;
    const label = userName(view.name);
    const handle = name.querySelector('.handle-text');
    handle.textContent = label.slice(1);
    name.setAttribute('aria-label', label);
    name.setAttribute('aria-description', note);
    const icon = node.querySelector('.icon');
    paintMark(icon, view.id, view.name, view.avatar, true);
  } else {
    node.dataset.id = view.id;
    const isGroup = view.kind === 'group';
    const label = isGroup
      ? view.name
      : channelName({ entity: view.kind, name: view.name });
    if (name.textContent !== label) name.textContent = label;
    const icon = node.querySelector('.icon');
    if (view.kind === 'feed' && !view.image) {
      icon.classList.remove('person-avatar', 'chat-image');
      icon.style.background = '';
      icon.textContent = view.icon;
    } else {
      const initials = isGroup ? label : label.slice(1);
      paintMark(icon, view.id, initials, view.image, false);
    }
  }
  node.classList.toggle('active', view.active);
  if (view.active) name.setAttribute('aria-current', 'true');
  else name.removeAttribute('aria-current');
  const time = node.querySelector('.time');
  if (time.textContent !== view.time) time.textContent = view.time;
  node.querySelector('.sidebar-pin').hidden = !view.pinned;
  const badge = node.querySelector('.badge');
  setBadge(badge, view.unread);
  const isMentioned = view.mentions > 0 && view.unread > 0;
  badge.classList.toggle('mentioned', isMentioned);
  if (isMentioned) badge.textContent = `@${view.unread}`;
  const mine = node.querySelector('.mine');
  mine.dataset.chat = view.chat;
  mine.textContent = `↩ ${view.replies}`;
  mine.classList.toggle('hidden', view.replies === 0);
  const call = node.querySelector('.call-mark');
  call.classList.toggle('hidden', view.call === null);
  call.textContent = view.call === null ? '' : `📞 ${view.call}`;
  return node;
};

class ChatSidebar extends globalThis.HTMLElement {
  #empty = null;
  #sections = new Map();

  connectedCallback() {
    if (!this.#empty) {
      this.innerHTML = markup;
      fill(this);
      this.#empty = this.querySelector('#contacts-empty');
      for (const button of this.querySelectorAll('[data-catalogue]')) {
        button.append(createIcon('search', this.ownerDocument));
      }
      for (const button of this.querySelectorAll('[data-create]')) {
        button.append(createIcon('plus', this.ownerDocument));
      }
      for (const kind of SECTIONS) {
        this.#sections.set(kind, {
          list: this.querySelector(`#${kind}-list`),
          toggle: this.querySelector(`[data-show="${kind}"]`),
          rows: [],
          expanded: false,
          nodes: new Map(),
        });
      }
    }
    this.addEventListener('click', this.#click);
    this.addEventListener('keydown', this.#keydown);
    protectionBoard.on('update', this.#linkChanged);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#click);
    this.removeEventListener('keydown', this.#keydown);
    protectionBoard.off('update', this.#linkChanged);
  }

  #linkChanged = (name) => {
    if (!name.startsWith('mesh:')) return;
    for (const node of this.querySelectorAll('.nav-item[data-note]')) {
      const text = protectionBoard.annotate(
        node.dataset.note,
        node.dataset.peer,
      );
      node.querySelector('.dot').title = text;
      node.querySelector('.name').setAttribute('aria-description', text);
    }
  };

  get profile() {
    return this.querySelector('xxii-profile-row');
  }

  get settingsNav() {
    return this.querySelector('xxii-settings-nav');
  }

  paintCollections(commands) {
    const doc = this.ownerDocument;
    const rows = commands.map(({ id, iconName, label }) => {
      const row = element('li');
      const button = sidebarButton(doc, { icon: iconName, label });
      button.classList.add('sidebar-collection');
      button.dataset.collection = id;
      if (id === 'recordings') button.id = 'recordings-btn';
      row.append(button);
      return row;
    });
    this.querySelector('#collection-list').replaceChildren(...rows);
  }

  paintRecordings(isOpen, isRecording) {
    const button = this.querySelector('#recordings-btn');
    if (!button) return;
    button.classList.toggle('active', isOpen);
    button.classList.toggle('recording', isRecording);
    if (!isOpen) {
      button.removeAttribute('aria-current');
      return;
    }
    for (const item of this.querySelectorAll('.sidebar-collection')) {
      if (item === button) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }

  paintBrand(context = '') {
    const note = this.querySelector('#brand-context');
    const home = this.querySelector('#brand-home');
    if (!note || !home) return;
    note.hidden = context === '';
    if (context) note.textContent = `/ ${context}`;
    const label = context
      ? t('sidebar.brand.leave', { name: context.toLowerCase() })
      : t('sidebar.brand');
    home.setAttribute('aria-label', label);
  }

  paintActivity(items) {
    const section = this.querySelector('#activity-section');
    const list = this.querySelector('#activity-list');
    if (!section || !list) return;
    section.hidden = items.length === 0;
    const rows = items.map((item) => {
      const current = list.querySelector(`[data-activity="${item.id}"]`);
      if (current) return updateActivity(current, item);
      return activityRow(item, this.ownerDocument);
    });
    syncChildren(list, rows);
  }

  setCollection(id) {
    for (const button of this.querySelectorAll('.sidebar-collection')) {
      if (button.dataset.collection === id) {
        button.setAttribute('aria-current', 'page');
      } else {
        button.removeAttribute('aria-current');
      }
    }
  }

  paintContacts(contacts) {
    this.#paint('contact', contacts);
    this.#empty.classList.toggle('hidden', contacts.length > 0);
  }

  paintChannels({ feed, chat }) {
    this.#paint('feed', feed);
    this.#paint('chat', chat);
  }

  paintGroups(groups) {
    this.#paint('group', groups);
  }

  #paint(kind, rows) {
    const section = this.#sections.get(kind);
    const pinned = rows.filter((row) => row.pinned);
    const others = rows.filter((row) => !row.pinned);
    section.rows = pinned.concat(others);
    this.#reconcile(kind);
  }

  #reconcile(kind) {
    const section = this.#sections.get(kind);
    const { list, toggle, rows, expanded, nodes } = section;
    const focus = this.ownerDocument.activeElement;
    const collapsed = rows.filter(
      (row, index) =>
        index < VISIBLE_ITEMS ||
        row.pinned ||
        row.active ||
        nodes.get(row.id)?.contains(focus),
    );
    const visible = expanded ? rows : collapsed;
    const next = new Map();
    const children = visible.map((row) => {
      const node = item(row, nodes.get(row.id));
      next.set(row.id, node);
      return node;
    });
    const restoreFocus = list.contains(focus);
    syncChildren(list, children);
    if (restoreFocus && focus.isConnected) focus.focus({ preventScroll: true });
    section.nodes = next;
    const overflow = rows.length - collapsed.length;
    toggle.classList.toggle('hidden', overflow <= 0);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.textContent = expanded
      ? t('sidebar.showLess')
      : t('sidebar.showMore', { count: overflow });
  }

  step(direction) {
    const selector = '.nav-item[data-id], .nav-item[data-peer]';
    const visible = [...this.querySelectorAll(selector)].filter(
      (item) => item.offsetParent,
    );
    if (visible.length === 0) return null;
    const active = (item) => item.classList.contains('active');
    const current = visible.findIndex(active);
    const count = visible.length;
    const index = current < 0 ? 0 : (current + direction + count) % count;
    const { peer, id } = visible[index].dataset;
    return peer ? { peer } : { id };
  }

  #keydown = (event) => {
    const { key, target, altKey, ctrlKey, metaKey, shiftKey } = event;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (altKey || ctrlKey || metaKey || shiftKey) return;
      if (!target.matches(NAV_BUTTONS)) return;
      const buttons = [...this.querySelectorAll(NAV_BUTTONS)].filter(
        (button) => button.offsetParent,
      );
      const index = buttons.indexOf(target);
      const step = key === 'ArrowUp' ? -1 : 1;
      const next = buttons[index + step];
      event.preventDefault();
      event.stopPropagation();
      next?.focus();
    }
  };

  #click = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    const { collection, catalogue, create, show } = button.dataset;
    if (button.id === 'brand-home') {
      emit(this, 'xxii-sidebar-home');
    } else if (button.dataset.activity) {
      emit(this, 'xxii-sidebar-cancel', button.dataset.activity);
    } else if (button.id === 'contact-invite') {
      emit(this, 'xxii-sidebar-invite');
    } else if (create) {
      emit(this, 'xxii-sidebar-create', create);
    } else if (collection) {
      emit(this, 'xxii-sidebar-collection', collection);
    } else if (catalogue) {
      emit(this, 'xxii-sidebar-catalogue', catalogue);
    } else if (show) {
      const section = this.#sections.get(show);
      section.expanded = !section.expanded;
      this.#reconcile(show);
    }
  };
}

globalThis.customElements.define('xxii-chat-sidebar', ChatSidebar);
