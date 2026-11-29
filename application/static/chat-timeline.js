import {
  dateOf,
  timeOf,
  cloneTemplate,
  dayLabel,
  plural,
  syncChildren,
} from './view.js';
import { isAvatar, isDeleted, isPost } from './chat.js';
import { colorOf } from './replies.js';
import { createIcon } from './icons.js';
import { canSpeak } from './speech.js';
import { mentions, markMentions } from './chat-contacts.js';
import { element } from './view.js';
import { videoUrlOf } from './video-pieces.js';
import { timeText } from './recording-files.js';
import { parseMarkdown, plainOf, plainInline } from './markdown.js';
import { renderMarkdown, renderBlock } from './markdown-view.js';
import { showPreviousVotes } from './voting.js';

const ITEMS = '.message, .post, .post-article';

const videoContent = (record) => {
  if (!record.video || isDeleted(record)) return record.content;
  return (
    record.content?.replace(/\n?\n?\[Watch video\]\(https?:[^\s]+\)$/, '') ?? ''
  );
};

const addVideoCard = (container, record) => {
  if (!record.video || isDeleted(record)) return;
  const chat = record.chat ?? record.feed;
  const url = videoUrlOf(record.video, { chat, message: record.id });
  if (!url) return;
  const card = element('a', 'video-post');
  card.href = url;
  card.target = '_blank';
  card.rel = 'noreferrer';
  if (record.videoPoster && isAvatar(record.videoPoster)) {
    const image = element('img');
    image.src = record.videoPoster;
    image.alt = '';
    image.loading = 'lazy';
    card.append(image);
  }
  const title = record.videoTitle || record.title || 'Shared video';
  card.append(element('strong', '', title));
  const parts = ['▶ Watch'];
  if (record.videoDuration > 0) parts.push(timeText(record.videoDuration));
  card.append(element('span', 'muted', parts.join(' · ')));
  container.append(card);
};

const fillPostHeader = (element, post) => {
  element.dataset.id = post.id;
  element.classList.toggle('pinned', post.pinned === true);
  element.querySelector('.title').textContent = post.title;
  element.querySelector('.nick').textContent = post.nick;
  element.querySelector('.date').textContent = dateOf(post.timestamp);
};

const noteOf = (message) => {
  if (isDeleted(message)) return 'message deleted';
  return typeof message.edited === 'number' ? 'edited' : '';
};

const originOf = (message) => {
  if (!message.forwarded) return '';
  return message.origin ? `from ${message.origin}` : 'forwarded';
};

const fillTime = (element, message) => {
  const time = element.querySelector('.time');
  time.textContent = timeOf(message.timestamp);
  const sent = dateOf(message.timestamp);
  const { edited } = message;
  const isEdited = typeof edited === 'number' && !isDeleted(message);
  time.title = isEdited ? `${sent}, edited ${dateOf(edited)}` : sent;
};

const createHeadingLink = (index, text) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link-btn';
  button.dataset.action = 'heading';
  button.dataset.heading = index;
  button.textContent = `→ ${text.trim()}`;
  return button;
};

const fillQuote = (button, quote) => {
  button.classList.toggle('hidden', !quote);
  if (!quote) return;
  button.dataset.target = quote.id;
  button.querySelector('.quote-author').textContent = quote.nick;
  button.querySelector('.quote-text').textContent = quote.text;
};

class ChatTimeline extends globalThis.HTMLElement {
  #days = new Map();
  #messageTemplate = null;
  #postTemplate = null;
  #articleTemplate = null;
  #renderers = null;
  #isSelecting = false;

  connectedCallback() {
    if (this.#messageTemplate) return;
    this.#messageTemplate = this.querySelector('#message-template');
    this.#postTemplate = this.querySelector('#post-template');
    this.#articleTemplate = this.querySelector('#article-template');
    const read = this.#messageTemplate.content.querySelector('.read-aloud');
    read.append(createIcon('speaker', this.ownerDocument));
  }

  configure(renderers) {
    this.#renderers = renderers;
  }

  toolIcon(selector) {
    return this.#messageTemplate.content.querySelector(
      `.message-tools ${selector} svg`,
    );
  }

  createRecord(record, details, peer) {
    if (!isPost(record)) return this.#message(record, details, peer);
    if (details.isArticle) return this.#article(record, details);
    return this.#postCard(record, details);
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

  #message(message, details, peer) {
    const element = cloneTemplate(this.#messageTemplate, '.message');
    element.dataset.id = message.id;
    element.classList.toggle('pinned', message.pinned === true);
    element.classList.toggle('continued', details.isContinued);
    element.classList.toggle('own', message.author === peer);
    element.classList.toggle('deleted', isDeleted(message));
    const { threadRoot, isThreadContinued } = details;
    if (threadRoot) {
      const color = colorOf(threadRoot);
      element.classList.add('threaded');
      element.style.setProperty('--thread', `var(--thread-${color})`);
    }
    element.classList.toggle('thread-continued', isThreadContinued);
    fillTime(element, message);
    element.querySelector('.author').textContent = message.nick;
    const content = element.querySelector('.content');
    let previous = details.votes;
    renderMarkdown(content, videoContent(message), (blocks) => {
      markMentions(blocks, message.mentions);
      const voting = this.#renderers.votingFor(message, blocks, details.votes);
      previous = voting.previous;
      return voting.tasks;
    });
    showPreviousVotes(content, previous);
    addVideoCard(content, message);
    const read = element.querySelector('.read-aloud');
    read.hidden =
      !canSpeak() || isDeleted(message) || !videoContent(message)?.trim();
    this.#renderers.paintReading(message.id, read);
    element.classList.toggle('mentioned', mentions(message).has(peer));
    element.querySelector('.note').textContent = noteOf(message);
    const origin = originOf(message);
    const forwarded = element.querySelector('.forwarded');
    forwarded.classList.toggle('hidden', origin === '');
    forwarded.querySelector('.origin').textContent = origin;
    fillQuote(element.querySelector('.quote'), details.quote);
    this.#renderers.fillFiles(
      element.querySelector('.attachments'),
      details.files,
    );
    this.#renderers.fillReactions(
      element.querySelector('.reactions'),
      details.reactions,
    );
    const { replyCount } = details;
    const replies = element.querySelector('.replies');
    replies.classList.toggle('hidden', replyCount === 0);
    replies.querySelector('.count').textContent = replyCount;
    const count = plural(replyCount, 'reply', 'replies');
    replies.setAttribute('aria-label', `${count}, select thread`);
    return element;
  }

  #postCard(post, details) {
    const element = cloneTemplate(this.#postTemplate, '.post');
    fillPostHeader(element, post);
    const excerpt = element.querySelector('.excerpt');
    excerpt.textContent = plainOf(videoContent(post));
    const attachments = element.querySelector('.attachments');
    this.#renderers.fillFiles(attachments, details.files);
    addVideoCard(attachments, post);
    const count = plural(details.replyCount, 'reply', 'replies');
    element.querySelector('.replies .count').textContent = count;
    this.#renderers.fillReactions(
      element.querySelector('.reactions'),
      details.reactions,
    );
    return element;
  }

  #article(post, details) {
    const element = cloneTemplate(this.#articleTemplate, '.post-article');
    fillPostHeader(element, post);
    const blocks = parseMarkdown(videoContent(post));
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
    showPreviousVotes(text, previous);
    addVideoCard(text, post);
    const outline = element.querySelector('.outline');
    outline.replaceChildren(...links);
    outline.classList.toggle('hidden', links.length < 2);
    this.#renderers.fillFiles(
      element.querySelector('.attachments'),
      details.files,
    );
    this.#renderers.fillReactions(
      element.querySelector('.reactions'),
      details.reactions,
    );
    return element;
  }
}

globalThis.customElements.define('xxii-chat-timeline', ChatTimeline);

export { ITEMS, videoContent };
