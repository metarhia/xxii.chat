import { userName } from './names.js';
import { formatList, formatNumber, t } from './locale.js';
import { fill } from './locale-view.js';
import {
  dateOf,
  timeOf,
  cloneTemplate,
  dayLabel,
  syncChildren,
  formatSize,
  fitSize,
  emit,
  element,
  resizeInput,
  button,
} from './view.js';
import { isDeleted, isPost, REACTIONS } from './chat.js';
import { isNote } from './chat-media.js';
import { isImage } from './files.js';
import { isVideoFile } from './video-library.js';
import { watchUrlOf } from './chat-window.js';
import { bindSendKey } from './chat-composer.js';
import { withTranscript } from './speech-controls.js';
import { colorOf } from './replies.js';
import { colorOf as avatarColor, initialsOf, showPhoto } from './avatar.js';
import { createIcon } from './icons.js';
import { canSpeak } from './speech.js';
import { mentions, markMentions } from './chat-contacts.js';
import { parseMarkdown, plainOf, plainInline } from './markdown.js';
import { formatKey, renderMarkdown, renderBlock } from './markdown-view.js';
import { showPreviousVotes } from './voting.js';
import './timeline-cards.js';

const messageTemplate = document.createElement('template');
messageTemplate.innerHTML = `
<div class="message">
  <div class="body">
    <button class="quote hidden" type="button" data-action="quote">
      <span class="quote-mark" aria-hidden="true">“</span>
      <span class="quote-author"></span><span class="quote-text"></span>
    </button>
    <button
      class="forwarded hidden"
      type="button"
      data-action="origin"
      data-t-title="chat.timeline.originHint"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="m10 3 4 4-4 4M14 7H7a5 5 0 0 0-5 5v1" />
      </svg>
      <span class="origin"></span>
    </button>
    <div class="message-row">
      <div class="message-who">
        <span class="message-avatar" aria-hidden="true"></span>
        <span class="author"></span>
      </div>
      <div class="line">
        <div class="content" dir="auto"></div><span class="note"></span>
      </div>
      <div class="outbox hidden">
        <button type="button" data-action="resend"
          data-t="chat.timeline.sendAgain"></button>
        <button type="button" data-action="cancel-send"
          data-t="chat.timeline.cancel"></button>
        <button type="button" data-action="restore"
          data-t="chat.timeline.undo"></button>
      </div>
      <div class="attachments"></div>
      <div class="reactions"></div>
    </div>
    <button class="replies hidden" data-action="counter">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 2v5a4 4 0 0 0 4 4h7M10 7l4 4-4 4" />
      </svg>
      <span class="count"></span>
    </button>
  </div>
  <span class="time"></span>
  <div class="message-tools">
    <button
      class="tool read-aloud"
      type="button"
      data-action="read-aloud"
      tabindex="-1"
      data-t-title="chat.timeline.read"
      data-t-aria="chat.timeline.read.aria"
      aria-keyshortcuts="L"
      aria-pressed="false"
      hidden
    ></button>
    <button
      class="tool reply-btn"
      type="button"
      data-action="reply-hover"
      tabindex="-1"
      data-t-title="chat.timeline.reply"
      data-t-aria="chat.timeline.reply.aria"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M6 3 2 7l4 4M2 7h7a5 5 0 0 1 5 5v1" />
      </svg>
    </button>
    <button
      class="tool"
      type="button"
      data-action="share"
      tabindex="-1"
      data-t-title="chat.timeline.share"
      data-t-aria="chat.timeline.share"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M6.5 9.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-1 1
             M9.5 6.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1-1"
        />
      </svg>
    </button>
    <button
      class="tool"
      type="button"
      data-action="forward"
      tabindex="-1"
      data-t-title="chat.timeline.forward"
      data-t-aria="chat.timeline.forward"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="m10 3 4 4-4 4M14 7H7a5 5 0 0 0-5 5v1" />
      </svg>
    </button>
    <button
      class="tool own"
      type="button"
      data-action="edit"
      tabindex="-1"
      data-t-title="chat.timeline.edit"
      data-t-aria="chat.timeline.edit.aria"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M10.5 2.5l3 3-8 8h-3v-3zM8.5 4.5l3 3" />
      </svg>
    </button>
    <button
      class="tool deletable"
      type="button"
      data-action="delete"
      tabindex="-1"
      data-t-title="chat.timeline.delete"
      data-t-aria="chat.timeline.delete"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 7v4M9.2 7v4"
        />
      </svg>
    </button>
    <button
      class="tool"
      type="button"
      data-action="pick"
      tabindex="-1"
      data-t-title="chat.timeline.select"
      data-t-aria="chat.timeline.select"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
        <path d="m5.5 8 1.8 1.8 3.2-3.6" />
      </svg>
    </button>
    <button
      class="tool more"
      type="button"
      data-action="menu"
      tabindex="-1"
      data-t-title="chat.timeline.more"
      data-t-aria="chat.timeline.actions"
      aria-haspopup="menu"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="3.5" cy="8" r="1.2" />
        <circle cx="8" cy="8" r="1.2" />
        <circle cx="12.5" cy="8" r="1.2" />
      </svg>
    </button>
  </div>
</div>
`;

const postTemplate = document.createElement('template');
postTemplate.innerHTML = `
<article class="post">
  <h2 class="title"></h2>
  <div class="meta">
    <span class="nick"></span><span class="bullet">•</span
    ><span class="date"></span>
  </div>
  <p class="excerpt" dir="auto"></p>
  <div class="attachments"></div>
  <div class="post-footer">
    <button class="replies" data-action="article">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 2v5a4 4 0 0 0 4 4h7M10 7l4 4-4 4" />
      </svg>
      <span class="count"></span>
    </button>
    <div class="reactions"></div>
  </div>
  <button
    class="more"
    type="button"
    data-action="menu"
    tabindex="-1"
    data-t-title="chat.timeline.postActions"
    data-t-aria="chat.timeline.actions"
    aria-haspopup="menu"
  >
    ⋯
  </button>
</article>
`;

const articleTemplate = document.createElement('template');
articleTemplate.innerHTML = `
<article class="post-article">
  <h1 class="title"></h1>
  <div class="meta">
    <span class="nick"></span><span class="bullet">•</span
    ><span class="date"></span>
  </div>
  <nav class="outline hidden" data-t-aria="chat.timeline.outline"></nav>
  <div class="post-text" dir="auto"></div>
  <div class="attachments"></div>
  <div class="reactions"></div>
  <button
    class="more"
    type="button"
    data-action="menu"
    tabindex="-1"
    data-t-title="chat.timeline.postActions"
    data-t-aria="chat.timeline.actions"
    aria-haspopup="menu"
  >
    ⋯
  </button>
</article>
`;

const messageEditorTemplate = document.createElement('template');
messageEditorTemplate.innerHTML = `
<form class="message-editor">
  <textarea
    rows="1"
    enterkeyhint="done"
    data-t-aria="chat.timeline.editMessage"
  ></textarea>
  <div class="edit-actions">
    <button class="link-btn" type="button"
      data-t="chat.timeline.cancel"
      data-t-title="chat.timeline.cancelEdit"></button>
    <button class="link-btn" type="submit"
      data-t="chat.timeline.save"
      data-t-title="chat.timeline.saveEdit"></button>
  </div>
</form>
`;

const messageMenuIcons = document.createElement('template');
messageMenuIcons.innerHTML = `
<svg data-action="article" viewBox="0 0 16 16" aria-hidden="true">
  <path
    d="M3 2.5h10V13a.5.5 0 0 1-.5.5H3.5A.5.5 0 0 1 3 13zM5.5 6h5M5.5 9h5"
  />
</svg>
<svg data-action="reply-quote" viewBox="0 0 16 16" aria-hidden="true">
  <path
    d="M2.5 8h4v4h-4zM9.5 8h4v4h-4zM2.5 8c0-2.5 1.5-4 4-4M9.5 8c0-2.5 1.5-4 4-4"
  />
</svg>
<svg data-action="selection" viewBox="0 0 16 16" aria-hidden="true">
  <path d="M3 2v5a4 4 0 0 0 4 4h7M10 7l4 4-4 4" />
</svg>
<svg data-action="pin" viewBox="0 0 16 16" aria-hidden="true">
  <path d="m9 2 5 5-2 1-2 2v2l-1 1-6-6 1-1h2l2-2zM6 10l-4 4" />
</svg>
<svg data-action="copy" viewBox="0 0 16 16" aria-hidden="true">
  <rect x="5" y="5" width="8.5" height="8.5" rx="1" />
  <path d="M3 11H2.5V2.5H11V3" />
</svg>
<svg data-action="download" viewBox="0 0 16 16" aria-hidden="true">
  <path d="M8 2v8m-3-3 3 3 3-3M3 11v3h10v-3" />
</svg>
`;

const reactionButtonTemplate = document.createElement('template');
reactionButtonTemplate.innerHTML = `
<button class="reaction" data-action="react">
  <span class="emoji"></span>
  <span class="count"></span>
</button>
`;

const imageTemplate = document.createElement('template');
imageTemplate.innerHTML = `
<figure class="image">
  <button class="image-open" type="button" data-action="view">
    <img alt="" decoding="async" loading="lazy" />
  </button>
</figure>
`;

const fileTemplate = document.createElement('template');
fileTemplate.innerHTML = `
<div class="file">
  <svg class="file-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <path
      d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z"
    />
  </svg>
  <span class="file-name"></span>
  <span class="file-size"></span>
</div>
`;

const TEMPLATES = [
  messageTemplate,
  postTemplate,
  articleTemplate,
  imageTemplate,
  fileTemplate,
];
for (const template of TEMPLATES) fill(template.content);

const attachmentMenu = () => {
  const menu = button('');
  menu.classList.add('attachment-menu');
  menu.dataset.action = 'attachment-menu';
  menu.title = t('chat.timeline.attachment');
  menu.setAttribute('aria-label', menu.title);
  menu.setAttribute('aria-haspopup', 'menu');
  menu.setAttribute('aria-expanded', 'false');
  menu.append(createIcon('more'));
  return menu;
};

const ITEMS = '.message, .post, .post-article';

const watchLink = (href, name) => {
  const link = element('a', 'link-btn', t('chat.timeline.watch'));
  link.href = href;
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.setAttribute('aria-label', t('chat.timeline.watchAria', { name }));
  return link;
};

const fillAuthor = (element, nick) => {
  element.textContent = userName(nick);
};

const paintFace = (node, id, name, url) => {
  node.style.background = avatarColor(id || name);
  if (!showPhoto(node, url)) node.textContent = initialsOf(name);
};

const nameMentions = (root, nameOf) => {
  for (const link of root.querySelectorAll('a[href^="/?mention="]')) {
    const href = new URL(link.getAttribute('href'), location.origin);
    const peer = href.searchParams.get('mention');
    link.textContent = userName(nameOf(peer));
  }
};

const noteOf = (message, delivery = '', deletion = '') => {
  if (isDeleted(message)) return deletion || t('chat.timeline.deleted');
  if (message.unreadable) return t('chat.timeline.unreadable');
  const edited =
    typeof message.edited === 'number' ? t('chat.timeline.edited') : '';
  return [edited, delivery].filter(Boolean).join(' · ');
};

const fillOutbox = (element, message, details) => {
  const isFailed = message.status === 'failed';
  const buttons = {
    resend: isFailed,
    'cancel-send': isFailed || details.cancellable === true,
    restore: details.restorable === true,
  };
  let isShown = false;
  for (const button of element.querySelectorAll('button')) {
    const isVisible = buttons[button.dataset.action];
    button.hidden = !isVisible;
    isShown ||= isVisible;
  }
  element.classList.toggle('hidden', !isShown);
};

const fillPostHeader = (element, post, name, details) => {
  element.dataset.id = post.id;
  fillAuthor(element.querySelector('.nick'), name);
  element.querySelector('.date').textContent = dateOf(post.timestamp);
  const title = element.querySelector('.title');
  if (!isDeleted(post)) {
    element.classList.toggle('pinned', post.pinned === true);
    title.textContent = post.title;
    return;
  }
  element.classList.add('deleted');
  element.querySelector('.more').remove();
  title.className = 'note';
  title.textContent = noteOf(post, '', details.deletion);
  if (!details.restorable) return;
  const outbox = cloneTemplate(messageTemplate, '.outbox');
  fillOutbox(outbox, post, details);
  element.append(outbox);
};

const paintFileState = (element, text) => {
  let state = element.querySelector(':scope > .file-state');
  if (text === '') return void state?.remove();
  if (!state) {
    state = document.createElement('span');
    state.className = 'file-state';
    element.append(state);
  }
  state.textContent = text;
};

const originOf = (message, name) => {
  if (!message.forwarded) return '';
  if (!message.origin) return t('chat.timeline.forwarded');
  return t('chat.timeline.origin', {
    origin: userName(message.origin),
    name: userName(name),
  });
};

const fillTime = (element, message) => {
  const time = element.querySelector('.time');
  time.textContent = timeOf(message.timestamp);
  const sent = dateOf(message.timestamp);
  const { edited } = message;
  const isEdited = typeof edited === 'number' && !isDeleted(message);
  const changed = isEdited ? dateOf(edited) : '';
  time.title = changed
    ? t('chat.timeline.editedAt', { sent, edited: changed })
    : sent;
};

const createHeadingLink = (index, text) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link-btn';
  button.dataset.action = 'heading';
  button.dataset.heading = index;
  button.textContent = t('chat.timeline.heading', { text: text.trim() });
  return button;
};

const fillQuote = (button, quote) => {
  button.classList.toggle('hidden', !quote);
  if (!quote) return;
  button.dataset.target = quote.id;
  button.classList.toggle('unconfirmed', Boolean(quote.label));
  const author = quote.label ?? userName(quote.nick);
  button.querySelector('.quote-author').textContent = author;
  button.querySelector('.quote-text').textContent = quote.text;
};

const PREVIEW_WIDTH = 320;
const PREVIEW_HEIGHT = 240;
const readIcon = messageTemplate.content.querySelector('.read-aloud');
readIcon.append(createIcon('speaker'));

const toolIcon = (action) => {
  const selector = `[data-action="${action}"]`;
  const icon =
    messageMenuIcons.content.querySelector(selector) ??
    messageTemplate.content.querySelector(`.message-tools ${selector} svg`);
  return icon?.cloneNode(true);
};

const reactedText = (mine, people, emoji) => {
  const names = formatList(people);
  if (!mine) return t('chat.timeline.reacted', { names, emoji });
  if (!names) return t('chat.timeline.reacted.byYou', { emoji });
  return t('chat.timeline.reacted.withYou', { names, emoji });
};

const createReaction = ({ reaction, count, mine, names }) => {
  const button = cloneTemplate(reactionButtonTemplate, '.reaction');
  const emoji = REACTIONS[reaction];
  button.dataset.reaction = reaction;
  button.dataset.count = count;
  button.classList.toggle('mine', mine);
  button.setAttribute('aria-pressed', `${mine}`);
  button.title = reactedText(mine, names, emoji);
  button.querySelector('.emoji').textContent = emoji;
  button.querySelector('.count').textContent = formatNumber(count);
  return button;
};

const fillReactions = (container, reactions) => {
  container.replaceChildren(...reactions.map(createReaction));
};

class ChatTimeline extends globalThis.HTMLElement {
  #days = new Map();
  #aimed = null;
  #renderers = null;
  #isSelecting = false;
  #editor = null;
  #editInput = null;
  #connection = null;

  connectedCallback() {
    if (this.#connection) return;
    if (!this.#editor) {
      this.#editor = cloneTemplate(messageEditorTemplate, '.message-editor');
      fill(this.#editor);
      this.#editInput = this.#editor.querySelector('textarea');
    }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    const input = this.#editInput;
    const cancel = this.#editor.querySelector('[type="button"]');
    cancel.addEventListener(
      'click',
      () => {
        emit(this, 'xxii-edit-cancel');
      },
      { signal },
    );
    this.#editor.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        this.#save();
      },
      { signal },
    );
    input.addEventListener('input', () => resizeInput(input), { signal });
    bindSendKey(input, (event) => !event.shiftKey, this.#save, signal);
    input.addEventListener('keydown', (event) => formatKey(event, input), {
      signal,
    });
  }

  disconnectedCallback() {
    this.#connection?.abort();
    this.#connection = null;
  }

  #save = () => {
    emit(this, 'xxii-edit-save', this.#editInput.value.trim());
  };

  get editorFocused() {
    return this.#editor.contains(this.ownerDocument.activeElement);
  }

  focusEditor() {
    this.#editInput.focus({ preventScroll: true });
  }

  openEditor(row, value, limit) {
    const input = this.#editInput;
    input.maxLength = limit;
    input.value = value;
    if (!this.placeEditor(row)) return false;
    input.focus();
    input.setSelectionRange(value.length, value.length);
    return true;
  }

  placeEditor(row) {
    const line = row?.querySelector('.line, .post-text');
    if (!line || row.classList.contains('deleted')) return false;
    this.#editor.closest(ITEMS)?.classList.remove('editing');
    row.classList.add('editing');
    if (this.#editor.parentElement !== line) line.append(this.#editor);
    resizeInput(this.#editInput);
    return true;
  }

  closeEditor() {
    this.#editor.closest(ITEMS)?.classList.remove('editing');
    this.#editor.remove();
  }

  configure(renderers) {
    this.#renderers = renderers;
  }

  createRecord(record, details, peer) {
    if (!isPost(record)) return this.#message(record, details, peer);
    if (details.isArticle) return this.#article(record, details);
    return this.#postCard(record, details);
  }

  createCallCard(view) {
    const element = this.ownerDocument.createElement('xxii-call-card');
    element.paint(view);
    return element;
  }

  createRecordingCard(view) {
    const element = this.ownerDocument.createElement('xxii-recording-card');
    element.paint(view);
    return element;
  }

  label(className, text) {
    const document = this.ownerDocument;
    const element = document.createElement('div');
    element.className = className;
    const label = document.createElement('span');
    label.textContent = text;
    element.append(label);
    return element;
  }

  day(key, timestamp, parts) {
    const text = dayLabel(timestamp);
    const kept = this.#days.get(key);
    if (kept && !parts.some(({ section }) => section === kept)) {
      const label = kept.firstChild.firstChild;
      if (label.textContent !== text) label.textContent = text;
      return kept;
    }
    const section = this.ownerDocument.createElement('section');
    section.className = 'day';
    section.append(this.label('day-label', text));
    return section;
  }

  reconcile(parts, emptyText) {
    for (const { section, nodes } of parts) syncChildren(section, nodes);
    this.#days = new Map(parts.map(({ key, section }) => [key, section]));
    const sections = parts.map(({ section }) => section);
    if (sections.length === 0) {
      sections.push(this.label('empty-chat', emptyText));
    }
    syncChildren(this, sections);
  }

  paintSelection(isOpen, ids, chosen) {
    if (!isOpen && !this.#isSelecting) return;
    this.#isSelecting = isOpen;
    this.classList.toggle('selecting', isOpen);
    const members = new Set(ids);
    for (const item of this.querySelectorAll(`${ITEMS}, .call-card`)) {
      const { id } = item.dataset;
      const isArticle = item.classList.contains('post-article');
      const isMember = members.has(id);
      item.classList.toggle('dim', isOpen && !isMember && !isArticle);
      item.classList.toggle('inside', isMember);
      item.classList.toggle('chosen', isMember && id === chosen);
    }
  }

  #fillFiles(container, files) {
    const images = files.filter((file) => isImage(file.mime));
    const others = files.filter((file) => !isImage(file.mime));
    const items = others.map((file) => this.#createFile(file));
    if (images.length > 0) {
      const gallery = document.createElement('div');
      gallery.className = 'gallery';
      gallery.append(...images.map((file) => this.#createImage(file)));
      items.unshift(gallery);
    }
    container.replaceChildren(...items);
  }

  #createFile(file) {
    const load = (signal) => this.#renderers.loadFile(file, signal);
    const transcript = this.#renderers.transcriptOf(file, async (signal) => {
      const blob = await load(signal);
      return blob && new Blob([blob], { type: file.mime });
    });
    const video = isVideoFile(file);
    if (video || isNote(file)) {
      const view = this.#renderers.createNote(file, load, {
        save: video ? () => this.#renderers.saveVideo(file.id) : undefined,
        transcript,
        menu: video ? null : attachmentMenu(),
      });
      view.dataset.attachment = file.id;
      view.dataset.blob = file.blob;
      paintFileState(view, this.#renderers.fileState(file.blob));
      const href = video ? watchUrlOf(file) : '';
      if (href) view.append(watchLink(href, file.name));
      return view;
    }
    const element = cloneTemplate(fileTemplate, '.file');
    element.title = file.name;
    element.querySelector('.file-name').textContent = file.name;
    element.querySelector('.file-size').textContent = formatSize(file.size);
    element.dataset.attachment = file.id;
    element.dataset.blob = file.blob;
    element.append(attachmentMenu());
    paintFileState(element, this.#renderers.fileState(file.blob));
    if (!transcript) return element;
    element.append(transcript.toggle);
    return withTranscript(element, transcript.output);
  }

  #createImage(file) {
    const element = cloneTemplate(imageTemplate, '.image');
    const image = element.querySelector('img');
    const { width, height } = fitSize(file, PREVIEW_WIDTH, PREVIEW_HEIGHT);
    image.width = width;
    image.height = height;
    image.alt = file.name;
    element.title = t('chat.timeline.fileTitle', {
      name: file.name,
      size: formatSize(file.size),
    });
    element.dataset.blob = file.blob;
    element.dataset.file = file.id;
    element.dataset.waiting = t('chat.image.waiting');
    image.addEventListener('error', () => element.classList.add('waiting'));
    image.addEventListener('load', () => element.classList.remove('waiting'));
    element.dataset.attachment = file.id;
    element.querySelector('.image-open').dataset.file = file.id;
    element.append(attachmentMenu());
    paintFileState(element, this.#renderers.fileState(file.blob));
    const url = this.#renderers.imageSource(file);
    if (url) image.src = url;
    return element;
  }

  #message(message, details, peer) {
    const element = cloneTemplate(messageTemplate, '.message');
    element.dataset.id = message.id;
    element.classList.toggle('pinned', message.pinned === true);
    element.classList.toggle('continued', details.isContinued);
    const isOwn = message.author === peer;
    element.classList.toggle('own', isOwn);
    element.classList.toggle('deletable', details.deletable === true);
    element.classList.toggle('deleted', isDeleted(message));
    element.classList.toggle('unreadable', message.unreadable === true);
    element.dataset.status = message.status ?? 'confirmed';
    const { threadRoot, isThreadContinued } = details;
    if (threadRoot) {
      const color = colorOf(threadRoot);
      element.classList.add('threaded');
      element.style.setProperty('--thread', `var(--thread-${color})`);
    }
    element.classList.toggle('thread-continued', isThreadContinued);
    fillTime(element, message);
    const face = this.#renderers.authorFace?.(message.author, message.id);
    const avatar = element.querySelector('.message-avatar');
    const url = face?.url ?? '';
    const name = this.#renderers.authorName(message.author, message.nick);
    paintFace(avatar, face?.id || message.author, name, url);
    if (face?.checksum) avatar.dataset.photoChecksum = face.checksum;
    else delete avatar.dataset.photoChecksum;
    fillAuthor(element.querySelector('.author'), name);
    const content = element.querySelector('.content');
    let previous = details.votes;
    const decorateTasks = (blocks) => {
      markMentions(blocks, message.mentions);
      const voting = this.#renderers.votingFor(message, blocks, details.votes);
      previous = voting.previous;
      return voting.tasks;
    };
    const peers = mentions(message);
    renderMarkdown(content, message.content, decorateTasks, peers.size > 0);
    nameMentions(content, this.#renderers.authorName);
    showPreviousVotes(content, previous);
    const read = element.querySelector('.read-aloud');
    read.hidden = !canSpeak() || isDeleted(message) || !message.content?.trim();
    this.#renderers.paintReading(message.id, read);
    element.classList.toggle('mentioned', peers.has(peer));
    element.querySelector('.note').textContent = noteOf(
      message,
      details.delivery,
      details.deletion,
    );
    fillOutbox(element.querySelector('.outbox'), message, details);
    const origin = originOf(message, name);
    const forwarded = element.querySelector('.forwarded');
    forwarded.classList.toggle('hidden', origin === '');
    forwarded.querySelector('.origin').textContent = origin;
    fillQuote(element.querySelector('.quote'), details.quote);
    this.#fillFiles(element.querySelector('.attachments'), details.files);
    fillReactions(element.querySelector('.reactions'), details.reactions);
    const { replyCount } = details;
    const replies = element.querySelector('.replies');
    replies.classList.toggle('hidden', replyCount === 0);
    replies.querySelector('.count').textContent = formatNumber(replyCount);
    replies.setAttribute(
      'aria-label',
      t('chat.timeline.replies', { count: replyCount }),
    );
    return element;
  }

  #postCard(post, details) {
    const element = cloneTemplate(postTemplate, '.post');
    const name = this.#renderers.authorName(post.author, post.nick);
    fillPostHeader(element, post, name, details);
    const excerpt = element.querySelector('.excerpt');
    excerpt.textContent = plainOf(post.content);
    const attachments = element.querySelector('.attachments');
    this.#fillFiles(attachments, details.files);
    element.querySelector('.replies .count').textContent = t(
      'chat.timeline.replyCount',
      { count: details.replyCount },
    );
    fillReactions(element.querySelector('.reactions'), details.reactions);
    return element;
  }

  #article(post, details) {
    const element = cloneTemplate(articleTemplate, '.post-article');
    const name = this.#renderers.authorName(post.author, post.nick);
    fillPostHeader(element, post, name, details);
    if (isDeleted(post)) return element;
    const blocks = parseMarkdown(post.content);
    markMentions(blocks, post.mentions);
    const { tasks, previous } = this.#renderers.votingFor(
      post,
      blocks,
      details.votes,
    );
    const nodes = blocks.map((block) => renderBlock(block, tasks));
    const links = [];
    for (let i = 0; i < blocks.length; i++) {
      const { type, level, children } = blocks[i];
      if (type !== 'heading' || level > 3) continue;
      nodes[i].dataset.heading = i;
      links.push(createHeadingLink(i, plainInline(children)));
    }
    const text = element.querySelector('.post-text');
    text.classList.add('md');
    text.replaceChildren(...nodes);
    nameMentions(text, this.#renderers.authorName);
    showPreviousVotes(text, previous);
    const outline = element.querySelector('.outline');
    outline.replaceChildren(...links);
    outline.classList.toggle('hidden', links.length < 2);
    this.#fillFiles(element.querySelector('.attachments'), details.files);
    fillReactions(element.querySelector('.reactions'), details.reactions);
    return element;
  }

  item(id) {
    if (!id) return null;
    const selector = `[data-id="${CSS.escape(id)}"]`;
    return this.querySelector(selector);
  }

  kind(node) {
    if (node.isConnected && !this.contains(node)) return '';
    if (node.classList.contains('message')) return 'message';
    if (node.classList.contains('post-article')) return 'article';
    if (node.classList.contains('post')) return 'post';
    return '';
  }

  entries() {
    return [...this.querySelectorAll(ITEMS)];
  }

  focusEntry(node, scroll = true) {
    if (!this.contains(node)) return;
    node.tabIndex = -1;
    node.addEventListener(
      'blur',
      () => {
        node.removeAttribute('tabindex');
      },
      { once: true },
    );
    node.focus({ preventScroll: true });
    if (scroll) node.scrollIntoView({ block: 'nearest' });
  }

  voteFocus(node) {
    const choice = node?.matches?.('.vote-choice') === true;
    if (!choice || !this.contains(node)) return null;
    const row = node.closest(ITEMS);
    return { id: row?.dataset.id ?? '', choice: node.dataset.choice ?? '' };
  }

  focusVote(id, choice) {
    const row = this.item(id);
    if (!row) return false;
    for (const input of row.querySelectorAll('.vote-choice')) {
      if (input.dataset.choice !== choice) continue;
      input.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  markFound(node) {
    this.clearFound();
    node.classList.add('found');
    node.addEventListener(
      'blur',
      () => {
        node.classList.remove('found');
      },
      { once: true },
    );
  }

  clearFound() {
    for (const node of this.querySelectorAll('.found')) {
      node.classList.remove('found');
    }
  }

  divider() {
    return this.querySelector('.new-divider');
  }

  messageIds() {
    const rows = this.querySelectorAll('.message');
    return [...rows].map((row) => row.dataset.id);
  }

  paintPicked(ids) {
    const picking = ids !== null;
    this.classList.toggle('picking', picking);
    for (const row of this.querySelectorAll('.message')) {
      const picked = picking && ids.has(row.dataset.id);
      row.classList.toggle('picked', picked);
    }
  }

  readControl(id) {
    return this.item(id)?.querySelector('.read-aloud') ?? null;
  }

  paintSending(message, details) {
    const element = this.item(message.id);
    if (!element?.classList.contains('message')) return;
    const note = element.querySelector('.note');
    note.textContent = noteOf(message, details.delivery);
    fillOutbox(element.querySelector('.outbox'), message, details);
  }

  paintFile(blob, text) {
    const selector = `[data-blob="${CSS.escape(blob)}"]`;
    for (const element of this.querySelectorAll(selector)) {
      paintFileState(element, text);
    }
  }

  reloadImages(blob) {
    const selector = `.image[data-blob="${CSS.escape(blob)}"] img`;
    for (const image of this.querySelectorAll(selector)) {
      const source = image.getAttribute('src');
      if (source) image.src = source;
    }
  }

  heading(index) {
    return this.querySelector(`[data-heading="${index}"]`);
  }

  move(current, delta) {
    const items = this.entries();
    const index = items.indexOf(current) + delta;
    if (index >= 0 && index < items.length) return items[index];
    return index < 0 ? 'older' : 'composer';
  }

  lastEntry() {
    return this.entries().at(-1) ?? null;
  }

  aim(node = null) {
    if (this.#aimed === node) return;
    this.#aimed?.classList.remove('targeted');
    this.#aimed = node;
    node?.classList.add('targeted');
  }
}

globalThis.customElements.define('xxii-chat-timeline', ChatTimeline);

export { ITEMS, toolIcon };
