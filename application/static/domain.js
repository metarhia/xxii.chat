import { REACTIONS, ICONS, CHANNELS, GENERAL } from './chat.js';
import { MAX_LENGTH, TEXT_LENGTH, QUOTE_LENGTH } from './chat.js';
import { validate, seed } from './chat.js';
import { pairOf, isPair, directUnit } from './chat.js';
import { isFeed, isPost, labelOf, parseTitle } from './chat.js';
import { saveAuthor, createChannel, describe } from './chat.js';
import { createMessage, createPost, setReaction, pin } from './chat.js';
import { editMessage, editPost, deleteMessage, isDeleted } from './chat.js';
import { setVote, containerOf } from './chat.js';
import { startCall as saveCall, endCall as saveCallEnd } from './chat.js';
import { startRecording as saveRecording } from './chat.js';
import { stopRecording as saveRecordingStop } from './chat.js';
import { MAX_FILE_SIZE, attachFile, attachmentsOf } from './chat.js';
import { listChannels, listAuthors } from './chat.js';
import { threadsOf, activityOf, reactionsOf, unreadOf } from './chat.js';
import { lineageOf } from './chat.js';
import { rootOf, threadOf, threadRootOf } from './replies.js';
import { colorOf, repliesToMe } from './replies.js';
import { isImage, storeFile, readFile, saveFile } from './files.js';
import { readBlob, onFileStored } from './files.js';
import { isVideoFile, importVideo } from './video-library.js';
import { timeOf, dateOf, dayKey, dayOf, dayLabel, plural } from './view.js';
import { formatSize, fitSize, readSetting, writeSetting } from './view.js';
import { readMap, writeMap, cloneTemplate, setBadge } from './view.js';
import { syncChildren } from './view.js';
import { isEditable, isReducedMotion } from './view.js';
import { parseMarkdown, plainOf, plainInline } from './markdown.js';
import { hasOpenFence } from './markdown.js';
import { renderMarkdown, renderBlock, formatKey } from './markdown-view.js';
import { choicesOf, voteIdOf, votesOf } from './voting.js';
import { voteControls, showPreviousVotes } from './voting.js';
import { CallPreferences } from './call-preferences.js';
import { ICE_KEY, isIceUrl, readIce, writeIce, buildIce } from './ice.js';
import { Press, Menu, Lightbox, Switcher } from './overlays.js';
import { dismissMenu } from './overlays.js';
import { Replica, Uplink } from './globalstorage.js';
import { generateUUID } from './metautil.js';
import { Mesh } from './mesh.js';
import { Application } from './application.js';
import { CallSession } from './call.js';
import { requestCallNotifications } from './notifications.js';
import { CallStage, RingAlert } from './stage.js';
import { Recordings, countRecordings } from './recordings.js';
import { localIdsOf, sameIds } from './recording-links.js';
import { linksOf, callLinkText } from './recording-links.js';
import { resetSettings } from './settings-reset.js';
import { SoloCapture } from './capture.js';
import { SettingsView } from './settings.js';
import { MessageNotices } from './message-notice.js';
import { RecordingsScreen } from './recordings-screen.js';
import { ProfileRow } from './profile-row.js';
import { AVATAR_KEY, showPhoto } from './avatar.js';
import { isAvatar, readMentionTargets } from './chat.js';
import { linkOf, summaryOf } from './settings-about.js';
import { Folders, FOLDERS_KEY } from './folders.js';
import { Hidden, HIDDEN_KEY, isReturning } from './hidden.js';
import { askConfirm } from './confirm-dialog.js';
import { createIcon } from './icons.js';
import { ChatCollections, isSaved, saveRecord } from './chat-collections.js';
import { isBlocked, setBlocked } from './chat-collections.js';
import { ChatMedia, captureNote, isNote } from './chat-media.js';
import { canRecognize, canSpeak, canTranscribe } from './speech.js';
import { canRecognizeTrack } from './speech.js';
import { defaultLanguage, recognize, speak, speechMessage } from './speech.js';
import { transcribe, transcriptResult, transcriptFailure } from './speech.js';
import { bindTranscript, stopTranscription } from './speech-controls.js';
import { transcriptLanguagePicker } from './speech-controls.js';
import {
  isContactPeer,
  inviteUrl,
  contactLink,
  mentions,
  markMentions,
  mentionTags,
  resolveMentions,
  chooseMention,
  setRequest,
  requestState,
} from './chat-contacts.js';
import { button, element, openCollection } from './collection-dialog.js';
import { readShare, videoUrlOf } from './video-pieces.js';
import { openWatchLibrary } from './watch-library.js';
import { timeText } from './recording-files.js';

const PANELS = {
  pins: 'Pinned',
  members: 'Members',
  capture: 'Capture',
};

const SHORTCUTS = {
  f: (app) => app.toggleSearch(),
  p: (app) => app.togglePanel('pins'),
  k: (app) => app.toggleSwitcher(),
  ',': (app) => app.openSettings(''),
};

const SCREEN_SHORTCUTS = { k: SHORTCUTS.k };

const COLLECTION_COMMANDS = [
  'saved',
  'followed',
  'playlists',
  'later',
  'continueWatching',
];

const COMMANDS = {
  playlists: {
    icon: '▶',
    label: 'Playlists',
    run: () => openWatchLibrary(),
  },
  later: {
    icon: '◷',
    label: 'Watch Later',
    run: () => openWatchLibrary('Watch Later'),
  },
  continueWatching: {
    icon: '▶',
    label: 'Continue Watching',
    run: () => openWatchLibrary('Continue Watching'),
  },
  saved: {
    icon: '★',
    label: 'Saved Messages',
    run: (app) => app.collections.openSaved(),
  },
  followed: {
    icon: '↩',
    label: 'Followed threads',
    run: (app) => app.collections.openFollowed(),
  },
  settings: {
    icon: '⚙',
    label: 'Settings',
    run: (app) => app.openSettings(''),
  },
  shortcuts: {
    icon: '⌨',
    label: 'Keyboard shortcuts',
    run: (app) => app.openSettings('shortcuts'),
  },
  recordings: {
    icon: '▶',
    label: 'Recordings',
    run: (app) => app.openLibrary(),
  },
  capture: {
    icon: '⏺',
    label: 'New capture',
    run: (app) => app.openCapture(''),
  },
};

const NAV_ACTIONS = {
  add: (app, { folder }) => app.addToFolder(folder),
  remove: (app, { folder, item }) => app.removeFromFolder(folder, item),
  mine: (app, { chat }) => app.jumpToReply(chat),
  more: (app, dataset, button) => app.toggleNavMenu(button),
};

const HIDING = {
  chat: { kind: 'chats', text: (name) => `Left ${name}` },
  feed: { kind: 'feeds', text: (name) => `Unsubscribed from ${name}` },
  contact: { kind: 'contacts', text: (name) => `Removed ${name}` },
};

const LEAVE_LABELS = {
  chat: 'Leave chat',
  feed: 'Unsubscribe',
  contact: 'Remove contact',
};

const NAV_MENU_ACTIONS = {
  media: (app) => app.collections.openMedia(),
  'contact-request': (app, entry, { id }) => app.offerContact(id),
  'contact-block': (app, entry, { id }) => app.toggleBlock(id),
  leave: (app, entry, target) => app.hideTarget(target),
  'toggle-folder': (app, entry, target) => {
    app.placeTarget(entry.folder, target, entry.checked);
  },
  'folder-add': (app, entry, target) => app.addToFolder(target.id),
  'folder-new': (app, entry, target) => app.startNaming('', target.id),
  'folder-rename': (app, entry, target) => app.startNaming(target.id, ''),
  'folder-delete': (app, entry, target) => app.deleteFolder(target.id),
};

const videoContent = (record) => {
  if (!record.video || isDeleted(record)) return record.content;
  return (
    record.content?.replace(/\n?\n?\[Watch video\]\(https?:[^\s]+\)$/, '') ?? ''
  );
};

const isSpeechMedia = (file) =>
  isVideoFile(file) ||
  (file.type ?? file.mime)?.startsWith('audio/') ||
  /\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i.test(file.name);

const withTranscript = (file, transcript) => {
  const wrapper = element('div', 'file-with-transcript');
  wrapper.append(file, transcript);
  return wrapper;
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

const readAvatar = () => {
  const avatar = readSetting(AVATAR_KEY, '');
  return isAvatar(avatar) ? avatar : '';
};

const beginCall = (app) => {
  requestCallNotifications();
  app.startCall(app.chat).catch((error) => app.report(error));
};

const callUrl = (id, token) => {
  const call = encodeURIComponent(id);
  const base = `${location.origin}/?call=${call}`;
  if (!token) return base;
  return `${base}&t=${encodeURIComponent(token)}`;
};

const readCallLink = () => {
  const params = new URLSearchParams(location.search);
  const call = params.get('call') ?? '';
  if (call === '') return null;
  return { call, token: params.get('t') ?? '' };
};

const messageUrl = (chat, id) => {
  const params = new URLSearchParams({ chat, message: id });
  return `${location.origin}/?${params}`;
};

const readMessageLink = () => {
  const params = new URLSearchParams(location.search);
  const chat = params.get('chat') ?? '';
  const message = params.get('message') ?? '';
  if (chat === '' || message === '') return null;
  const seconds = params.get('at');
  const at =
    seconds !== null && /^\d+(?:\.\d{1,3})?$/.test(seconds)
      ? Number(seconds)
      : null;
  return { chat, message, at };
};

const commandEntries = () => {
  const canRecord = typeof MediaRecorder === 'function';
  const entries = [];
  for (const command in COMMANDS) {
    if (command === 'capture' && !canRecord) continue;
    const { icon, label } = COMMANDS[command];
    const kind = 'command';
    const id = command;
    const searchOnly = COLLECTION_COMMANDS.includes(command);
    entries.push({
      id,
      command,
      kind,
      icon,
      label,
      unread: 0,
      time: 0,
      searchOnly,
    });
  }
  return entries;
};

const readSettingsLink = () => {
  const params = new URLSearchParams(location.search);
  return params.has('settings') ? params.get('settings') : null;
};

const fragmentOf = (id) => {
  const selection = window.getSelection();
  const text = selection.toString().trim();
  if (!text || selection.rangeCount === 0) return '';
  const owner = (node) => node?.parentElement?.closest('.message');
  const first = owner(selection.anchorNode);
  const last = owner(selection.focusNode);
  const isInside = first && first === last && first.dataset.id === id;
  return isInside ? text.slice(0, QUOTE_LENGTH).trim() : '';
};

const MESSAGE_ACTIONS = {
  react: (app, id, { dataset }) => app.toggleReaction(id, dataset.reaction),
  reply: (app, id) => app.startReply(id),
  'reply-hover': (app, id) => app.startReply(id, fragmentOf(id)),
  'reply-quote': (app, id) => app.startQuotedReply(id),
  article: (app, id) => app.openArticle(id),
  selection: (app, id) => app.selectThread(id),
  counter: (app, id) => app.selectThread(id, false),
  quote: (app, id, { dataset }) => app.jumpToQuoted(dataset.target, id),
  menu: (app, id, button) => app.toggleMenuAt(id, button),
  pin: (app, id) => app.togglePin(id),
  save: (app, id) => app.saveMessage(id),
  follow: (app, id) => app.followMessage(id),
  copy: (app, id) => app.copyText(id),
  'read-aloud': (app, id) => app.readMessage(id),
  'screen-comment': (app, id) => app.toggleStudioComment(id),
  share: (app, id) => app.shareMessage(id),
  forward: (app, id) => app.forwardMessages([id]),
  edit: (app, id) => app.startEdit(id),
  delete: (app, id) => app.deleteMessages([id]),
  pick: (app, id) => app.startPicking(id),
  origin: (app, id) => app.openOrigin(id),
  view: (app, id, { dataset }) => app.viewImage(dataset.file),
  download: (app, id, { dataset }) => app.downloadFile(dataset.file),
  'save-video': (app, id, { dataset }) => app.saveIncomingVideo(dataset.file),
  heading: (app, id, { dataset }) => app.scrollToHeading(dataset.heading),
  'join-call': beginCall,
  'call-back': beginCall,
  'watch-recording': (app, id, { dataset }) =>
    app.watchRecordings(dataset.ids.split(',')),
};

const ITEM_KEYS = {
  ArrowUp: (app, item) => app.moveSelection(item, -1),
  ArrowDown: (app, item) => app.moveSelection(item, 1),
  Enter: (app, item) => app.openMenuFor(item),
  r: (app, item) => {
    const { id } = item.dataset;
    app.startReply(id, fragmentOf(id));
  },
  f: (app, item) => app.selectThread(item.dataset.id),
  e: (app, item) => app.startEdit(item.dataset.id),
  l: (app, item, event) => {
    if (!event.repeat) app.readMessage(item.dataset.id);
  },
};

const LAYER_ACTIONS = ['selection', 'forward', 'pick'];

const THREAD_KEYS = {
  '[': -1,
  ']': 1,
  ArrowUp: -1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowRight: 1,
};

const LAYERS = {
  menu: (app) => {
    app.hideMenu();
    dismissMenu('back');
  },
  lightbox: (app) => app.lightbox.close(),
  switcher: (app) => app.hideSwitcher(),
  sidebar: (app) => app.app.classList.remove('menu-open'),
  panel: (app) => app.hidePanel(),
  call: (app) => app.callStage?.collapse(),
  callSheet: (app) => app.callStage?.hideSheet(),
  callDialog: (app) => app.callStage?.controls?.closeDialog(),
  selection: (app) => app.leaveThread(),
  picking: (app) => app.leavePicking(),
  article: (app) => app.leaveArticle(),
  settings: (app) => app.leaveSettings(),
  recordings: (app) => app.leaveRecordings(),
  'recording-editor': (app) => app.recordings.requestEditorClose(),
  'recording-properties': (app) => app.recordings.closeProperties(),
  'video-share': (app) => app.recordings.shares.closeDialog(),
  'settings-section': (app) => app.settings.showList(),
};

const LIGHTBOX_KEYS = { ArrowLeft: -1, ArrowRight: 1 };
const CHAT_KEYS = { ArrowUp: -1, ArrowDown: 1 };

const STATES = {
  linked: 'webrtc',
  online: 'online',
  away: 'away',
  offline: 'offline',
  unknown: 'known author',
};

const STATUS_ORDER = ['linked', 'online', 'away', 'offline', 'unknown'];
const UNITS = [
  'chat',
  'cache',
  'presence',
  'signal',
  'files',
  'ice',
  'call',
  'stream',
];
const PERSON_FLAGS = ['mic', 'camera', 'screen', 'hand'];
const PROGRAM_FLAGS = ['recording', 'live', 'optOut'];
const CALL_FLAGS = PERSON_FLAGS.concat(PROGRAM_FLAGS);
const ITEMS = '.message, .post, .post-article';
const CHAT_ITEMS = '.nav-item[data-id], .nav-item[data-peer]';
const TITLE = 'XXII Chat';
const NARROW = '(max-width: 900px)';
const COARSE = '(pointer: coarse)';
const FLASH_COLOR = 'rgba(255, 97, 0, 0.25)';
const MAX_FILE_MB = MAX_FILE_SIZE / 1024 / 1024;
const PAGE_SIZE = 50;
const GROUP_MS = 5 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const REVOKE_MS = 10000;
const UNDO_MS = 5000;
const RETRY_MS = 2000;
const MAX_RETRY_MS = 30000;
const FLASH_MS = 1600;
const MENU_INDENT_PX = 48;
const BOTTOM_PX = 40;
const SELECTION_PAGES = 10;
const PREVIEW_WIDTH = 320;
const PREVIEW_HEIGHT = 240;
const INPUT_RATIO = 0.4;
const CHAT_KEY = 'xxii:chat';
const NICK_KEY = 'xxii:nick';
const PEER_KEY = 'xxii:peer';
const SINCE_KEY = 'xxii:since';
const READ_KEY = 'xxii:read';
const DRAFTS_KEY = 'xxii:drafts';
const MENTION_DRAFTS_KEY = 'xxii:mention-drafts';
const COLLAPSED_KEY = 'xxii:collapsed';
const SIDEBAR_KEY = 'xxii:sidebar';
const TAB_KEY = 'xxii:tab';

const markRemovable = (item, folder, id) => {
  const remove = item.querySelector('.remove-btn');
  remove.classList.toggle('hidden', !folder);
  if (!folder) return;
  remove.dataset.folder = folder.id;
  remove.dataset.item = id;
};

const keyOf = (target) => `${target.kind}:${target.id}`;

const storageOf = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const tabId = () => {
  const storage = globalThis.sessionStorage;
  if (!storage) return generateUUID();
  const saved = storage.getItem(TAB_KEY);
  if (saved) return saved;
  const id = generateUUID();
  storage.setItem(TAB_KEY, id);
  return id;
};

const loadPeerId = () => {
  const saved = readSetting(PEER_KEY, '');
  if (saved) return saved;
  const id = generateUUID();
  writeSetting(PEER_KEY, id);
  return id;
};

const loadSince = () => {
  const saved = Number(readSetting(SINCE_KEY, '0'));
  if (saved > 0) return saved;
  const now = Date.now();
  writeSetting(SINCE_KEY, `${now}`);
  return now;
};

const shortId = (peer) => `peer-${peer.slice(0, 6)}`;

const byStatus = (a, b) => {
  const order = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
  return order || (a.nick > b.nick ? 1 : -1);
};

const createContact = (peer) => ({
  peer,
  nick: '',
  status: 'unknown',
  time: 0,
});

const createReactionButtons = () => {
  const names = Object.keys(REACTIONS);
  const buttons = new Array(names.length).fill(null);
  for (let i = 0; i < names.length; i++) {
    const reaction = names[i];
    const button = document.createElement('button');
    button.type = 'button';
    button.title = reaction;
    button.dataset.action = 'react';
    button.dataset.reaction = reaction;
    button.textContent = REACTIONS[reaction];
    buttons[i] = button;
  }
  return buttons;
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

const pickLine = (record) => `${record.nick}: ${record.content}`;

const createHeadingLink = (index, text) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link-btn';
  button.dataset.action = 'heading';
  button.dataset.heading = index;
  button.textContent = `→ ${text.trim()}`;
  return button;
};

const CONTROLS = 'button, a, input, .message-editor, .speech-transcript';
const SEARCH_KEEP =
  '#search-bar, #search-btn, .call-tabs-search, .message-list';

const replyTargetOf = (event) => {
  const item = event.target.closest('.message');
  if (!item?.dataset.id) return null;
  const isControl = event.target.closest(CONTROLS) !== null;
  return isControl ? null : item;
};

const quoteOf = (id, view, fragment = '') => {
  const parent = view.records.get(id);
  if (fragment) return { id, nick: parent?.nick ?? '', text: fragment };
  if (!parent) return { id, nick: '', text: 'message is not loaded yet' };
  const files = view.attachments.get(id) ?? [];
  const names = files.map((file) => file.name).join(', ');
  const line = (parent.title ?? plainOf(parent.content)).split('\n')[0];
  const text = line || (names ? `📎 ${names}` : '');
  return { id, nick: parent.nick, text };
};

const articleInfo = (view) => {
  const count = plural(view.shown.length - 1, 'reply', 'replies');
  return `post · ${count}`;
};

const readDrafts = () => {
  const drafts = readMap(DRAFTS_KEY);
  for (const key of drafts.keys()) {
    if (key.includes('/')) drafts.delete(key);
  }
  return drafts;
};

const fillQuote = (button, quote) => {
  button.classList.toggle('hidden', !quote);
  if (!quote) return;
  button.dataset.target = quote.id;
  button.querySelector('.quote-author').textContent = quote.nick;
  button.querySelector('.quote-text').textContent = quote.text;
};

const pointBelow = (item) => {
  const rect = item.getBoundingClientRect();
  return { x: rect.left + MENU_INDENT_PX, y: rect.bottom };
};

const selectItem = (item, scroll = true) => {
  item.tabIndex = -1;
  item.addEventListener('blur', () => item.removeAttribute('tabindex'), {
    once: true,
  });
  item.focus({ preventScroll: true });
  if (scroll) item.scrollIntoView({ block: 'nearest' });
};

const readCollapsed = () => {
  const saved = readSetting(COLLAPSED_KEY, '');
  return new Set(saved.split(',').filter(Boolean));
};

const kindOf = (item) => {
  if (item.classList.contains('message')) return 'message';
  if (item.classList.contains('post')) return 'post';
  return 'article';
};

const isGrouped = (previous, message, isSameThread) => {
  if (!isSameThread) return false;
  if (!previous || isPost(previous) || isPost(message)) return false;
  const isSameAuthor = previous.author === message.author;
  const isClose = message.timestamp - previous.timestamp < GROUP_MS;
  return isSameAuthor && isClose;
};

const createLabel = (className, text) => {
  const element = document.createElement('div');
  element.className = className;
  const label = document.createElement('span');
  label.textContent = text;
  element.append(label);
  return element;
};

const createDay = (timestamp) => {
  const section = document.createElement('section');
  section.className = 'day';
  section.append(createLabel('day-label', dayLabel(timestamp)));
  return section;
};

const minutesBetween = (start, end) => {
  const rounded = Math.round((end - start) / MINUTE_MS);
  if (rounded < 1) return 1;
  return rounded;
};

const minutesOf = (record) => minutesBetween(record.timestamp, record.ended);

const recordingLabel = (record, isLive) => {
  const nick = record.nick || 'guest';
  if (typeof record.stopped === 'number') {
    const minutes = minutesBetween(record.timestamp, record.stopped);
    const action = record.call === '' ? 'captured' : 'recorded';
    return `● ${nick} ${action} ${minutes} min`;
  }
  return isLive ? `● ${nick} recording` : `● ${nick} recorded`;
};

const isInCall = (session) =>
  session?.phase === 'joined' || session?.phase === 'reconnecting';

const isMissed = (record) => record.peak === 1 && isPair(record.chat);

const callLabel = (record, live) => {
  const nick = record.nick || 'guest';
  if (typeof record.ended === 'number') {
    const missed = isMissed(record);
    if (missed) return `📞 missed call from ${nick}`;
    const minutes = minutesOf(record);
    const names = record.names ?? '';
    return `📞 ${nick} · ${minutes} min · ${names}`;
  }
  const time = timeOf(record.timestamp);
  const started = `📞 ${nick} · started ${time}`;
  if (!live) return started;
  return `${started} · ${live.count} in call`;
};

const callAction = (record, live) => {
  if (typeof record.ended !== 'number') {
    if (!live) return null;
    return { action: 'join-call', label: 'join' };
  }
  const missed = isMissed(record);
  if (!missed) return null;
  return { action: 'call-back', label: 'call back' };
};

const actionButton = (action, label) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link-btn';
  button.dataset.action = action;
  button.textContent = label;
  return button;
};

const imagesOf = (checksum) => {
  const selector = `.image[data-checksum="${checksum}"]`;
  return document.querySelectorAll(selector);
};

const isNarrow = () => matchMedia(NARROW).matches;

const resizeInput = (input) => {
  input.style.height = 'auto';
  const limit = Math.round(window.innerHeight * INPUT_RATIO);
  input.style.height = `${Math.min(input.scrollHeight, limit)}px`;
};

const scrollBehavior = () => (isReducedMotion() ? 'auto' : 'smooth');

const isItem = (element) => element?.matches?.(ITEMS) === true;

class Logger {
  #output;

  constructor(outputId) {
    this.#output = document.getElementById(outputId);
  }

  log(...args) {
    const lines = args.map(Logger.#serialize);
    const timestamp = new Date().toISOString();
    this.#output.append(`[${timestamp}] ${lines.join(' ')}\n`);
    this.#output.scrollTop = this.#output.scrollHeight;
  }

  clear() {
    this.#output.textContent = '';
  }

  static #serialize(x) {
    return typeof x === 'object' ? JSON.stringify(x, null, 2) : x;
  }
}

const createIceRow = (server, index) => {
  const row = document.createElement('li');
  row.className = 'ice-server';
  const url = document.createElement('span');
  url.textContent = server.url;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'link-btn';
  remove.dataset.index = `${index}`;
  remove.textContent = 'remove';
  row.append(url, remove);
  return row;
};

class ChatApplication extends Application {
  #notificationTimer = null;

  constructor(config = {}) {
    super(config);
    this.peerId = loadPeerId();
    this.username = readSetting(NICK_KEY, '');
    this.avatar = readAvatar();
    this.syncTimeout = null;
    this.since = loadSince();
    this.chat = readSetting(CHAT_KEY, GENERAL);
    this.limit = PAGE_SIZE;
    this.filter = '';
    this.searchPointer = false;
    this.panel = '';
    this.article = '';
    this.selection = null;
    this.threadTarget = '';
    this.timelineOffset = 0;
    this.picked = null;
    this.pickAnchor = '';
    this.editing = '';
    this.forwarding = [];
    this.linked = '';
    this.linkTime = null;
    this.view = null;
    this.readAt = readMap(READ_KEY);
    this.drafts = readDrafts();
    this.mentionDrafts = readMap(MENTION_DRAFTS_KEY);
    this.pending = new Map();
    this.noteInfo = new WeakMap();
    this.noteViews = new WeakMap();
    this.media = new ChatMedia();
    this.reading = null;
    this.collections = new ChatCollections(this);
    this.closeComposerMedia = () => false;
    this.dictation = null;
    this.requestPaint = '';
    this.quotes = new Map();
    this.fragments = new Map();
    this.menuFragment = '';
    this.backTo = '';
    this.unread = new Map();
    this.mine = new Map();
    this.lastMine = '';
    this.divider = { chat: this.chat, at: this.readAtOf(this.chat) };
    this.collapsed = readCollapsed();
    this.folders = new Folders(storageOf());
    this.hidden = new Hidden(storageOf());
    this.shownContacts = new Map();
    this.naming = null;
    this.navTarget = null;
    this.undo = null;
    this.undoTimer = null;
    this.cache = new Map();
    this.days = new Map();
    this.iceCache = null;
    this.previews = new Map();
    this.loading = new Map();
    this.waiting = new Map();
    this.layers = [];
    this.pops = 0;
    this.menuItem = null;
    this.pointerType = 'mouse';
    this.hasConnected = false;
    this.isRenderScheduled = false;
    this.started = new Promise((resolve) => this.on('ready', resolve));
    this.settings = null;
    this.recordingsView = null;
    this.localRecordings = new Set();
    this.localRevision = 0;
    this.viewScroll = 0;
    this.notified = '';
    this.callStage = null;
    this.callSession = null;
    this.callToken = '';
    this.callLeaving = null;
    this.callOpening = false;
    this.capture = null;
    this.callHold = false;
    this.liveCalls = new Map();
    this.callBook = null;
    this.callBound = false;
    this.callBinding = null;
    this.callLost = false;
    this.linkReady = null;
    this.synced = false;
    this.ring = new RingAlert({
      answer: (kind) => {
        this.answerRing(kind).catch((error) => this.report(error));
      },
      decline: () => {
        this.declineRing().catch((error) => this.report(error));
      },
    });
    this.replica = new Replica({ validate });
    this.notices = new MessageNotices({
      me: () => this.peerId,
      names: {
        nick: (peer) => this.nickMap().get(peer) ?? shortId(peer),
        chat: (chat) => this.chatName(chat),
      },
      isHidden: (chat, record) => this.isHiddenFor(chat, record),
      isMention: (record) => mentions(record).has(this.peerId),
      isFollowed: (chat, id) => this.collections.isFollowing(chat, id),
      canDirect: (chat) => !this.contactState(chat),
    });
    this.notices.watch(this.replica);
    this.uplink = null;
    this.directs = new Map();
    this.mesh = new Mesh(this);
    this.observer = new IntersectionObserver(
      (entries) => this.showPreviews(entries),
      { rootMargin: '200px' },
    );
    this.stored = onFileStored((checksum) => this.fileStored(checksum));
    this.replica.on('log', (event) => this.showChanges(event));
    this.replica.on('clear', () => this.resetView());
    this.mesh.on('peers', () => this.scheduleRender());
    this.mesh.on('links', () => this.showLinks());
    this.mesh.on('leader', () => this.logger.log('This tab runs the mesh'));
    this.mesh.on('error', (error) => this.logger.log('Mesh:', error.message));
    this.mesh.on('file', (file) => {
      this.logger.log('File received over WebRTC:', file.checksum);
    });
    seed(this.replica);
    const isSidebarHidden = readSetting(SIDEBAR_KEY, '') === 'hidden';
    this.app.classList.toggle('sidebar-hidden', isSidebarHidden);
    this.usernameInput.value = this.username;
    const view = document.getElementById('settings-view');
    this.preferences = new CallPreferences(
      view,
      () => this.callStage,
      (text) => this.showNotification(text, 'warning'),
    );
    this.settings = new SettingsView(view, this.settingsHooks());
    const library = document.getElementById('recordings-view');
    this.recordingsView = new RecordingsScreen(library, {
      capture: () => this.openCapture(''),
      close: () => this.closeRecordings(),
    });
    const overlay = {
      backdrop: this.backdrop,
      layers: {
        push: (name) => this.afterPop(() => this.pushLayer(name)),
        pop: (name) => this.popLayer(name),
      },
    };
    this.recordings = new Recordings(
      library,
      () => this.refreshRecordings(),
      overlay,
      (ids) => this.setLocalRecordings(new Set(ids)),
      {
        attach: (read) => this.attachRecording(read),
        publish: {
          destinations: () => this.videoDestinations(),
          send: (target, url, title, details) =>
            this.postVideo(target, url, title, details),
        },
      },
    );
    this.recordings.repair().then(() => this.refreshRecordings());
    this.renderIce();
    this.fillPalette();
    this.restoreDraft();
    this.mesh.start();
    this.render();
    this.updateInterface();
    const section = readSettingsLink();
    if (section === null) return;
    history.replaceState(history.state, '', location.pathname);
    this.openSettings(section);
  }

  getElements() {
    const byId = (id) => document.getElementById(id);
    this.app = document.querySelector('.app');
    this.sidebar = byId('sidebar');
    this.menuBtn = byId('menu-btn');
    this.versionBtn = byId('version-btn');
    this.profileVersionBtn = byId('profile-version');
    this.profileRow = new ProfileRow((avatar) => this.setAvatar(avatar));
    this.settingsBtn = byId('settings-btn');
    this.recordingsBtn = byId('recordings-btn');
    this.directCaptureBtn = byId('direct-capture-btn');
    this.capturePanel = document.querySelector('.capture-panel');
    this.usernameInput = byId('username-input');
    this.contactList = byId('contact-list');
    this.contactsEmpty = byId('contacts-empty');
    this.feedList = byId('feed-list');
    this.feedForm = byId('feed-form');
    this.feedNameInput = byId('feed-name-input');
    this.chatList = byId('chat-list');
    this.chatForm = byId('chat-form');
    this.chatNameInput = byId('chat-name-input');
    this.folderList = byId('folder-list');
    this.folderForm = byId('folder-form');
    this.folderNameInput = byId('folder-name-input');
    this.backBtn = byId('back-btn');
    this.mineBtn = byId('mine-btn');
    this.chatTitle = byId('chat-title');
    this.chatInfo = byId('chat-info');
    this.topicForm = byId('topic-form');
    this.topicInput = byId('topic-input');
    this.callBtn = byId('call-btn');
    this.searchBtn = byId('search-btn');
    this.pinsBtn = byId('pins-btn');
    this.membersBtn = byId('members-btn');
    this.chatMenuBtn = byId('chat-menu-btn');
    this.undoToast = byId('undo-toast');
    this.undoText = byId('undo-text');
    this.undoBtn = byId('undo-btn');
    this.searchBar = byId('search-bar');
    this.searchInput = byId('search-input');
    this.chatView = byId('chat-view');
    this.chatMessages = byId('chat-messages');
    this.messageList = byId('message-list');
    this.loadMoreBtn = byId('load-more-btn');
    this.jumpBtn = byId('jump-btn');
    this.jumpCount = byId('jump-count');
    this.backPill = byId('back-pill');
    this.composer = byId('composer');
    this.composerMedia = byId('composer-media');
    this.speechInput = byId('speech-input');
    this.dictationStatus = byId('dictation-status');
    this.requestBar = byId('contact-request');
    this.inviteBtn = byId('contact-invite');
    this.collectionsBtn = byId('collections-btn');
    this.voiceBtn = byId('voice-note');
    this.videoNoteBtn = byId('video-note');
    this.mentionBtn = byId('mention-btn');
    this.messageInput = byId('message-input');
    this.composerInfo = byId('composer-info');
    this.pendingList = byId('pending-files');
    this.replyBar = byId('reply-bar');
    this.replyTarget = byId('reply-target');
    this.replyPrefix = this.replyBar.querySelector('.reply-prefix');
    this.replyAuthor = this.replyBar.querySelector('.reply-author');
    this.replyText = this.replyBar.querySelector('.reply-text');
    this.replyWithQuote = this.replyBar.querySelector('.reply-with-quote');
    this.replyCancel = byId('reply-cancel');
    this.selectionBar = byId('selection-bar');
    this.selectionPosition = byId('selection-position');
    this.selectionPrev = byId('selection-prev');
    this.selectionNext = byId('selection-next');
    this.selectionClose = byId('selection-close');
    this.pickBar = byId('pick-bar');
    this.pickCount = byId('pick-count');
    this.pickCopy = byId('pick-copy');
    this.pickForward = byId('pick-forward');
    this.pickDelete = byId('pick-delete');
    this.pickClose = byId('pick-close');
    this.attachBtn = byId('attach-btn');
    this.fileInput = byId('file-input');
    this.emojiBtn = byId('emoji-btn');
    this.panelTitle = byId('panel-title');
    this.panelCloseBtn = byId('panel-close-btn');
    this.pinList = byId('pin-list');
    this.memberList = byId('member-list');
    this.icePublicStun = byId('ice-public-stun');
    this.iceForceRelay = byId('ice-force-relay');
    this.iceForm = byId('ice-form');
    this.iceUrl = byId('ice-url');
    this.iceUsername = byId('ice-username');
    this.iceCredential = byId('ice-credential');
    this.iceServers = byId('ice-servers');
    this.palette = byId('palette');
    this.notification = byId('notification');
    this.backdrop = byId('backdrop');
    this.menuElement = byId('menu');
    this.menu = new Menu(this.menuElement, {
      backdrop: this.backdrop,
      layers: {
        push: (name) => this.afterPop(() => this.pushLayer(name)),
        pop: (name) => this.popLayer(name),
      },
    });
    this.navMenu = new Menu(byId('nav-menu'), {
      backdrop: this.backdrop,
      layers: {
        push: (name) => this.afterPop(() => this.pushLayer(name)),
        pop: (name) => this.popLayer(name),
      },
    });
    this.navPress = new Press({
      hold: (item, x, y) => this.openNavMenu(item, { point: { x, y } }),
      swipe: () => undefined,
    });
    this.press = new Press({
      hold: (item, x, y) => this.openMenu(item, { x, y }, true),
      swipe: (item) => {
        const { id } = item.dataset;
        this.startReply(id, fragmentOf(id));
      },
    });
    this.lightbox = new Lightbox(byId('lightbox'), {
      load: (file) => this.previewOf(file),
      close: () => this.closeLayer('lightbox'),
      download: (file) => this.downloadFile(file.id),
    });
    this.switcher = new Switcher(byId('switcher'), (entry) => {
      if (this.forwarding.length > 0) this.forwardTo(entry);
      else this.selectEntry(entry);
    });
    this.contactTemplate = byId('contact-item-template');
    this.chatTemplate = byId('chat-item-template');
    this.folderTemplate = byId('folder-item-template');
    this.messageTemplate = byId('message-template');
    this.menuIcons = byId('message-menu-icons').content;
    const editor = byId('message-editor-template');
    this.editForm = cloneTemplate(editor, '.message-editor');
    this.editInput = this.editForm.querySelector('textarea');
    this.editInput.maxLength = MAX_LENGTH;
    this.postTemplate = byId('post-template');
    this.articleTemplate = byId('article-template');
    this.pinTemplate = byId('pin-item-template');
    this.memberTemplate = byId('member-item-template');
    this.reactionTemplate = byId('reaction-button-template');
    this.imageTemplate = byId('image-template');
    this.fileTemplate = byId('file-template');
    this.pendingFileTemplate = byId('pending-file-template');
  }

  setupEvents() {
    const onSubmit = (form, action) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        action();
      });
    };
    const onSendKey = (input, isSendKey, action) => {
      input.addEventListener('keydown', (event) => {
        const isEnter = event.key === 'Enter' && !event.isComposing;
        if (!isEnter || !isSendKey(event)) return;
        const isCommand = event.ctrlKey || event.metaKey;
        const before = input.value.slice(0, input.selectionStart);
        if (!isCommand && hasOpenFence(before)) return;
        event.preventDefault();
        action();
      });
    };

    this.menuBtn.onclick = () => this.toggleSidebar();
    this.profileVersionBtn.onclick = () => this.handleVersionClick();
    this.settingsBtn.onclick = () => this.openSettings('');
    this.callBtn.onclick = () => beginCall(this);
    this.searchBtn.onclick = () => this.toggleSearch();
    this.pinsBtn.onclick = () => this.togglePanel('pins');
    this.membersBtn.onclick = () => this.togglePanel('members');
    this.chatMenuBtn.onclick = () => this.toggleNavMenu(this.chatMenuBtn);
    this.undoBtn.onclick = () => this.runUndo();
    this.recordingsBtn.onclick = () => this.openLibrary();
    this.directCaptureBtn.onclick = () => this.openCapture(this.chat);
    this.icePublicStun.addEventListener('change', () => this.saveIceFlags());
    this.iceForceRelay.addEventListener('change', () => this.saveIceFlags());
    onSubmit(this.iceForm, () => this.addIceServer());
    this.iceServers.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      this.removeIceServer(Number(button.dataset.index));
    });
    this.panelCloseBtn.onclick = () => this.closePanel();
    this.backBtn.onclick = () => this.closeArticle();
    this.mineBtn.onclick = () => this.jumpToReply(this.chat);
    this.chatTitle.onclick = () => this.closeArticle();
    this.replyTarget.onclick = () => this.revealMessage(this.targetId());
    this.replyCancel.onclick = () => this.cancelReply();
    this.selectionPrev.onclick = () => this.stepThread(-1);
    this.selectionNext.onclick = () => this.stepThread(1);
    this.selectionClose.onclick = () => this.closeThread();
    this.pickCopy.onclick = () => this.copyPicked();
    this.pickForward.onclick = () => this.forwardPicked();
    this.pickDelete.onclick = () => this.deletePicked();
    this.pickClose.onclick = () => this.closePicking();
    this.editForm.querySelector('[type="button"]').onclick = () =>
      this.cancelEdit();
    this.editInput.addEventListener('input', () => resizeInput(this.editInput));
    onSubmit(this.editForm, () => this.saveEdit());
    onSendKey(
      this.editInput,
      (event) => !event.shiftKey,
      () => this.saveEdit(),
    );
    for (const input of [this.messageInput, this.editInput]) {
      input.addEventListener('keydown', (event) => formatKey(event, input));
    }
    this.loadMoreBtn.onclick = () => this.loadOlder();
    this.jumpBtn.onclick = () => this.jumpToLatest();
    this.backPill.onclick = () => this.goBack();
    this.emojiBtn.onclick = () => this.openPalette(this.emojiBtn);
    this.attachBtn.onclick = () => this.fileInput.click();
    this.inviteBtn.onclick = () => this.openInvite();
    this.collectionsBtn.onclick = () => this.openCollections();
    this.voiceBtn.onclick = () => this.openNote('voice');
    this.videoNoteBtn.onclick = () => this.openNote('circle');
    this.mentionBtn.onclick = () => this.pickMention();
    const canRecord = typeof MediaRecorder === 'function';
    const combined = canRecord && canRecognizeTrack();
    if (combined) {
      const label = 'Record and transcribe voice message';
      this.voiceBtn.title = label;
      this.voiceBtn.setAttribute('aria-label', label);
    }
    this.speechInput.hidden = combined || !canRecognize();
    this.speechInput.append(createIcon('transcript'));
    this.speechInput.onclick = () => this.dictate();
    this.speechOutput = document.getElementById('speech-output');
    this.speechOutput.hidden = !canSpeak();
    this.speechOutput.append(createIcon('speaker'));
    this.speechOutput.onclick = () => {
      const { value, selectionStart, selectionEnd } = this.messageInput;
      const selected = value.slice(selectionStart, selectionEnd);
      this.readAloud(plainOf(selected || value));
    };
    const readTool = this.messageTemplate.content.querySelector('.read-aloud');
    readTool.append(createIcon('speaker'));
    this.voiceBtn.hidden = this.videoNoteBtn.hidden = !canRecord;
    this.backdrop.onclick = () => this.closeTop();

    this.fileInput.addEventListener('change', () => {
      this.addFiles(this.fileInput.files);
      this.fileInput.value = '';
    });
    this.pendingList.addEventListener('click', (event) => {
      const button = event.target.closest('.remove-file');
      if (button) this.removeFile(Number(button.dataset.index));
    });
    this.chatView.addEventListener('dragover', (event) => {
      event.preventDefault();
    });
    this.chatView.addEventListener('drop', (event) => {
      event.preventDefault();
      this.addFiles(event.dataTransfer.files);
    });
    this.messageInput.addEventListener('paste', (event) => {
      const { files } = event.clipboardData;
      if (files.length > 0) this.addFiles(files);
    });
    this.messageInput.addEventListener('input', () => this.saveDraft());
    this.searchInput.addEventListener('input', () => {
      this.filter = this.searchInput.value.trim().toLowerCase();
      this.renderMessages();
    });
    this.searchBar.addEventListener('focusout', (event) => {
      this.handleSearchFocus(event);
    });
    this.messageInput.addEventListener('focus', () => this.closeSearch());
    window.addEventListener('blur', () => {
      if (this.filter === '') this.closeSearch();
    });
    onSubmit(this.feedForm, () => this.addChannel('feed', this.feedNameInput));
    onSubmit(this.chatForm, () => this.addChannel('chat', this.chatNameInput));
    onSubmit(this.folderForm, () => this.addFolders());
    onSubmit(this.topicForm, () => this.saveDescription());
    onSubmit(this.composer, () => this.submit());
    onSendKey(
      this.messageInput,
      (event) => this.isSendKey(event),
      () => {
        this.submit();
      },
    );
    this.chatInfo.onclick = () => this.editDescription();
    this.topicInput.addEventListener('blur', () => this.closeDescription());

    this.sidebar.addEventListener('click', (event) => {
      this.handleNavClick(event);
    });
    this.sidebar.addEventListener('contextmenu', (event) => {
      this.handleNavContext(event);
    });
    this.sidebar.addEventListener('pointerdown', (event) => {
      this.startNavPress(event);
    });
    this.memberList.addEventListener('click', (event) => {
      const item = event.target.closest('.member[data-peer]');
      if (item) this.selectDirect(item.dataset.peer);
    });
    this.chatMessages.addEventListener('click', (event) => {
      this.handleMessageClick(event);
    });
    this.messageList.addEventListener('pointerdown', (event) => {
      this.startPress(event);
    });
    this.messageList.addEventListener('mousedown', (event) => {
      if (event.detail > 1 && replyTargetOf(event)) event.preventDefault();
    });
    this.messageList.addEventListener('dblclick', (event) => {
      if (this.picked) return;
      const item = replyTargetOf(event);
      if (!item) return;
      const { id } = item.dataset;
      this.startReply(id, fragmentOf(id));
    });
    this.messageList.addEventListener('contextmenu', (event) => {
      this.handleContextMenu(event);
    });
    this.chatMessages.addEventListener('scroll', () => this.handleScroll());
    this.pinList.addEventListener('click', (event) => this.handlePin(event));
    this.palette.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button) this.insertEmoji(button.textContent);
    });
    this.usernameInput.addEventListener('blur', () => this.syncUsername());
    this.usernameInput.addEventListener('change', () => this.syncUsername());
    this.usernameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.syncUsername();
    });
    document.addEventListener('keydown', (event) => this.handleKey(event));
    document.addEventListener(
      'pointerdown',
      (event) => this.handlePointerDown(event),
      true,
    );
    document.addEventListener('pointermove', (event) => {
      this.press.move(event);
      this.navPress.move(event);
    });
    document.addEventListener('pointerup', () => {
      this.press.end();
      this.navPress.end();
    });
    document.addEventListener('pointercancel', () => {
      this.press.abort();
      this.navPress.abort();
    });
    document.addEventListener(
      'click',
      (event) => {
        this.press.suppress(event);
        this.navPress.suppress(event);
      },
      { capture: true },
    );
    document.addEventListener('click', (event) => {
      const isPalette = event.target.closest('#palette, #emoji-btn');
      if (!isPalette) this.closePalette();
    });

    this.on('ready', () => {
      const link = readCallLink();
      if (link) this.presentCallLink(link);
      const peer = contactLink();
      if (peer && peer !== this.peerId) {
        history.replaceState(history.state, '', location.pathname);
        this.offerContact(peer);
      }
      const message = readMessageLink();
      if (message) {
        history.replaceState(history.state, '', location.pathname);
        this.openLink(message);
      }
      this.startSync();
      this.bindCalls().catch((error) => this.report(error));
    });
    this.on('status', ({ connected }) => {
      this.showStatus(connected);
      if (!connected) {
        this.noteCallDown();
        return;
      }
      this.restoreCall();
    });
    this.on('network', () => this.updateInterface());
    this.on('version', (versions) => this.showVersion(versions));
    this.on('install', () => this.showInstallButton(true));
    this.on('installed', () => this.showInstallButton(false));

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.syncUsername();
      else this.scheduleRender();
      this.ring.onVisibility();
    });
    window.addEventListener('resize', () => this.closeMenu());
    window.addEventListener('popstate', () => this.handlePopState());
    window.addEventListener('storage', (event) => this.handleStorage(event));
    navigator.serviceWorker?.addEventListener('message', (event) =>
      this.handleWorkerMessage(event.data),
    );
    window.addEventListener('beforeunload', () => this.syncUsername());
    window.addEventListener('pagehide', () => {
      this.closeSpeechTools();
      const session = this.callSession;
      this.callStage?.pagehide();
      if (session) session.leave().catch((error) => this.report(error));
      if (this.panel === 'capture') this.hidePanel(false);
      this.mesh.stop();
    });
  }

  async startSync() {
    const gate = globalThis.__xxiiSyncGate;
    if (gate && typeof gate.then === 'function') await gate;
    const options = { unit: 'chat', name: 'worker', clear: 'follow' };
    this.uplink = new Uplink(this.replica, this.metacom, options);
    this.uplink.on('error', (error) => {
      this.logger.log('Sync with worker failed:', error.message);
    });
    this.uplink.start();
    this.api.chat.on('username', (username) => this.showUsername(username));
    this.api.chat.on('direct', ({ pair }) => this.restoreDirect(pair));
    this.bindCalls().catch((error) => this.report(error));
    try {
      await this.uplink.sync();
      this.synced = true;
      this.migrateFolders();
      this.saveAuthor();
      const pairs = await this.api.chat.directs();
      for (const pair of pairs) this.restoreDirect(pair);
      await this.mesh.attach();
    } catch (error) {
      this.report(error);
    }
  }

  peerOf(pair) {
    if (!isPair(pair)) return '';
    const ids = pair.split('_');
    if (ids[0] === this.peerId) return ids[1];
    if (ids[1] === this.peerId) return ids[0];
    return '';
  }

  restoreDirect(pair) {
    const peer = this.peerOf(pair);
    if (peer) this.openDirect(peer).catch((error) => this.report(error));
  }

  openDirect(peer) {
    const pair = pairOf(this.peerId, peer);
    const existing = this.directs.get(pair);
    if (existing) return existing.ready;
    const replica = new Replica({ validate });
    const direct = { pair, peer, replica, uplink: null, ready: null };
    replica.on('log', (event) => this.showChanges(event));
    replica.on('clear', () => this.scheduleRender());
    this.notices.watch(replica);
    this.directs.set(pair, direct);
    direct.ready = this.connectDirect(direct);
    this.scheduleRender();
    return direct.ready;
  }

  async connectDirect(direct) {
    await this.started;
    const { pair, replica } = direct;
    await this.api.chat.openDirect({ pair });
    const unit = directUnit(pair);
    await this.metacom.load(unit);
    const options = { unit, name: 'worker', clear: 'follow' };
    direct.uplink = new Uplink(replica, this.metacom, options);
    direct.uplink.on('error', (error) => {
      this.logger.log('Direct chat sync failed:', error.message);
    });
    direct.uplink.start();
    return direct;
  }

  replicaOf(chat) {
    if (!isPair(chat)) return this.replica;
    const peer = this.peerOf(chat);
    if (!peer) return this.replica;
    if (!this.directs.has(chat)) {
      this.openDirect(peer).catch((error) => this.report(error));
    }
    return this.directs.get(chat).replica;
  }

  uplinkOf(chat) {
    if (!isPair(chat)) return this.uplink;
    return this.directs.get(chat)?.uplink ?? null;
  }

  saveAuthor() {
    if (!this.replica || !this.username) return;
    saveAuthor(this.replica, this.peerId, this.username, this.avatar);
  }

  setAvatar(avatar) {
    if (!writeSetting(AVATAR_KEY, avatar)) {
      throw new Error('Could not save your profile photo in this browser.');
    }
    this.avatar = avatar;
    this.saveAuthor();
    this.updateInterface();
    this.scheduleRender();
  }

  showChanges({ deltas, origin }) {
    const source = origin || 'this tab';
    if (deltas.length > 1) {
      this.logger.log(`Synced ${deltas.length} changes from ${source}`);
    } else {
      const { entity, target, data } = deltas[0];
      const kind = data.reactions ? 'reaction' : entity;
      this.logger.log(`New ${kind} from ${source}:`, target);
    }
    this.scheduleRender();
  }

  readAtOf(chat) {
    return this.readAt.get(chat) ?? this.since;
  }

  countUnread() {
    const reader = this.peerId;
    const readAt = (chat) => this.readAtOf(chat);
    const unread = unreadOf(this.replica, reader, readAt);
    for (const direct of this.directs.values()) {
      const counts = unreadOf(direct.replica, reader, readAt);
      const count = counts.get(direct.pair) ?? 0;
      if (count > 0) unread.set(direct.pair, count);
    }
    for (const chat of Array.from(unread.keys())) {
      if (this.isHiddenChat(chat)) unread.delete(chat);
    }
    return unread;
  }

  migrateFolders() {
    if (this.folders.migrate(this.replica, this.peerId)) this.scheduleRender();
  }

  isHiddenChat(chat) {
    if (isPair(chat)) {
      const peer = this.peerOf(chat);
      return isBlocked(peer) || this.hidden.has('contacts', peer);
    }
    return this.hidden.has('chats', chat) || this.hidden.has('feeds', chat);
  }

  isHiddenFor(chat, record) {
    const peer = this.peerOf(chat);
    const at = this.hidden.hiddenAt('contacts', peer);
    const isHiddenContact = isPair(chat) && this.hidden.has('contacts', peer);
    const isTheirs = record.author !== this.peerId && !isDeleted(record);
    if (isHiddenContact && isTheirs && record.timestamp > at) {
      this.hidden.restore('contacts', peer);
      this.scheduleRender();
    }
    return this.isHiddenChat(chat);
  }

  revealChat(chat) {
    const peer = this.peerOf(chat);
    const isShown = isPair(chat)
      ? this.hidden.restore('contacts', peer)
      : this.hidden.restore('chats', chat) ||
        this.hidden.restore('feeds', chat);
    if (isShown) this.hideUndo();
    return isShown;
  }

  reviveContacts() {
    for (const peer of this.hidden.ids('contacts')) {
      const pair = pairOf(this.peerId, peer);
      const replica = this.directs.get(pair)?.replica;
      if (!replica) continue;
      const at = this.hidden.hiddenAt('contacts', peer);
      const isBack = isReturning(replica, pair, this.peerId, at);
      if (isBack) this.hidden.restore('contacts', peer);
    }
  }

  countMine() {
    const records = new Map();
    const replicas = [this.replica];
    for (const direct of this.directs.values()) replicas.push(direct.replica);
    for (const replica of replicas) {
      for (const entity of ['message', 'post']) {
        for (const id of replica.keys(entity)) {
          records.set(id, replica.get(id));
        }
      }
    }
    const readAt = (chat) => this.readAtOf(chat);
    return repliesToMe(records, this.peerId, readAt);
  }

  unreadOf(chat) {
    return this.unread.get(chat) ?? 0;
  }

  repliesCount(chat) {
    return this.mine.get(chat)?.length ?? 0;
  }

  jumpToReply(chat) {
    const list = this.mine.get(chat) ?? [];
    if (list.length === 0) return;
    const index = list.indexOf(this.lastMine);
    const reply = list[(index + 1) % list.length];
    this.lastMine = reply;
    if (chat !== this.chat) {
      const peer = this.peerOf(chat);
      if (peer) this.selectDirect(peer);
      else this.selectChat(chat);
    }
    this.jumpToQuoted(reply);
  }

  markRead(isAtBottom) {
    const isSeen = isAtBottom && !document.hidden;
    if (!isSeen || this.unreadOf(this.chat) === 0) return;
    this.readAt.set(this.chat, Date.now());
    writeMap(READ_KEY, this.readAt);
    this.unread.set(this.chat, 0);
  }

  handleStorage({ key }) {
    if (this.settings.isOpen) this.settings.sync(key);
    if (key === null || key === AVATAR_KEY) {
      this.avatar = readAvatar();
      this.updateInterface();
      this.scheduleRender();
    }
    if (key === ICE_KEY) {
      this.iceCache = null;
      this.renderIce();
    }
    if (key === null || key === FOLDERS_KEY) {
      this.folders.reload();
      this.scheduleRender();
    }
    if (key === null || key === HIDDEN_KEY) {
      this.hidden.reload();
      this.scheduleRender();
    }
    if (key === 'xxii:blocked-contacts') this.scheduleRender();
    if (key !== READ_KEY) return;
    this.readAt = readMap(READ_KEY);
    this.scheduleRender();
  }

  resetView() {
    this.logger.log('Local copy cleared');
    seed(this.replica);
    this.chat = GENERAL;
    this.dropArticle();
    this.quotes.clear();
    this.fragments.clear();
    this.forget(new Map());
    this.cache.clear();
    for (const url of this.previews.values()) URL.revokeObjectURL(url);
    this.previews.clear();
    this.waiting.clear();
    writeSetting(CHAT_KEY, GENERAL);
    this.saveAuthor();
    this.restoreDraft();
    this.scheduleRender();
  }

  scheduleRender() {
    if (this.isRenderScheduled) return;
    this.isRenderScheduled = true;
    requestAnimationFrame(() => {
      this.isRenderScheduled = false;
      this.render();
    });
  }

  render() {
    const isAtBottom = this.isAtBottom();
    this.reviveContacts();
    this.unread = this.countUnread();
    this.mine = this.countMine();
    this.markRead(isAtBottom);
    this.renderContacts();
    this.renderChannels();
    this.renderMessages(isAtBottom);
    this.renderPanel();
    this.renderComposer();
    this.updateTitle();
    this.callStage?.paintCounts();
  }

  updateTitle() {
    let total = 0;
    for (const count of this.unread.values()) total += count;
    const title = total > 0 ? `(${total}) ${TITLE}` : TITLE;
    if (title === document.title) return;
    document.title = title;
    if (!navigator.setAppBadge) return;
    if (total > 0) navigator.setAppBadge(total).catch(() => {});
    else navigator.clearAppBadge().catch(() => {});
  }

  listContacts() {
    const contacts = new Map();
    const contactOf = (peer) => {
      const contact = contacts.get(peer) ?? createContact(peer);
      contacts.set(peer, contact);
      return contact;
    };
    for (const author of listAuthors(this.replica)) {
      const contact = contactOf(author.id);
      contact.nick = author.nick;
      contact.avatar = author.avatar;
    }
    for (const entry of this.mesh.peers.values()) {
      const contact = contactOf(entry.peer);
      contact.nick = entry.nick;
      contact.status = entry.status;
      contact.time = entry.seen;
    }
    for (const direct of this.directs.values()) {
      const contact = contactOf(direct.peer);
      const last = activityOf(direct.replica).get(direct.pair) ?? 0;
      if (last > 0) contact.time = last;
    }
    for (const link of this.mesh.links.values()) {
      if (link.connected) contactOf(link.remote).status = 'linked';
    }
    contacts.delete(this.peerId);
    for (const contact of contacts.values()) {
      if (!contact.nick) contact.nick = shortId(contact.peer);
    }
    return Array.from(contacts.values()).toSorted(byStatus);
  }

  nickMap() {
    const nicks = new Map();
    for (const author of listAuthors(this.replica)) {
      nicks.set(author.id, author.nick);
    }
    for (const entry of this.mesh.peers.values()) {
      nicks.set(entry.peer, entry.nick);
    }
    nicks.set(this.peerId, 'you');
    return nicks;
  }

  renderContacts() {
    const contacts = this.listContacts();
    const online = contacts.filter((contact) => contact.status !== 'offline');
    const reachable = online.filter((contact) => contact.status !== 'unknown');
    this.profileRow.countPeers(reachable.length);
    const isShown = (contact) => !this.hidden.has('contacts', contact.peer);
    const shown = contacts.filter(isShown);
    this.shownContacts = new Map(
      shown.map((contact) => [contact.peer, contact]),
    );
    const items = shown.map((contact) => this.createContactItem(contact));
    this.contactList.replaceChildren(...items);
    this.contactsEmpty.classList.toggle('hidden', items.length > 0);
  }

  createContactItem(contact, folder = null) {
    const item = cloneTemplate(this.contactTemplate, '.contact-item');
    const pair = pairOf(this.peerId, contact.peer);
    item.dataset.peer = contact.peer;
    item.classList.toggle('active', pair === this.chat);
    item.querySelector('.dot').dataset.status = contact.status;
    item.querySelector('.dot').title = STATES[contact.status];
    showPhoto(item.querySelector('.icon'), contact.avatar);
    item.querySelector('.name').textContent = contact.nick;
    const state = this.contactState(pair);
    item.querySelector('.time').textContent =
      state === 'incoming' ? 'request' : dayOf(contact.time);
    setBadge(item.querySelector('.badge'), this.unreadOf(pair));
    this.setMine(item.querySelector('.mine'), pair);
    this.setCallMark(item, pair);
    markRemovable(item, folder, contact.peer);
    return item;
  }

  renderChannels() {
    const activity = activityOf(this.replica);
    const tree = this.folders.tree();
    const channels = new Map();
    const lists = { feed: [], chat: [] };
    for (const entity of CHANNELS) {
      for (const channel of listChannels(this.replica, entity)) {
        if (this.isHiddenChat(channel.id)) continue;
        channels.set(channel.id, channel);
        lists[entity].push(this.createChannelItem(channel, activity, null));
      }
    }
    this.feedList.replaceChildren(...lists.feed);
    this.chatList.replaceChildren(...lists.chat);
    const contacts = this.shownContacts;
    const nav = { activity, tree, channels, contacts };
    const roots = tree.children.get('') ?? [];
    const folders = roots.map((folder) => this.createFolderItem(folder, nav));
    this.folderList.replaceChildren(...folders);
    this.focusNaming();
  }

  createChannelItem(channel, activity, folder) {
    const item = cloneTemplate(this.chatTemplate, '.chat-item');
    const time = activity.get(channel.id) ?? channel.created;
    item.dataset.id = channel.id;
    item.classList.toggle('active', channel.id === this.chat);
    item.querySelector('.icon').textContent = channel.icon ?? ICONS.chat;
    item.querySelector('.name').textContent = labelOf(channel);
    item.querySelector('.time').textContent = dayOf(time);
    setBadge(item.querySelector('.badge'), this.unreadOf(channel.id));
    this.setMine(item.querySelector('.mine'), channel.id);
    const chatId = channel.entity === 'chat' ? channel.id : '';
    this.setCallMark(item, chatId);
    markRemovable(item, folder, channel.id);
    return item;
  }

  createFolderItem(folder, nav) {
    const element = cloneTemplate(this.folderTemplate, '.folder');
    const row = element.querySelector('.folder-row');
    row.dataset.folder = folder.id;
    element.classList.toggle('open', !this.collapsed.has(folder.id));
    row.querySelector('.icon').textContent = folder.icon || ICONS.folder;
    row.querySelector('.name').textContent = folder.name;
    for (const button of row.querySelectorAll('[data-action]')) {
      button.dataset.folder = folder.id;
    }
    if (this.naming?.id === folder.id) {
      this.showNaming(row.querySelector('.name'));
    }
    setBadge(row.querySelector('.badge'), this.unreadIn(folder.id, nav));
    const subfolders = nav.tree.children.get(folder.id) ?? [];
    const placed = nav.tree.items.get(folder.id) ?? new Set();
    const children = [];
    if (this.naming?.id === '' && this.naming.parent === folder.id) {
      children.push(this.createNamingItem());
    }
    for (const child of subfolders) {
      children.push(this.createFolderItem(child, nav));
    }
    for (const channel of nav.channels.values()) {
      if (!placed.has(channel.id)) continue;
      children.push(this.createChannelItem(channel, nav.activity, folder));
    }
    for (const contact of nav.contacts.values()) {
      if (!placed.has(contact.peer)) continue;
      children.push(this.createContactItem(contact, folder));
    }
    element.querySelector('.folder-items').replaceChildren(...children);
    return element;
  }

  unreadIn(folder, nav) {
    let count = 0;
    for (const item of nav.tree.items.get(folder) ?? []) {
      const isContact = nav.contacts.has(item);
      const chat = isContact ? pairOf(this.peerId, item) : item;
      count += this.unreadOf(chat);
    }
    for (const child of nav.tree.children.get(folder) ?? []) {
      count += this.unreadIn(child.id, nav);
    }
    return count;
  }

  currentView() {
    const { chat } = this;
    const replica = this.replicaOf(chat);
    const attachments = attachmentsOf(replica, chat);
    if (this.contactState(chat)) {
      return {
        replica,
        attachments: new Map(),
        reactions: new Map(),
        votes: new Map(),
        nicks: new Map(),
        ...threadsOf(replica, ''),
      };
    }
    const reactions = reactionsOf(replica, chat);
    const nicks = this.nickMap();
    const threads = threadsOf(replica, chat);
    const votes = votesOf(replica, chat, this.peerId);
    return { replica, attachments, reactions, votes, nicks, ...threads };
  }

  isAtBottom() {
    const box = this.chatMessages;
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
    return distance < BOTTOM_PX;
  }

  detailsOf(message, view) {
    const { id, replyTo, quote: fragment } = message;
    const isArticle = id === this.article;
    const threadRoot = threadRootOf(view, id, this.article);
    const hasCounter = threadRoot === id || (isPost(message) && !isArticle);
    const replyCount = hasCounter ? threadOf(view.replies, id).length : 0;
    const quote = fragment && replyTo ? quoteOf(replyTo, view, fragment) : null;
    const isGone = isDeleted(message);
    const attached = view.attachments.get(id) ?? [];
    const files = isGone ? [] : attached;
    const byReaction = isGone ? null : view.reactions.get(id);
    const reactions = this.summarize(byReaction, view.nicks);
    const votes = isGone ? null : view.votes.get(id);
    const isContinued = false;
    const isThreadContinued = false;
    return {
      isArticle,
      threadRoot,
      replyCount,
      quote,
      files,
      reactions,
      votes: votes ?? [],
      isContinued,
      isThreadContinued,
    };
  }

  shownOf(view) {
    const root = view.records.get(this.article);
    if (root) return [root].concat(threadOf(view.replies, root.id));
    if (!this.filter) return view.items;
    return view.items.filter((message) => this.isMatch(message, view));
  }

  renderMessages(isAtBottom = this.isAtBottom()) {
    const view = this.currentView();
    view.shown = this.shownOf(view);
    this.view = view;
    const isArticleShown = view.records.has(this.article);
    const limit = isArticleShown ? Infinity : this.limit;
    const visible = view.shown.slice(-limit);
    const active = document.activeElement;
    const focused = isItem(active) ? active.dataset.id : '';
    const voteFocus = active.matches('.vote-choice')
      ? { id: active.closest(ITEMS)?.dataset.id, choice: active.dataset.choice }
      : null;
    const editorFocused = this.editForm.contains(active);
    const cache = new Map();
    const links = linksOf(view.items, this.localRecordings);
    const parts = [];
    let nodes = null;
    let previous = null;
    let previousRoot = '';
    let day = '';
    let isMarked = false;
    for (let i = 0; i < visible.length; i++) {
      const message = visible[i];
      const key = dayKey(message.timestamp);
      if (key !== day) {
        day = key;
        const section = this.daySection(key, message.timestamp, parts);
        nodes = [section.firstChild];
        parts.push({ key, section, nodes });
        previous = null;
      }
      if (!isMarked && this.isNew(message)) {
        nodes.push(createLabel('new-divider', 'new messages'));
        isMarked = true;
        previous = null;
      }
      if (message.kind === 'call') {
        nodes.push(this.createCallCard(message, links.get(message.id)));
        previous = null;
        continue;
      }
      if (message.kind === 'recording') {
        nodes.push(this.createRecordingCard(message));
        previous = null;
        continue;
      }
      const details = this.detailsOf(message, view);
      const { threadRoot } = details;
      const isSameThread = previousRoot === threadRoot;
      const isThreadContinued = previous && threadRoot && isSameThread;
      details.isContinued = isGrouped(previous, message, isSameThread);
      details.isThreadContinued = Boolean(isThreadContinued);
      nodes.push(this.messageElement(message, details, cache));
      previous = message;
      previousRoot = threadRoot;
      if (!details.isArticle) continue;
      const count = plural(visible.length - 1, 'reply', 'replies');
      nodes.push(createLabel('replies-divider', count));
      previous = null;
    }
    this.forget(cache);
    this.cache = cache;
    for (const part of parts) syncChildren(part.section, part.nodes);
    this.days = new Map(parts.map(({ key, section }) => [key, section]));
    const sections = parts.map(({ section }) => section);
    if (sections.length === 0) sections.push(this.createEmpty());
    syncChildren(this.messageList, sections);
    if (this.editing) this.placeEditor();
    if (editorFocused && this.editing) active.focus({ preventScroll: true });
    const hasOlder = view.shown.length > limit;
    this.loadMoreBtn.classList.toggle('hidden', !hasOlder);
    this.renderHeader(view);
    const box = this.chatMessages;
    if (isAtBottom) box.scrollTop = box.scrollHeight;
    this.renderSelection();
    this.renderPicked();
    this.updateJump();
    if (focused) this.selectById(focused, false);
    if (voteFocus && !active.isConnected) {
      const row = voteFocus.id ? this.itemOf(voteFocus.id) : null;
      const boxes = row?.querySelectorAll('.vote-choice') ?? [];
      const box = Array.from(boxes).find(
        (input) => input.dataset.choice === voteFocus.choice,
      );
      box?.focus({ preventScroll: true });
    }
    this.revealLinked();
  }

  isNew(message) {
    const { chat, at } = this.divider;
    const author = message.kind === 'call' ? message.host : message.author;
    const isOthers = author !== this.peerId;
    const isTimeline = chat === this.chat && !this.article;
    return isTimeline && isOthers && message.timestamp > at;
  }

  daySection(key, timestamp, parts) {
    const kept = this.days.get(key);
    const isTaken = parts.some((part) => part.section === kept);
    if (!kept || isTaken) return createDay(timestamp);
    const label = kept.firstChild.firstChild;
    const text = dayLabel(timestamp);
    if (label.textContent !== text) label.textContent = text;
    return kept;
  }

  messageElement(message, details, cache) {
    const key = JSON.stringify([message, details]);
    const cached = this.cache.get(message.id);
    const element =
      cached?.key === key
        ? this.observePending(cached.element)
        : this.createTimeline(message, details);
    cache.set(message.id, { key, element });
    return element;
  }

  createTimeline(message, details) {
    if (!isPost(message)) return this.createMessage(message, details);
    if (details.isArticle) return this.createArticle(message, details);
    return this.createPostCard(message, details);
  }

  forget(cache) {
    for (const [id, { element }] of this.cache) {
      if (cache.get(id)?.element === element) continue;
      this.media.forget(element);
      stopTranscription(element);
      for (const image of element.querySelectorAll('.image')) {
        this.observer.unobserve(image);
      }
    }
  }

  createEmpty() {
    const isFeedOpen = this.channelEntity() === 'feed';
    const text = isFeedOpen
      ? 'No posts yet: the first line of a post is its title'
      : 'No messages yet, say hello 👋';
    return createLabel('empty-chat', text);
  }

  isMatch(message, view) {
    const nick = message.nick ?? '';
    const title = message.title ?? '';
    const content = message.content ?? '';
    const names = message.names ?? '';
    const files = view.attachments.get(message.id) ?? [];
    const fileNames = files.map((file) => file.name).join(' ');
    const parts = [nick, title, content, names, fileNames, message.videoTitle];
    const text = parts.join(' ');
    return text.toLowerCase().includes(this.filter);
  }

  channelEntity(chat = this.chat) {
    return isFeed(this.replica, chat) ? 'feed' : 'chat';
  }

  chatName(chat = this.chat) {
    if (!isPair(chat)) {
      const entity = this.channelEntity(chat);
      const name = this.replica.get(chat)?.name ?? chat;
      return labelOf({ entity, name });
    }
    const peer = this.peerOf(chat);
    const nick = peer === this.peerId ? '' : this.nickMap().get(peer);
    return `@${nick || shortId(peer)}`;
  }

  chatDescription(items) {
    if (!isPair(this.chat)) {
      const description = this.replica.get(this.chat)?.description;
      if (description) return description;
      const isFeedOpen = this.channelEntity() === 'feed';
      const noun = isFeedOpen ? ['post', 'posts'] : ['message', 'messages'];
      const authors = new Set(items.map((message) => message.author));
      const count = plural(items.length, noun[0], noun[1]);
      return `${count}, ${plural(authors.size, 'author', 'authors')}`;
    }
    const peer = this.peerOf(this.chat);
    const link = this.mesh.links.get(peer);
    if (link?.connected) return 'direct messages over webrtc: linked';
    const via = this.mesh.isLeader ? 'waiting for peer' : 'via leader tab';
    return `direct messages over webrtc: ${via}`;
  }

  setMine(button, chat) {
    const count = this.repliesCount(chat);
    button.dataset.chat = chat;
    button.textContent = `↩ ${count}`;
    button.classList.toggle('hidden', count === 0);
  }

  renderHeader(view) {
    this.setMine(this.mineBtn, this.chat);
    const root = view.records.get(this.article);
    this.chatTitle.textContent = this.chatName();
    this.chatTitle.classList.toggle('crumb', Boolean(root));
    this.backBtn.classList.toggle('hidden', !root);
    const info = root ? articleInfo(view) : this.chatDescription(view.items);
    this.chatInfo.textContent = info;
    this.chatInfo.classList.toggle('editable', !root && this.canDescribe());
    this.renderCallButton();
  }

  renderCallButton() {
    const isFeedOpen = this.channelEntity() === 'feed';
    const live = isFeedOpen ? null : this.liveOf(this.chat);
    const label = live ? `join · ${live.count}` : 'call';
    this.callBtn.textContent = label;
    this.callBtn.classList.toggle(
      'hidden',
      isFeedOpen || Boolean(this.contactState(this.chat)),
    );
    this.callBtn.classList.toggle('active', live !== null);
  }

  liveOf(chat) {
    for (const item of this.liveCalls.values()) {
      if (item.chat === chat) return item;
    }
    return null;
  }

  setCallMark(item, chat) {
    const mark = item.querySelector('.call-mark');
    const live = chat === '' ? null : this.liveOf(chat);
    mark.classList.toggle('hidden', live === null);
    mark.textContent = live === null ? '' : `📞 ${live.count}`;
  }

  createCallCard(record, recorded = []) {
    const live = this.liveCalls.get(record.id) ?? null;
    const element = document.createElement('div');
    element.className = 'call-card';
    element.dataset.id = record.id;
    const text = document.createElement('span');
    text.textContent = callLabel(record, live);
    element.append(text);
    const choice = callAction(record, live);
    if (choice) element.append(actionButton(choice.action, choice.label));
    if (recorded.length === 0) return element;
    const link = actionButton('watch-recording', callLinkText(recorded.length));
    link.dataset.ids = recorded.join(',');
    element.append(link);
    return element;
  }

  createRecordingCard(record) {
    const isLive = this.liveCalls.has(record.call);
    const element = document.createElement('div');
    element.className = 'call-card recording-card';
    element.dataset.id = record.id;
    const text = document.createElement('span');
    text.textContent = recordingLabel(record, isLive);
    element.append(text);
    if (!this.localRecordings.has(record.id)) return element;
    const link = actionButton('watch-recording', '▶ watch');
    link.dataset.ids = record.id;
    element.append(link);
    return element;
  }

  renderComposer() {
    this.paintContactRequest();
    const isPostMode = this.isPostMode();
    const quote = this.currentQuote();
    const root = this.view?.records.get(this.article);
    const recipient = this.view?.records.get(this.targetId());
    const to = recipient?.nick || root?.nick;
    const noun = isPostMode ? 'post' : 'message';
    const target = to ? `reply to ${to}` : `new ${noun} to ${this.chatName()}`;
    this.messageInput.placeholder = target;
    this.messageInput.maxLength = isPostMode ? TEXT_LENGTH : MAX_LENGTH;
    const nick = this.username ? `@${this.username}` : 'set your nick first';
    const hint = isPostMode ? ', first line is the title, Ctrl+Enter' : '';
    const mode = this.callStage?.mode;
    const inCall = mode === 'call' || mode === 'mini';
    const keys = inCall ? ' · Ctrl D mic · Ctrl E camera' : '';
    this.composerInfo.textContent = `${nick}${hint}${keys}`;
    this.replyBar.classList.toggle('hidden', !quote);
    if (!quote) return;
    const inThread = this.threadItems().includes(quote.id);
    const prefix = inThread ? '↩ to thread:' : 'reply to';
    this.replyPrefix.textContent = prefix;
    this.replyAuthor.textContent = quote.nick;
    this.replyText.textContent = quote.text;
    const hasQuote = this.fragments.has(this.chat);
    this.replyWithQuote.classList.toggle('hidden', !hasQuote);
  }

  createMessage(message, details) {
    const element = cloneTemplate(this.messageTemplate, '.message');
    element.dataset.id = message.id;
    element.classList.toggle('pinned', message.pinned === true);
    element.classList.toggle('continued', details.isContinued);
    element.classList.toggle('own', message.author === this.peerId);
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
      const voting = this.votingFor(message, blocks, details.votes);
      previous = voting.previous;
      return voting.tasks;
    });
    showPreviousVotes(content, previous);
    addVideoCard(content, message);
    const read = element.querySelector('.read-aloud');
    read.hidden =
      !canSpeak() || isDeleted(message) || !videoContent(message)?.trim();
    this.paintReading(message.id, read);
    element.classList.toggle('mentioned', mentions(message).has(this.peerId));
    element.querySelector('.note').textContent = noteOf(message);
    const origin = originOf(message);
    const forwarded = element.querySelector('.forwarded');
    forwarded.classList.toggle('hidden', origin === '');
    forwarded.querySelector('.origin').textContent = origin;
    fillQuote(element.querySelector('.quote'), details.quote);
    this.fillFiles(element.querySelector('.attachments'), details.files);
    this.fillReactions(element.querySelector('.reactions'), details.reactions);
    const { replyCount } = details;
    const replies = element.querySelector('.replies');
    replies.classList.toggle('hidden', replyCount === 0);
    replies.querySelector('.count').textContent = replyCount;
    const count = plural(replyCount, 'reply', 'replies');
    replies.setAttribute('aria-label', `${count}, select thread`);
    return element;
  }

  createPostCard(post, details) {
    const element = cloneTemplate(this.postTemplate, '.post');
    fillPostHeader(element, post);
    const excerpt = element.querySelector('.excerpt');
    excerpt.textContent = plainOf(videoContent(post));
    const attachments = element.querySelector('.attachments');
    this.fillFiles(attachments, details.files);
    addVideoCard(attachments, post);
    const count = plural(details.replyCount, 'reply', 'replies');
    element.querySelector('.replies .count').textContent = count;
    this.fillReactions(element.querySelector('.reactions'), details.reactions);
    return element;
  }

  createArticle(post, details) {
    const element = cloneTemplate(this.articleTemplate, '.post-article');
    fillPostHeader(element, post);
    const blocks = parseMarkdown(videoContent(post));
    markMentions(blocks, post.mentions);
    const { tasks, previous } = this.votingFor(post, blocks, details.votes);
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
    this.fillFiles(element.querySelector('.attachments'), details.files);
    this.fillReactions(element.querySelector('.reactions'), details.reactions);
    return element;
  }

  votingFor(record, blocks, results) {
    const chat = containerOf(record);
    const cast = (choice, active) =>
      this.castVote(chat, record.id, choice, active).catch((error) =>
        this.report(error),
      );
    return voteControls(blocks, results, cast);
  }

  async castVote(chat, message, choice, active) {
    const author = this.peerId;
    const id = await voteIdOf(message, author, choice);
    if (this.contactState(chat)) return;
    const replica = this.replicaOf(chat);
    const record = replica.get(message);
    if (!record || isDeleted(record) || containerOf(record) !== chat) return;
    const choices = choicesOf(parseMarkdown(videoContent(record)));
    if (![...choices.values()].some(({ key }) => key === choice.key)) return;
    if ((replica.get(id)?.active === true) === active) return;
    const { label, occurrence } = choice;
    setVote(replica, id, { chat, message, author, label, occurrence, active });
  }

  fillFiles(container, files) {
    const images = files.filter((file) => isImage(file.mime));
    const others = files.filter((file) => !isImage(file.mime));
    const items = others.map((file) => this.createFile(file));
    if (images.length > 0) {
      const gallery = document.createElement('div');
      gallery.className = 'gallery';
      gallery.append(...images.map((file) => this.createImage(file)));
      items.unshift(gallery);
    }
    container.replaceChildren(...items);
  }

  createFile(file) {
    const load = () => this.loadFile(file);
    const transcript = this.transcriptOf(file, async () => {
      const blob = await load();
      return blob && new Blob([blob], { type: file.mime });
    });
    if (isNote(file)) {
      const note = this.media.create(file, load);
      if (transcript) note.append(transcript.toggle, transcript.output);
      return note;
    }
    const element = cloneTemplate(this.fileTemplate, '.file');
    element.title = file.name;
    element.querySelector('.file-name').textContent = file.name;
    element.querySelector('.file-size').textContent = formatSize(file.size);
    element.querySelector('.download-btn').dataset.file = file.id;
    const save = element.querySelector('[data-action="save-video"]');
    if (isVideoFile(file)) save.dataset.file = file.id;
    else save.remove();
    if (!transcript) return element;
    element.append(transcript.toggle);
    return withTranscript(element, transcript.output);
  }

  createImage(file) {
    const element = cloneTemplate(this.imageTemplate, '.image');
    const image = element.querySelector('img');
    const { width, height } = fitSize(file, PREVIEW_WIDTH, PREVIEW_HEIGHT);
    image.width = width;
    image.height = height;
    image.alt = file.name;
    element.title = `${file.name} ${formatSize(file.size)}`;
    element.dataset.checksum = file.checksum;
    element.dataset.file = file.id;
    for (const button of element.querySelectorAll('button')) {
      button.dataset.file = file.id;
    }
    const url = this.previews.get(file.checksum);
    if (url) image.src = url;
    else this.observer.observe(element);
    return element;
  }

  summarize(byReaction, nicks) {
    if (!byReaction) return [];
    const summary = Object.keys(REACTIONS).map((reaction) => {
      const authors = byReaction.get(reaction) ?? new Set();
      const names = Array.from(authors, (id) => nicks.get(id) ?? shortId(id));
      const mine = authors.has(this.peerId);
      return { reaction, count: authors.size, mine, names: names.toSorted() };
    });
    return summary.some((item) => item.count > 0) ? summary : [];
  }

  fillReactions(container, reactions) {
    const buttons = reactions.map((reaction) => this.createReaction(reaction));
    container.replaceChildren(...buttons);
  }

  createReaction({ reaction, count, mine, names }) {
    const button = cloneTemplate(this.reactionTemplate, '.reaction');
    const emoji = REACTIONS[reaction];
    button.dataset.reaction = reaction;
    button.dataset.count = count;
    button.classList.toggle('mine', mine);
    button.classList.toggle('none', count === 0);
    button.setAttribute('aria-pressed', `${mine}`);
    const who = `${names.join(', ')} reacted with ${emoji}`;
    button.title = count === 0 ? `React with ${emoji}` : who;
    button.querySelector('.emoji').textContent = emoji;
    button.querySelector('.count').textContent = count;
    return button;
  }

  showPreviews(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      this.observer.unobserve(entry.target);
      const file = this.recordOf(entry.target.dataset.file);
      if (!file) continue;
      this.previewOf(file).catch((error) => this.report(error));
    }
  }

  previewOf(file) {
    const ready = this.previews.get(file.checksum);
    if (ready) return Promise.resolve(ready);
    const loading = this.loading.get(file.checksum) ?? this.loadPreview(file);
    this.loading.set(file.checksum, loading);
    return loading;
  }

  async loadPreview(file) {
    try {
      const blob = await this.loadFile(file);
      if (!blob) return this.waitPreview(file);
      const url = URL.createObjectURL(blob);
      this.previews.set(file.checksum, url);
      this.waiting.delete(file.checksum);
      for (const element of imagesOf(file.checksum)) {
        element.classList.remove('waiting');
        element.querySelector('img').src = url;
      }
      return url;
    } finally {
      this.loading.delete(file.checksum);
    }
  }

  waitPreview(file) {
    const { checksum } = file;
    const previous = this.waiting.get(checksum) ?? RETRY_MS / 2;
    const delay = Math.min(previous * 2, MAX_RETRY_MS);
    this.waiting.set(checksum, delay);
    for (const element of imagesOf(checksum)) {
      element.classList.add('waiting');
    }
    setTimeout(() => this.retryPreview(file), delay);
    return '';
  }

  retryPreview(file) {
    if (!this.waiting.has(file.checksum)) return;
    const isShown = imagesOf(file.checksum).length > 0;
    if (!isShown) return void this.waiting.delete(file.checksum);
    this.previewOf(file).catch(() => {});
  }

  observePending(element) {
    for (const image of element.querySelectorAll('.image')) {
      const isLoaded = image.querySelector('img').hasAttribute('src');
      if (!isLoaded) this.observer.observe(image);
    }
    return element;
  }

  fileStored(checksum) {
    this.media.fileStored(checksum);
    if (!this.waiting.has(checksum)) return;
    for (const files of this.view?.attachments.values() ?? []) {
      const file = files.find((item) => item.checksum === checksum);
      if (file) return void this.previewOf(file).catch(() => {});
    }
  }

  handleMessageClick(event) {
    const { target } = event;
    const mention = target.closest('a[href^="/?mention="]');
    if (mention && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      const peer = new URL(mention.href).searchParams.get('mention');
      if (isContactPeer(peer) && peer !== this.peerId) this.selectDirect(peer);
      return;
    }
    const button = target.closest('button');
    const action = MESSAGE_ACTIONS[button?.dataset.action];
    const actionItem = action ? target.closest('[data-id]') : null;
    if (actionItem) return void action(this, actionItem.dataset.id, button);
    if (target.closest(`${CONTROLS}, img, .attachments`)) return;
    if (!window.getSelection().isCollapsed) return;
    const item = target.closest(`${ITEMS}, .call-card`);
    const id = item?.dataset.id ?? '';
    if (this.picked) {
      const isMessage = item?.classList.contains('message') ?? false;
      if (isMessage) this.togglePick(id, event.shiftKey);
      return;
    }
    if (item?.classList.contains('post')) return void this.openArticle(id);
    const isMessage = item?.classList.contains('message');
    if (isMessage && event.detail > 1) return;
    if (isMessage && this.isSearching()) return void this.openFound(id);
    this.clickThread(isMessage ? id : '');
  }

  mineOf(id) {
    const mine = new Set();
    const byReaction = this.view?.reactions.get(id);
    if (!byReaction) return mine;
    for (const reaction of byReaction.keys()) {
      if (byReaction.get(reaction).has(this.peerId)) mine.add(reaction);
    }
    return mine;
  }

  handlePointerDown(event) {
    this.pointerType = event.pointerType;
    this.searchPointer = event.target.closest(SEARCH_KEEP) !== null;
  }

  handleSearchFocus({ relatedTarget }) {
    const isPointer = this.searchPointer;
    this.searchPointer = false;
    if (relatedTarget) {
      if (!relatedTarget.closest(SEARCH_KEEP)) this.closeSearch();
      return;
    }
    if (isPointer) return;
    queueMicrotask(() => {
      if (document.activeElement !== this.searchInput) this.closeSearch();
    });
  }

  startPress(event) {
    const controls = '.message-editor, .speech-transcript, .voice-note button';
    if (event.target.closest(`${controls}, .note-seek`)) return;
    const item = event.target.closest(ITEMS);
    if (!item?.dataset.id) return;
    const canSwipe = item.classList.contains('message');
    this.press.start(event, item, canSwipe);
  }

  handleContextMenu(event) {
    if (event.target.closest('.message-editor, .speech-transcript')) return;
    const item = event.target.closest(ITEMS);
    if (!item?.dataset.id) return;
    if (this.menu.isLifted) return void event.preventDefault();
    const isKeyboard = event.target === item && item === document.activeElement;
    if (isKeyboard) {
      event.preventDefault();
      return void this.openMenuFor(item);
    }
    const isTouch = this.pointerType === 'touch';
    const isLink = event.target.closest('a') !== null;
    const hasSelection = !window.getSelection().isCollapsed;
    const fragment = fragmentOf(item.dataset.id);
    if (!isTouch && !fragment && (isLink || hasSelection)) return;
    event.preventDefault();
    this.press.cancel();
    const point = { x: event.clientX, y: event.clientY };
    this.openMenu(item, point, isTouch, fragment);
  }

  toggleMenuAt(id, button) {
    if (this.menu.target === id) return void this.closeMenu();
    const item = button.closest(ITEMS);
    const isShown = button.offsetParent !== null;
    if (isShown) return void this.openMenu(item, { anchor: button }, false);
    this.openMenu(item, pointBelow(item), false);
  }

  openMenuFor(item) {
    this.openMenu(item, pointBelow(item), false);
    this.menu.focus();
  }

  openMenu(item, place, isLifted, fragment = fragmentOf(item.dataset.id)) {
    if (item.classList.contains('deleted')) return;
    const { id } = item.dataset;
    const spot = this.settleFound(item, place);
    this.menuFragment = fragment;
    const items = this.menuItems(item);
    const mine = this.mineOf(id);
    this.menuItem?.classList.remove('targeted');
    this.menuItem = item;
    item.classList.add('targeted');
    const anchor = spot.anchor ?? null;
    const point = anchor ? null : spot;
    const reactions = createReactionButtons;
    const select = (entry, button) => this.chooseMenuItem(button);
    const close = (reason) => this.menuDismissed(reason);
    const lifted = isLifted ? item : null;
    const label = 'Message actions';
    const options = { id, mine, items, anchor, point, item: lifted, label };
    this.menu.open({ ...options, reactions, select, close });
    this.updateBackdrop();
  }

  menuItems(item) {
    const { id } = item.dataset;
    const record = this.recordOf(id);
    const kind = kindOf(item);
    const items = [];
    if (kind === 'post') {
      items.push({ action: 'article', label: 'Open post' });
    } else {
      items.push({ action: 'reply', label: 'Reply' });
      items.push({ action: 'reply-quote', label: 'Quote' });
    }
    if (record?.author === this.peerId && isPost(record)) {
      items.push({ action: 'edit', label: 'Edit' });
    }
    if (kind === 'message') {
      items.push({ action: 'selection', label: 'Thread' });
      items.push(...this.messageTools(record));
      const studio = this.commentStudio(record);
      if (studio) {
        const label = studio.isCommentShown(id)
          ? 'Hide from screen'
          : 'Show on screen';
        items.push({ action: 'screen-comment', label });
      }
    }
    const pinLabel = record?.pinned ? 'Unpin' : 'Pin';
    items.push({ action: 'pin', label: pinLabel });
    const saved = isSaved(this.chat, id);
    const followed = this.collections.isFollowing(this.chat, id);
    items.push({
      action: 'save',
      label: saved ? 'Remove from Saved Messages' : 'Save message',
    });
    items.push({
      action: 'follow',
      label: followed ? 'Unfollow thread' : 'Follow thread',
    });
    const hasText = Boolean(record?.content || record?.title);
    if (hasText) items.push({ action: 'copy', label: 'Copy text' });
    const spoken = record && (record.title || videoContent(record)?.trim());
    if (canSpeak() && spoken) {
      const label = this.reading?.id === id ? 'Stop reading' : 'Read aloud';
      items.push({ action: 'read-aloud', label });
    }
    for (const file of this.view.attachments.get(id) ?? []) {
      const label = `Download ${file.name}`;
      items.push({ action: 'download', label, file: file.id });
      if (isVideoFile(file)) {
        const label = `Save ${file.name} to Recordings`;
        items.push({ action: 'save-video', label, file: file.id });
      }
    }
    for (const entry of items) {
      const action = entry.action === 'reply' ? 'reply-hover' : entry.action;
      const selector = `[data-action="${action}"]`;
      const icon =
        this.menuIcons.querySelector(selector) ??
        this.messageTemplate.content.querySelector(
          `.message-tools ${selector} svg`,
        );
      entry.glyph = icon?.cloneNode(true);
      if (action === 'save') entry.glyph = createIcon('save');
      if (action === 'follow') entry.glyph = createIcon('chat');
    }
    return items;
  }

  commentStudio(record) {
    const stage = this.callStage;
    const session = stage?.session;
    const live = stage?.mode === 'call' || stage?.mode === 'mini';
    if (!live || !stage.studio?.enabled || !session?.chat) return null;
    if (this.chat !== session.chat || record?.chat !== session.chat) {
      return null;
    }
    if (record.deleted || typeof record.content !== 'string') return null;
    return record.content.trim() ? stage.studio : null;
  }

  toggleStudioComment(id) {
    const record = this.recordOf(id);
    const studio = this.commentStudio(record);
    if (!studio) return;
    const content = plainOf(record.content);
    studio.toggleComment({ id: record.id, nick: record.nick, content });
  }

  messageTools(record) {
    const isOwn = record?.author === this.peerId;
    const tools = [
      { action: 'share', label: 'Share' },
      { action: 'forward', label: 'Forward' },
      { action: 'edit', label: 'Edit', isOwn: true },
      { action: 'delete', label: 'Delete', isOwn: true },
      { action: 'pick', label: 'Select' },
    ];
    return tools.filter((tool) => isOwn || !tool.isOwn);
  }

  chooseMenuItem(button) {
    const id = this.menu.target;
    const { action } = button.dataset;
    const selectAfterPop = LAYER_ACTIONS.includes(action) && this.menu.isLifted;
    const run = () => MESSAGE_ACTIONS[action](this, id, button);
    if (selectAfterPop && this.layers.at(-1) === 'menu') {
      window.addEventListener('popstate', run, { once: true });
      return void this.closeMenu();
    }
    this.closeMenu();
    run();
  }

  closeMenu() {
    if (!this.menu.isOpen) return;
    const hasFocus = this.menu.hasFocusedItem;
    const id = this.menu.target;
    this.hideMenu();
    if (hasFocus) this.selectById(id);
  }

  menuDismissed(reason) {
    if (reason === 'escape' || reason === 'tab') return void this.closeMenu();
    this.hideMenu();
  }

  hideMenu() {
    this.menu.close();
    this.menuItem?.classList.remove('targeted');
    this.menuItem = null;
    this.updateBackdrop();
  }

  updateBackdrop() {
    const isShown = this.menu.isModal || this.switcher.isOpen;
    this.backdrop.classList.toggle('hidden', !isShown);
  }

  pushLayer(name) {
    history.pushState({ layer: name }, '');
    this.layers.push(name);
  }

  popLayer(name) {
    const index = this.layers.lastIndexOf(name);
    if (index < 0) return;
    const isTop = index === this.layers.length - 1;
    this.layers.splice(index, 1);
    if (!isTop) return;
    this.pops++;
    history.back();
  }

  closeLayer(name) {
    if (LAYERS[name](this) === false) return;
    this.popLayer(name);
  }

  handlePopState() {
    if (this.pops > 0) return void this.pops--;
    const name = this.layers.pop();
    if (name && LAYERS[name](this) === false) this.pushLayer(name);
  }

  toggleSidebar() {
    if (!isNarrow()) {
      const isHidden = this.app.classList.toggle('sidebar-hidden');
      return void writeSetting(SIDEBAR_KEY, isHidden ? 'hidden' : '');
    }
    const isOpen = this.app.classList.contains('menu-open');
    if (isOpen) return void this.closeLayer('sidebar');
    this.app.classList.add('menu-open');
    this.pushLayer('sidebar');
  }

  closeSidebar() {
    const isOpen = this.app.classList.contains('menu-open');
    if (isOpen) this.closeLayer('sidebar');
  }

  settingsHooks() {
    return {
      pushLayer: (name) => {
        if (!this.layers.includes(name)) this.pushLayer(name);
      },
      closeLayer: (name) => this.closeLayer(name),
      close: () => this.closeSettings(),
      isNarrow: () => isNarrow(),
      devices: () => this.preferences.refresh(),
      preview: (isOn) => this.preferences.setPreview(isOn),
      peer: () => this.peerId,
      copy: (text, notice = 'Copied') => this.writeClipboard(text, notice),
      library: () => this.openLibrary(),
      about: () => this.aboutState(),
      versionAction: () => this.handleVersionClick(),
      install: () => this.install(),
      clear: () => this.clearDatabase(),
      delete: () => this.deleteRecordings(),
      reset: () => this.resetSettings(),
      countRecordings: () => countRecordings(navigator.storage),
      isRecording: () => this.isRecording(),
      isOffline: () => !navigator.onLine || !this.connected,
      clearLog: () => this.logger.clear(),
    };
  }

  openSettings(section = '') {
    this.closeSearch();
    this.closeSidebar();
    this.closePalette();
    if (this.callStage?.mode === 'call') this.callStage.collapse();
    this.closeRecordings();
    this.afterPop(() => this.showSettings(section));
  }

  showSettings(section) {
    if (!this.settings.isOpen) {
      this.closeMenu();
      this.closeSpeechTools();
      this.viewScroll = this.chatMessages.scrollTop;
    }
    this.settings.open(section);
    this.paintSettingsButton();
  }

  paintSettingsButton() {
    const isOpen = this.settings.isOpen;
    this.settingsBtn.classList.toggle('active', isOpen);
    this.settingsBtn.setAttribute('aria-pressed', String(isOpen));
  }

  closeSettings() {
    if (this.settings.isOpen) this.closeLayer('settings');
  }

  leaveSettings() {
    this.popLayer('settings-section');
    this.settings.hide();
    this.paintSettingsButton();
    this.chatMessages.scrollTop = this.viewScroll;
    if (!matchMedia(COARSE).matches) this.messageInput.focus();
  }

  openLibrary() {
    this.closeSearch();
    this.closeSidebar();
    this.closePalette();
    if (this.callStage?.mode === 'call') this.callStage.collapse();
    this.closeSettings();
    this.afterPop(() => this.showRecordings());
  }

  showRecordings() {
    if (!this.recordingsView.isOpen) {
      this.closeMenu();
      this.closeSpeechTools();
      this.viewScroll = this.chatMessages.scrollTop;
      this.recordingsView.open();
      this.pushLayer('recordings');
    }
    this.renderRecordingsState();
    this.refreshRecordings();
  }

  closeRecordings() {
    if (!this.recordings.requestEditorClose()) return;
    if (this.recordingsView?.isOpen) this.closeLayer('recordings');
  }

  leaveRecordings() {
    this.recordingsView.hide();
    this.recordings.close();
    this.renderRecordingsState();
    this.chatMessages.scrollTop = this.viewScroll;
    if (!matchMedia(COARSE).matches) this.messageInput.focus();
  }

  renderRecordingsState() {
    const isOpen = Boolean(this.recordingsView?.isOpen);
    const isBusy = Boolean(this.callOpening || this.callSession);
    const isRecording = this.isRecording();
    this.recordingsView?.paint(isBusy);
    this.recordingsBtn.classList.toggle('active', isOpen);
    this.recordingsBtn.classList.toggle('recording', isRecording);
    this.settings?.refresh();
  }

  isRecording() {
    return Boolean(
      this.capture?.isActive || this.callStage?.recording?.isActive,
    );
  }

  viewImage(id) {
    const images = this.chatImages();
    const index = images.findIndex((file) => file.id === id);
    if (index < 0) return;
    this.lightbox.open(images, index);
    this.pushLayer('lightbox');
  }

  chatImages() {
    const { shown, attachments } = this.view;
    const images = [];
    for (const message of shown) {
      for (const file of attachments.get(message.id) ?? []) {
        if (isImage(file.mime)) images.push(file);
      }
    }
    return images;
  }

  toggleSwitcher() {
    if (this.switcher.isOpen) return void this.closeLayer('switcher');
    this.switcher.open(this.switchEntries().concat(commandEntries()));
    this.updateBackdrop();
    this.pushLayer('switcher');
  }

  hideSwitcher() {
    this.switcher.close();
    this.forwarding = [];
    this.updateBackdrop();
  }

  switchEntries() {
    const activity = activityOf(this.replica);
    const entries = [];
    for (const entity of CHANNELS) {
      for (const channel of listChannels(this.replica, entity)) {
        const { id } = channel;
        const icon = channel.icon ?? ICONS[entity];
        const label = labelOf(channel);
        const unread = this.unreadOf(id);
        const time = activity.get(id) ?? channel.created;
        const hidden = this.isHiddenChat(id);
        entries.push({ id, kind: entity, icon, label, unread, time, hidden });
      }
    }
    for (const contact of this.listContacts()) {
      const id = pairOf(this.peerId, contact.peer);
      const { peer, time } = contact;
      const label = `@${contact.nick}`;
      const unread = this.unreadOf(id);
      const hidden = this.hidden.has('contacts', peer);
      const kind = 'contact';
      const icon = '👤';
      entries.push({ id, peer, kind, icon, label, unread, time, hidden });
    }
    return entries;
  }

  selectEntry(entry) {
    this.closeLayer('switcher');
    if (entry.command) {
      return void this.afterPop(() => COMMANDS[entry.command].run(this));
    }
    if (entry.peer) this.selectDirect(entry.peer);
    else this.selectChat(entry.id);
  }

  moveChat(step) {
    const items = this.sidebar.querySelectorAll(CHAT_ITEMS);
    const seen = new Set();
    const visible = Array.from(items).filter((item) => {
      const key = item.dataset.peer ?? item.dataset.id;
      if (!item.offsetParent || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (visible.length === 0) return;
    const isActive = (item) => item.classList.contains('active');
    const current = visible.findIndex(isActive);
    const count = visible.length;
    const index = current < 0 ? 0 : (current + step + count) % count;
    const { peer, id } = visible[index].dataset;
    if (peer) this.selectDirect(peer);
    else this.selectChat(id);
  }

  handlePin(event) {
    const item = event.target.closest('.pin-item');
    if (!item) return;
    const { id } = item.dataset;
    const isUnpin = event.target.closest('.unpin-btn');
    if (isUnpin) return void this.togglePin(id);
    if (isNarrow()) this.closePanel();
    this.revealMessage(id);
  }

  renderPanel() {
    this.app.dataset.panel = this.panel;
    this.pinsBtn.classList.toggle('active', this.panel === 'pins');
    this.membersBtn.classList.toggle('active', this.panel === 'members');
    this.renderCaptureButtons();
    if (!this.panel) return;
    this.panelTitle.textContent = PANELS[this.panel];
    if (this.panel === 'pins') this.renderPins();
    else if (this.panel === 'members') this.renderMembers();
  }

  scrollToHeading(index) {
    const selector = `[data-heading="${index}"]`;
    const heading = this.messageList.querySelector(selector);
    const behavior = scrollBehavior();
    heading?.scrollIntoView({ block: 'start', behavior });
  }

  renderPins() {
    const records = Array.from(this.view.records.values());
    const isPinned = (record) => record.pinned === true && !isDeleted(record);
    const pinned = records.filter(isPinned);
    const messages = pinned.toSorted((a, b) => a.timestamp - b.timestamp);
    const items = messages.map((message) => this.createPinItem(message));
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No pinned messages in this chat';
      items.push(empty);
    }
    this.pinList.replaceChildren(...items);
  }

  createPinItem(message) {
    const element = cloneTemplate(this.pinTemplate, '.pin-item');
    const time = timeOf(message.timestamp);
    element.dataset.id = message.id;
    element.querySelector('.who').textContent = `${message.nick} at ${time}:`;
    const text = message.title ?? plainOf(message.content);
    element.querySelector('.text').textContent = text || '📎 files';
    return element;
  }

  renderMembers() {
    const self = createContact(this.peerId);
    self.nick = this.username || 'you';
    self.avatar = this.avatar;
    self.status = this.connected || this.mesh.linked > 0 ? 'online' : 'offline';
    const role = this.mesh.isLeader ? 'mesh tab' : 'follower tab';
    const items = [this.createMember(self, `you, ${role}`)];
    for (const contact of this.listContacts()) {
      const state = STATES[contact.status];
      const seen = contact.time ? `, ${dayOf(contact.time)}` : '';
      items.push(this.createMember(contact, `${state}${seen}`));
    }
    this.memberList.replaceChildren(...items);
  }

  createMember(contact, state) {
    const item = cloneTemplate(this.memberTemplate, '.member');
    const photo = item.querySelector('.member-photo');
    photo.hidden = !showPhoto(photo, contact.avatar);
    if (contact.peer !== this.peerId) item.dataset.peer = contact.peer;
    item.querySelector('.dot').dataset.status = contact.status;
    item.querySelector('.name').textContent = contact.nick;
    item.querySelector('.state').textContent = state;
    return item;
  }

  togglePanel(name) {
    if (this.panel === name) return void this.closePanel();
    this.showPanel(name);
  }

  showPanel(name) {
    if (name !== 'capture' && !this.releaseCapture()) return;
    this.closeSearch();
    const isOpen = this.panel !== '';
    this.panel = name;
    this.renderPanel();
    if (!isOpen && isNarrow()) this.pushLayer('panel');
  }

  hidePanel(confirm = true) {
    if (!this.releaseCapture(confirm)) return false;
    this.panel = '';
    this.renderPanel();
    return true;
  }

  renderCaptureButtons() {
    const supported = typeof MediaRecorder === 'function';
    const inCall = Boolean(this.callOpening || this.callSession);
    const direct = isPair(this.chat);
    const title = inCall ? 'Use the record control in your call' : '';
    const captureChat = this.capture?.context().chat;
    this.directCaptureBtn.classList.toggle('hidden', !supported || !direct);
    this.directCaptureBtn.classList.toggle('active', captureChat === this.chat);
    this.directCaptureBtn.disabled = inCall;
    this.directCaptureBtn.title = title;
    this.renderRecordingsState();
  }

  openCapture(chat) {
    const canRecord = typeof MediaRecorder === 'function';
    const isBusy = Boolean(this.callOpening || this.callSession);
    const isGroup = Boolean(chat && !isPair(chat));
    if (!canRecord || isBusy || isGroup) return;
    if (this.settings.isOpen) {
      this.closeSettings();
      return void this.afterPop(() => this.openCapture(chat));
    }
    if (this.capture?.context().chat === chat) return void this.closePanel();
    if (!this.releaseCapture()) return;
    const context = {
      chat,
      chatName: chat ? this.chatName(chat) : 'capture',
      call: '',
    };
    const hooks = {
      endpoint: this.callEndpoint(),
      nick: () => this.username,
      notice: (text) => this.showNotification(text, 'warning'),
      fail: (error) => this.report(error),
      saved: (info, meta) => this.recordCapture(info, meta),
      state: () => this.renderRecordingsState(),
      settings: () => this.changeCaptureSettings(),
    };
    this.capture = new SoloCapture(
      this.capturePanel,
      context,
      this.preferences.settings,
      hooks,
    );
    this.showPanel('capture');
    this.panelCloseBtn.focus();
  }

  changeCaptureSettings() {
    this.closePanel();
    if (this.panel === '') this.openSettings('recordings');
  }

  releaseCapture(confirm = true) {
    const capture = this.capture;
    if (!capture) return true;
    const text = 'You are recording. Stop the recording and close Capture?';
    if (confirm && capture.isActive && !window.confirm(text)) return false;
    this.capture = null;
    this.renderRecordingsState();
    capture.dispose().catch((error) => this.report(error));
    return true;
  }

  refreshRecordings() {
    const request = ++this.localRevision;
    if (this.recordingsView.isOpen) {
      this.recordings.refresh().catch((error) => this.report(error));
      return;
    }
    localIdsOf(navigator.storage)
      .then((ids) => {
        if (request === this.localRevision) this.setLocalRecordings(ids);
      })
      .catch(() => {});
  }

  setLocalRecordings(ids) {
    if (sameIds(ids, this.localRecordings)) return;
    this.localRecordings = ids;
    this.scheduleRender();
  }

  watchRecordings(ids) {
    this.recordings.link(ids);
    this.openLibrary();
  }

  closePanel() {
    if (this.panel) this.closeLayer('panel');
  }

  renderIce() {
    const settings = readIce(localStorage);
    this.icePublicStun.checked = settings.publicStun;
    this.iceForceRelay.checked = settings.forceRelay;
    const rows = settings.servers.map(createIceRow);
    this.iceServers.replaceChildren(...rows);
  }

  commitIce(settings) {
    const saved = writeIce(localStorage, settings);
    this.iceCache = null;
    if (!saved) {
      this.showNotification('Could not save network settings', 'error');
    }
    this.renderIce();
    return saved;
  }

  saveIceFlags() {
    const settings = readIce(localStorage);
    const publicStun = this.icePublicStun.checked;
    const forceRelay = this.iceForceRelay.checked;
    this.commitIce({ ...settings, publicStun, forceRelay });
  }

  addIceServer() {
    const url = this.iceUrl.value.trim();
    if (!isIceUrl(url)) {
      const text = 'Use a stun: or turn: URL';
      return void this.showNotification(text, 'warning');
    }
    const settings = readIce(localStorage);
    const username = this.iceUsername.value;
    const credential = this.iceCredential.value;
    const server = { url, username, credential };
    const servers = settings.servers.concat([server]);
    const saved = this.commitIce({ ...settings, servers });
    if (!saved) return;
    this.iceUrl.value = '';
    this.iceUsername.value = '';
    this.iceCredential.value = '';
  }

  removeIceServer(index) {
    if (!Number.isInteger(index)) return;
    const settings = readIce(localStorage);
    const servers = settings.servers.toSpliced(index, 1);
    this.commitIce({ ...settings, servers });
  }

  async iceConfiguration(now = Date.now()) {
    const cache = this.iceCache;
    if (cache && now < cache.freshUntil) return cache.value;
    const host = location.hostname;
    const servers = await this.api.ice.servers({ host });
    const settings = readIce(localStorage);
    const built = buildIce({ servers, settings });
    const { iceServers, iceTransportPolicy, freshUntil } = built;
    const value = { iceServers, iceTransportPolicy };
    this.iceCache = { freshUntil, value };
    return value;
  }

  openArticle(id, keepSelectionLayer = false) {
    const root = this.recordOf(id);
    if (!root || !isPost(root)) return;
    this.dropThread(keepSelectionLayer);
    if (!this.article) {
      const box = this.chatMessages;
      this.timelineOffset = box.scrollHeight - box.scrollTop;
      this.pushLayer('article');
    }
    this.article = id;
    this.closeSearch();
    this.render();
    this.chatMessages.scrollTop = 0;
    this.updateJump();
  }

  leaveArticle() {
    if (!this.article) return;
    this.dropThread();
    this.article = '';
    this.render();
    const box = this.chatMessages;
    box.scrollTop = box.scrollHeight - this.timelineOffset;
    this.updateJump();
  }

  closeArticle() {
    this.closeThread();
    if (this.article) this.closeLayer('article');
  }

  dropArticle() {
    this.dropThread();
    if (!this.article) return;
    this.article = '';
    this.popLayer('article');
  }

  threadItems() {
    const { selection, view } = this;
    if (!selection || !view) return [];
    const { root } = selection;
    const items = threadOf(view.replies, root).map((reply) => reply.id);
    if (view.records.has(root)) items.unshift(root);
    return items;
  }

  chosenOf(ids) {
    const chosen = this.selection?.chosen;
    if (ids.includes(chosen)) return chosen;
    return ids.at(-1) ?? '';
  }

  selectThread(id, scroll = true) {
    if (this.itemOf(id)?.matches('.chosen')) return void this.closeThread();
    const message = this.view?.records.get(id);
    const isMessage = message && !isPost(message);
    const root = isMessage ? threadRootOf(this.view, id, this.article) : '';
    if (!root) {
      const text = 'No replies to this message yet';
      return void this.showNotification(text, 'warning');
    }
    this.enterThread(root, id);
    if (scroll && this.isFar(id)) this.scrollToSelection(this.itemOf(id));
  }

  jumpToQuoted(id, from = '') {
    const { records } = this.view;
    if (!records.has(id)) {
      const text = 'The message is not loaded yet';
      return void this.showNotification(text, 'warning');
    }
    const root = rootOf(records, id);
    const record = records.get(root);
    const isCard = record && isPost(record) && this.article !== root;
    const top = isCard ? root : this.article;
    const threadRoot = threadRootOf(this.view, id, top);
    if (isCard) {
      const inArticle = this.article !== '';
      const isSelectionOnTop = this.layers.at(-1) === 'selection';
      const keepLayer = inArticle && isSelectionOnTop && threadRoot !== '';
      this.openArticle(root, keepLayer);
    }
    if (threadRoot) this.enterThread(threadRoot, id);
    const isFar = this.isFar(id);
    this.flash(id, true);
    if (isFar && from) this.showBack(from);
    else this.hideBack();
  }

  isFar(id) {
    const element = this.itemOf(id);
    if (!element) return true;
    const rect = element.getBoundingClientRect();
    const box = this.chatMessages.getBoundingClientRect();
    return rect.bottom < box.top || rect.top > box.bottom;
  }

  loadThrough(id) {
    const { items } = this.view;
    const index = items.findIndex((message) => message.id === id);
    if (index < 0) return;
    const pages = Math.ceil((items.length - index) / PAGE_SIZE);
    const most = this.limit + SELECTION_PAGES * PAGE_SIZE;
    this.limit = Math.max(this.limit, Math.min(pages * PAGE_SIZE, most));
  }

  enterThread(root, chosen) {
    this.closeSearch();
    this.hideBack();
    const { selection, chatMessages: box } = this;
    const top = box.getBoundingClientRect().top;
    const fromBottom = box.scrollHeight - box.scrollTop;
    const offset = selection?.offset ?? fromBottom;
    const moved = selection?.moved ?? false;
    this.selection = { root, chosen, offset, moved, cleared: false };
    if (!selection && this.layers.at(-1) !== 'selection') {
      this.pushLayer('selection');
    }
    const limit = this.limit;
    if (!this.article) this.loadThrough(root);
    if (this.limit !== limit) this.renderMessages(false);
    else this.renderSelection();
    this.setQuote('');
    const shift = box.getBoundingClientRect().top - top;
    if (shift || this.limit !== limit) {
      box.scrollTop = box.scrollHeight - fromBottom + shift;
    }
  }

  leaveThread() {
    const { selection, chatMessages: box } = this;
    if (!selection) return;
    const top = box.getBoundingClientRect().top;
    const offset = box.scrollHeight - box.scrollTop;
    this.dropThread(true);
    this.renderSelection();
    this.renderComposer();
    const shift = box.getBoundingClientRect().top - top;
    box.scrollTop = selection.moved
      ? box.scrollHeight - selection.offset
      : box.scrollHeight - offset + shift;
    this.updateJump();
  }

  closeThread() {
    if (this.selection) this.closeLayer('selection');
  }

  loadedThread() {
    return this.threadItems().filter((id) => this.cache.has(id));
  }

  dropThread(keepLayer = false) {
    if (!this.selection) return;
    this.selection = null;
    this.threadTarget = '';
    this.hideBack();
    if (!keepLayer) this.popLayer('selection');
  }

  renderSelection() {
    const list = this.messageList;
    const { selection } = this;
    list.classList.toggle('selecting', selection !== null);
    const items = list.querySelectorAll(`${ITEMS}, .call-card`);
    const ids = this.threadItems();
    const members = new Set(ids);
    const loaded = ids.filter((id) => this.cache.has(id));
    const chosen = this.chosenOf(loaded);
    for (const item of items) {
      const { id } = item.dataset;
      const isArticle = item.classList.contains('post-article');
      const isMember = members.has(id);
      const isDimmed = selection !== null && !isMember && !isArticle;
      item.classList.toggle('dim', isDimmed);
      item.classList.toggle('inside', isMember);
      item.classList.toggle('chosen', isMember && id === chosen);
    }
    this.renderSelectionBar(loaded, chosen);
  }

  renderSelectionBar(ids, chosen) {
    this.selectionBar.classList.toggle('hidden', this.selection === null);
    if (!this.selection) {
      this.selectionPosition.textContent = '';
      return;
    }
    const index = ids.indexOf(chosen);
    const position = `${index + 1} of ${ids.length}`;
    if (this.selectionPosition.textContent !== position) {
      this.selectionPosition.textContent = position;
    }
    this.selectionPrev.disabled = index <= 0;
    this.selectionNext.disabled = index >= ids.length - 1;
  }

  stepThread(step) {
    if (!this.selection) return;
    const ids = this.loadedThread();
    const index = ids.indexOf(this.chosenOf(ids)) + step;
    if (index < 0 || index >= ids.length) return;
    const id = ids[index];
    this.selection.chosen = id;
    this.renderSelection();
    const element = this.itemOf(id);
    if (!element) return;
    this.scrollToSelection(element);
    if (isItem(document.activeElement)) selectItem(element, false);
  }

  scrollToSelection(element) {
    if (!element) return;
    const box = this.chatMessages;
    const row = element.getBoundingClientRect();
    const delta = row.top - box.getBoundingClientRect().top;
    const center = box.scrollTop + delta + (row.height - box.clientHeight) / 2;
    const max = box.scrollHeight - box.clientHeight;
    const top = Math.max(0, Math.min(center, max));
    if (this.selection && Math.abs(top - box.scrollTop) >= 1) {
      this.selection.moved = true;
    }
    box.scrollTo({ top, behavior: scrollBehavior() });
  }

  clickThread(id) {
    const root = id ? threadRootOf(this.view, id, this.article) : '';
    if (!root) return void this.closeThread();
    if (root !== this.selection?.root) return void this.enterThread(root, id);
    if (this.itemOf(id)?.matches('.chosen')) return void this.closeThread();
    this.selection.chosen = id;
    this.selection.cleared = false;
    this.quotes.delete(this.chat);
    this.fragments.delete(this.chat);
    this.threadTarget = id;
    this.renderSelection();
    this.renderComposer();
  }

  targetId() {
    const explicit = this.quotes.get(this.chat) ?? '';
    if (explicit || !this.selection || this.selection.cleared) return explicit;
    return this.threadTarget || (this.threadItems().at(-1) ?? '');
  }

  currentQuote() {
    const id = this.quotes.get(this.chat);
    const fragment = this.fragments.get(this.chat);
    return id && this.view ? quoteOf(id, this.view, fragment) : null;
  }

  setQuote(id, fragment = '') {
    this.threadTarget = '';
    if (id && this.selection) this.selection.cleared = false;
    if (id) this.quotes.set(this.chat, id);
    else this.quotes.delete(this.chat);
    if (id && fragment) this.fragments.set(this.chat, fragment);
    else this.fragments.delete(this.chat);
    this.renderComposer();
  }

  cancelReply() {
    if (this.selection) this.selection.cleared = true;
    this.setQuote('');
  }

  startReply(id, fragment = '') {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const isCard = isPost(record) && id !== this.article;
    if (isCard) return void this.openArticle(id);
    const isPlain = id === this.article && !this.selection && !fragment;
    this.setQuote(isPlain ? '' : id, fragment);
    this.messageInput.focus();
  }

  startQuotedReply(id) {
    const text = plainOf(this.recordOf(id)?.content ?? '');
    const line = text.replace(/\s+/g, ' ').trim();
    const prefix = line.slice(0, QUOTE_LENGTH).trim();
    this.startReply(id, this.menuFragment || prefix);
  }

  goBack() {
    const id = this.backTo;
    this.hideBack();
    if (id) this.flash(id);
  }

  hideBack() {
    this.backTo = '';
    this.backPill.classList.add('hidden');
  }

  showBack(id) {
    this.backTo = id;
    this.backPill.classList.remove('hidden');
  }

  revealMessage(id) {
    const { records } = this.view;
    const lineage = lineageOf(records, id);
    if (lineage.length === 0) {
      const text = 'The message is not loaded yet';
      return void this.showNotification(text, 'warning');
    }
    const root = records.get(lineage.at(-1));
    const isInArticle = this.article !== '' && lineage.includes(this.article);
    if (!isInArticle && isPost(root)) this.openArticle(root.id);
    else if (!isInArticle) this.showInTimeline(id);
    this.flash(id);
  }

  showInTimeline(id) {
    this.closeArticle();
    this.closeSearch();
    const { items } = this.view;
    const index = items.findIndex((message) => message.id === id);
    const fromEnd = items.length - index;
    if (index < 0 || fromEnd <= this.limit) return;
    this.limit = Math.ceil(fromEnd / PAGE_SIZE) * PAGE_SIZE;
    this.renderMessages(false);
  }

  flash(id, trackSelection = false) {
    const element = this.itemOf(id);
    if (!element) return;
    const behavior = scrollBehavior();
    if (trackSelection) this.scrollToSelection(element);
    else element.scrollIntoView({ block: 'center', behavior });
    const from = { backgroundColor: FLASH_COLOR };
    const to = { backgroundColor: 'transparent' };
    element.animate([from, to], { duration: FLASH_MS, easing: 'ease-in' });
  }

  itemOf(id) {
    const selector = `[data-id="${CSS.escape(id)}"]`;
    return this.messageList.querySelector(selector);
  }

  selectById(id, scroll = true) {
    const item = this.itemOf(id);
    if (item) selectItem(item, scroll);
    else this.messageInput.focus();
  }

  selectLast() {
    const items = this.messageList.querySelectorAll(ITEMS);
    const last = items[items.length - 1];
    if (last) selectItem(last);
  }

  moveSelection(item, step) {
    const items = Array.from(this.messageList.querySelectorAll(ITEMS));
    const index = items.indexOf(item) + step;
    if (index >= items.length) return void this.messageInput.focus();
    if (index >= 0) return void selectItem(items[index]);
    if (this.loadMoreBtn.classList.contains('hidden')) return;
    const { id } = item.dataset;
    this.loadOlder();
    const current = this.itemOf(id);
    if (current) this.moveSelection(current, step);
  }

  fillPalette() {
    this.palette.replaceChildren(...createReactionButtons());
  }

  openPalette(anchor) {
    const rect = anchor.getBoundingClientRect();
    this.palette.classList.remove('hidden');
    const width = this.palette.offsetWidth;
    const left = Math.min(rect.left, window.innerWidth - width - 8);
    const top = rect.top - this.palette.offsetHeight - 4;
    this.palette.style.left = `${Math.max(8, left)}px`;
    this.palette.style.top = `${Math.max(8, top)}px`;
  }

  closePalette() {
    this.palette.classList.add('hidden');
  }

  insertEmoji(emoji) {
    this.closePalette();
    const input = this.messageInput;
    const position = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, position);
    const after = input.value.slice(position);
    input.value = `${before}${emoji}${after}`;
    input.focus();
    this.saveDraft();
  }

  handleKey(event) {
    if (event.isComposing) return;
    this.searchPointer = false;
    if (event.key === 'Escape') {
      event.preventDefault();
      const isCapture = this.panel === 'capture';
      if (isCapture && !this.settings.isOpen) return void this.closePanel();
      return void this.closeTop();
    }
    if (event.target.closest?.('.recordings-player')) return;
    if (this.settings.isOpen || this.recordingsView.isOpen) {
      return void this.handleSettingsKey(event);
    }
    if (this.lightbox.isOpen) {
      const step = LIGHTBOX_KEYS[event.key];
      if (step) this.lightbox.step(step);
      return;
    }
    const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
    const isEmpty = this.messageInput.value === '';
    const isComposer = event.target === this.messageInput;
    const isUp = event.key === 'ArrowUp' && !hasModifier && !event.shiftKey;
    if (isComposer && isEmpty && isUp) {
      event.preventDefault();
      if (this.selection) {
        const ids = this.loadedThread();
        return void this.selectById(this.chosenOf(ids));
      }
      return void this.selectLast();
    }
    const isOverlay = this.menu.isOpen || this.switcher.isOpen;
    const isTyping = isEditable(event.target);
    const canStep = this.selection && !hasModifier && !isOverlay && !isTyping;
    const stepThread = canStep && THREAD_KEYS[event.key];
    if (stepThread) {
      event.preventDefault();
      return void this.stepThread(stepThread);
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const itemAction = isItem(event.target) && !hasModifier && ITEM_KEYS[key];
    if (itemAction) {
      event.preventDefault();
      return void itemAction(this, event.target, event);
    }
    const chatStep = CHAT_KEYS[event.key];
    if (event.altKey && chatStep) {
      event.preventDefault();
      return void this.moveChat(chatStep);
    }
    const isCommand = event.ctrlKey || event.metaKey;
    if (!isCommand) return void this.focusComposer(event);
    const shortcut = SHORTCUTS[event.key.toLowerCase()];
    if (!shortcut) return;
    event.preventDefault();
    shortcut(this);
  }

  handleSettingsKey(event) {
    const isCommand = event.ctrlKey || event.metaKey;
    const shortcut = isCommand && SCREEN_SHORTCUTS[event.key.toLowerCase()];
    if (!shortcut) return;
    event.preventDefault();
    shortcut(this);
  }

  focusComposer(event) {
    const isPrintable = event.key.length === 1 && event.key !== ' ';
    const isOverlay = this.switcher.isOpen || this.menu.isOpen;
    const isTyping = isEditable(document.activeElement);
    if (!isPrintable || event.altKey || isOverlay || isTyping) return;
    this.messageInput.focus();
  }

  closeTop() {
    if (this.menu.isOpen) return void this.closeMenu();
    if (dismissMenu('backdrop')) return;
    if (this.lightbox.isOpen) return void this.closeLayer('lightbox');
    if (this.switcher.isOpen) return void this.closeLayer('switcher');
    if (this.settings.isOpen) return void this.closeSettings();
    if (this.recordingsView.isOpen) {
      if (this.recordings.dismiss()) return;
      return void this.closeRecordings();
    }
    const isPaletteOpen = !this.palette.classList.contains('hidden');
    if (isPaletteOpen) return void this.closePalette();
    const isTopicOpen = !this.topicForm.classList.contains('hidden');
    if (isTopicOpen) return void this.closeDescription();
    const isSearchOpen = !this.searchBar.classList.contains('hidden');
    if (isSearchOpen) return void this.closeSearch();
    if (this.editing) return void this.cancelEdit();
    if (this.picked) return void this.closePicking();
    if (this.closeComposerMedia(true)) return;
    if (this.cancelDictation()) return;
    if (this.stopReading()) return;
    if (this.quotes.has(this.chat)) return void this.setQuote('');
    if (this.selection) return void this.closeThread();
    if (this.backTo) return void this.goBack();
    if (isItem(document.activeElement)) return void this.messageInput.focus();
    if (this.article) return void this.closeArticle();
    if (this.panel && isNarrow()) return void this.closePanel();
    this.toggleSidebar();
  }

  selectChat(id) {
    if (this.chat !== id) {
      this.closeSpeechTools();
      this.media.close();
      this.stopReading();
    }
    this.revealChat(id);
    this.closeSearch();
    this.clearFound();
    this.closeSettings();
    this.closeRecordings();
    const stage = this.callStage;
    const other = stage?.mode === 'call' && id !== stage.chat;
    if (other && !this.callHold) stage.collapse();
    this.chat = id;
    this.limit = PAGE_SIZE;
    const at = this.unreadOf(id) > 0 ? this.readAtOf(id) : Infinity;
    this.divider = { chat: id, at };
    writeSetting(CHAT_KEY, id);
    this.closeSidebar();
    this.dropPicking();
    this.dropEdit();
    this.linked = '';
    this.dropArticle();
    this.hideBack();
    this.closeMenu();
    this.closeDescription();
    this.restoreDraft();
    this.render();
    this.scrollToStart();
    if (!matchMedia(COARSE).matches) this.messageInput.focus();
  }

  scrollToStart() {
    const divider = this.messageList.querySelector('.new-divider');
    const box = this.chatMessages;
    if (divider) divider.scrollIntoView({ block: 'center' });
    else box.scrollTop = box.scrollHeight;
    this.updateJump();
  }

  selectDirect(peer) {
    const pair = pairOf(this.peerId, peer);
    this.openDirect(peer).catch((error) => this.report(error));
    this.selectChat(pair);
  }

  handleScroll() {
    this.updateJump();
    const isRead = this.unreadOf(this.chat) === 0;
    if (this.isAtBottom() && !isRead) this.scheduleRender();
  }

  updateJump() {
    const isAway = !this.isAtBottom();
    const count = this.unreadOf(this.chat);
    this.jumpBtn.classList.toggle('hidden', !isAway);
    this.jumpCount.textContent = count;
    this.jumpCount.classList.toggle('hidden', count === 0);
  }

  jumpToLatest() {
    const box = this.chatMessages;
    const behavior = scrollBehavior();
    box.scrollTo({ top: box.scrollHeight, behavior });
  }

  loadOlder() {
    const box = this.chatMessages;
    const fromBottom = box.scrollHeight - box.scrollTop;
    this.limit += PAGE_SIZE;
    this.renderMessages(false);
    box.scrollTop = box.scrollHeight - fromBottom;
  }

  isSearching() {
    return !this.searchBar.classList.contains('hidden');
  }

  toggleSearch() {
    if (this.isSearching()) return void this.closeSearch();
    this.callStage?.selectTab('chat');
    this.searchBar.classList.remove('hidden');
    this.paintSearchButton();
    this.closeThread();
    this.searchInput.focus();
  }

  closeSearch() {
    if (!this.isSearching()) return;
    this.searchBar.classList.add('hidden');
    this.paintSearchButton();
    this.searchInput.value = '';
    this.filter = '';
    this.renderMessages();
  }

  paintSearchButton() {
    const isOpen = this.isSearching();
    this.searchBtn.classList.toggle('active', isOpen);
    this.searchBtn.setAttribute('aria-pressed', String(isOpen));
    this.callStage?.paintTabs();
  }

  settleFound(item, place) {
    if (!this.isSearching()) return place;
    this.closeSearch();
    item.scrollIntoView({ block: 'center' });
    return place.anchor ? place : pointBelow(item);
  }

  markFound(item) {
    this.clearFound();
    item.classList.add('found');
    item.addEventListener('blur', () => item.classList.remove('found'), {
      once: true,
    });
  }

  clearFound() {
    for (const item of this.messageList.querySelectorAll('.found')) {
      item.classList.remove('found');
    }
  }

  openFound(id) {
    const root = threadRootOf(this.view, id, this.article);
    this.closeSearch();
    if (root) this.enterThread(root, id);
    const item = this.itemOf(id);
    if (!item) return;
    this.scrollToSelection(item);
    this.markFound(item);
    selectItem(item, false);
  }

  handleNavClick(event) {
    if (event.target.closest('.rename-input')) return;
    const action = event.target.closest('[data-action]');
    if (action) {
      const { dataset } = action;
      return void NAV_ACTIONS[dataset.action](this, dataset, action);
    }
    const item = event.target.closest('.nav-item');
    if (!item) return;
    const { peer, folder, id } = item.dataset;
    if (peer) return void this.selectDirect(peer);
    if (folder) return void this.toggleFolder(folder);
    if (id) this.selectChat(id);
  }

  addChannel(entity, input) {
    if (!input.value.trim()) return;
    const { icon, name } = parseTitle(input.value, entity);
    const id = generateUUID();
    const owner = this.peerId;
    const created = Date.now();
    createChannel(this.replica, entity, { id, name, icon, owner, created });
    input.value = '';
    this.logger.log(`Created ${entity}:`, name);
    this.selectChat(id);
  }

  addFolders() {
    const path = this.folderNameInput.value.split('/');
    const names = path.map((name) => name.trim()).filter(Boolean);
    if (names.length === 0) return;
    const { children } = this.folders.tree();
    let parent = '';
    for (const text of names) {
      const { icon, name } = parseTitle(text, 'folder');
      const siblings = children.get(parent) ?? [];
      const existing = siblings.find((folder) => folder.name === name);
      this.collapsed.delete(parent);
      if (existing) {
        parent = existing.id;
        continue;
      }
      const id = generateUUID();
      const created = Date.now();
      this.folders.create({ id, name, icon, parent, created });
      this.logger.log('Created folder:', name);
      parent = id;
    }
    this.folderNameInput.value = '';
    this.saveCollapsed();
    this.renderChannels();
  }

  openTarget() {
    const chat = this.chat;
    if (isPair(chat)) return { kind: 'contact', id: this.peerOf(chat) };
    return { kind: this.channelEntity(chat), id: chat };
  }

  navTargetOf(item) {
    const { id, peer, folder } = item.dataset;
    if (folder) return { kind: 'folder', id: folder };
    if (peer) return { kind: 'contact', id: peer };
    if (!id) return null;
    return { kind: this.channelEntity(id), id };
  }

  placeTarget(folder, target, isPlaced) {
    if (isPlaced) {
      this.folders.place(folder, target.id);
      this.collapsed.delete(folder);
      this.saveCollapsed();
    } else {
      this.folders.unplace(folder, target.id);
    }
    this.renderChannels();
  }

  addToFolder(folder) {
    const target = this.openTarget();
    if (!target.id || this.folders.has(folder, target.id)) return;
    this.placeTarget(folder, target, true);
  }

  removeFromFolder(folder, item) {
    this.folders.unplace(folder, item);
    this.renderChannels();
  }

  async deleteFolder(id) {
    const folder = this.folders.tree().folders.get(id);
    if (!folder) return;
    const isConfirmed = await askConfirm({
      title: 'Delete folder?',
      lines: [
        `${folder.name} will be deleted.`,
        'Items stay in their sections.',
      ],
      action: 'delete',
    });
    if (!isConfirmed) return;
    this.folders.remove(id);
    this.collapsed.delete(id);
    this.saveCollapsed();
    this.logger.log('Deleted folder:', folder.name);
    this.renderChannels();
  }

  startNaming(id, parent) {
    const folder = id ? this.folders.tree().folders.get(id) : null;
    const hasIcon = folder?.icon && folder.icon !== ICONS.folder;
    const named = hasIcon ? `${folder.icon} ${folder.name}` : folder?.name;
    this.naming = { id, parent, text: named ?? '', isFocused: false };
    if (parent) {
      this.collapsed.delete(parent);
      this.saveCollapsed();
    }
    this.renderChannels();
  }

  createNameInput() {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.maxLength = 256;
    input.value = this.naming.text;
    input.setAttribute('aria-label', 'Folder name');
    input.addEventListener('input', () => {
      this.naming.text = input.value;
    });
    input.addEventListener('keydown', (event) => this.handleNamingKey(event));
    input.addEventListener('blur', () => {
      if (input.isConnected) this.commitNaming();
    });
    return input;
  }

  showNaming(name) {
    name.replaceChildren(this.createNameInput());
  }

  createNamingItem() {
    const item = document.createElement('li');
    item.className = 'nav-item naming';
    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.textContent = ICONS.folder;
    const name = document.createElement('span');
    name.className = 'name';
    this.showNaming(name);
    item.append(icon, name);
    return item;
  }

  focusNaming() {
    const naming = this.naming;
    if (!naming) return;
    const input = this.folderList.querySelector('.rename-input');
    if (!input || document.activeElement === input) return;
    input.focus();
    if (!naming.isFocused) input.select();
    else input.setSelectionRange(input.value.length, input.value.length);
    naming.isFocused = true;
  }

  handleNamingKey(event) {
    if (event.isComposing) return;
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      this.commitNaming();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.cancelNaming();
    }
  }

  commitNaming() {
    const naming = this.naming;
    if (!naming) return;
    this.naming = null;
    const text = naming.text.trim();
    if (text) this.saveNaming(naming, text);
    this.renderChannels();
  }

  saveNaming({ id, parent }, text) {
    const { icon, name } = parseTitle(text, 'folder');
    if (id) return void this.folders.rename(id, name, icon);
    const created = Date.now();
    this.folders.create({ id: generateUUID(), name, icon, parent, created });
  }

  cancelNaming() {
    if (!this.naming) return;
    this.naming = null;
    this.renderChannels();
  }

  toggleNavMenu(button) {
    const row = button.closest('.nav-item');
    const target = row ? this.navTargetOf(row) : this.openTarget();
    if (!target) return;
    const isOwn = this.navMenu.isOpen && this.navMenu.target === keyOf(target);
    if (isOwn) return void this.navMenu.close();
    this.openNavMenu(row, { anchor: button }, target);
  }

  openNavMenu(item, place, target = this.navTargetOf(item)) {
    if (!target) return;
    const anchor = place.anchor ?? null;
    this.navMenu.open({
      id: keyOf(target),
      items: this.navMenuItems(target, !item),
      anchor,
      point: anchor ? null : place.point,
      label: 'Actions',
      select: (entry) => this.chooseNavItem(entry, target),
    });
  }

  navMenuItems(target, isHeader) {
    if (target.kind === 'folder') return this.folderMenuItems(target.id);
    const items = [this.folderChoices(target)];
    if (target.kind === 'contact') {
      const blocked = isBlocked(target.id);
      if (!blocked) {
        items.push({ action: 'contact-request', label: 'Request contact' });
      }
      items.push({
        action: 'contact-block',
        label: blocked ? 'Unblock contact' : 'Block contact',
      });
    }
    if (isHeader) {
      items.push({ action: 'media', label: 'Shared media' });
    }
    const label = LEAVE_LABELS[target.kind];
    if (label && target.id !== GENERAL) items.push({ action: 'leave', label });
    return items;
  }

  folderChoices(target) {
    const { folders, children } = this.folders.tree();
    if (folders.size === 0) {
      const reason = 'Create a folder first';
      return {
        action: 'none',
        label: 'Add to folder…',
        disabled: true,
        reason,
      };
    }
    const items = [];
    const walk = (parent, path) => {
      for (const folder of children.get(parent) ?? []) {
        const label = [...path, folder.name].join(' / ');
        const checked = this.folders.has(folder.id, target.id);
        const kind = 'checkbox';
        items.push({
          kind,
          action: 'toggle-folder',
          folder: folder.id,
          label,
          checked,
        });
        walk(folder.id, [...path, folder.name]);
      }
    };
    walk('', []);
    return { kind: 'group', label: 'Add to folder', items };
  }

  folderMenuItems(id) {
    const target = this.openTarget();
    const isPlaced = !target.id || this.folders.has(id, target.id);
    const reason = target.id ? 'Already in this folder' : '';
    return [
      {
        action: 'folder-add',
        label: 'Add the open chat',
        disabled: isPlaced,
        reason,
      },
      { action: 'folder-new', label: 'New subfolder' },
      { action: 'folder-rename', label: 'Rename' },
      { kind: 'separator' },
      { action: 'folder-delete', label: 'Delete folder' },
    ];
  }

  chooseNavItem(entry, target) {
    const run = NAV_MENU_ACTIONS[entry.action];
    if (!run) return;
    if (entry.kind === 'checkbox') return void run(this, entry, target);
    const modal = ['media', 'contact-request'].includes(entry.action);
    const perform = () => run(this, entry, target);
    queueMicrotask(() => (modal ? this.afterPop(perform) : perform()));
  }

  handleNavContext(event) {
    const item = event.target.closest('.nav-item');
    if (!item || event.target.closest('.rename-input')) return;
    event.preventDefault();
    if (this.navMenu.isOpen) return;
    this.openNavMenu(item, { point: { x: event.clientX, y: event.clientY } });
  }

  startNavPress(event) {
    const item = event.target.closest('.nav-item');
    if (!item || event.target.closest('button, input')) return;
    this.navPress.start(event, item, false);
  }

  hideTarget(target) {
    const rule = HIDING[target.kind];
    if (!rule || target.id === GENERAL) return;
    const chat =
      target.kind === 'contact' ? pairOf(this.peerId, target.id) : target.id;
    const name = this.chatName(chat);
    if (!this.hidden.hide(rule.kind, target.id)) return;
    this.logger.log(rule.text(name));
    if (this.chat === chat) this.selectChat(GENERAL);
    else this.render();
    this.showUndo(rule.text(name), () => {
      this.hidden.restore(rule.kind, target.id);
      this.render();
    });
  }

  showUndo(text, undo) {
    this.undo = undo;
    this.undoText.textContent = text;
    this.undoToast.classList.remove('hidden');
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => this.hideUndo(), UNDO_MS);
  }

  hideUndo() {
    clearTimeout(this.undoTimer);
    this.undoTimer = null;
    this.undo = null;
    this.undoToast.classList.add('hidden');
  }

  runUndo() {
    const undo = this.undo;
    this.hideUndo();
    undo?.();
  }

  toggleFolder(id) {
    if (this.collapsed.has(id)) this.collapsed.delete(id);
    else this.collapsed.add(id);
    this.saveCollapsed();
    this.renderChannels();
  }

  saveCollapsed() {
    const ids = Array.from(this.collapsed).join(',');
    writeSetting(COLLAPSED_KEY, ids);
  }

  canDescribe() {
    if (isPair(this.chat)) return false;
    const channel = this.replica.get(this.chat);
    if (!channel) return false;
    return !channel.owner || channel.owner === this.peerId;
  }

  editDescription() {
    if (this.article || !this.canDescribe()) return;
    const { description = '' } = this.replica.get(this.chat);
    this.topicInput.value = description;
    this.chatInfo.classList.add('hidden');
    this.topicForm.classList.remove('hidden');
    this.topicInput.focus();
  }

  saveDescription() {
    const description = this.topicInput.value.trim();
    if (this.canDescribe()) {
      const entity = this.channelEntity();
      describe(this.replica, entity, this.chat, description);
    }
    this.closeDescription();
  }

  closeDescription() {
    this.topicForm.classList.add('hidden');
    this.chatInfo.classList.remove('hidden');
  }

  syncUsername() {
    const username = this.usernameInput.value.trim();
    if (!username || username === this.username) return;
    this.username = username;
    writeSetting(NICK_KEY, username);
    this.saveAuthor();
    this.announce();
    this.scheduleRender();
    this.updateInterface();
    if (this.syncTimeout) clearTimeout(this.syncTimeout);
    this.syncTimeout = setTimeout(() => {
      const { username } = this;
      this.api?.chat
        .username({ username })
        .catch((error) => this.report(error));
      this.logger.log('Username auto-synced:', username);
    }, this.config.syncTimeout);
  }

  showUsername(username) {
    this.username = username;
    this.usernameInput.value = username;
    writeSetting(NICK_KEY, username);
    this.announce();
    this.scheduleRender();
    this.updateInterface();
    this.logger.log('Username updated from other tab:', username);
  }

  announce() {
    this.mesh
      .announce()
      .then((list) => this.mesh.update(list))
      .catch((error) => this.logger.log('Announce failed:', error.message));
  }

  hasNick() {
    this.syncUsername();
    if (this.username) return true;
    this.showNotification('Please enter your nick', 'warning');
    this.openSettings('profile');
    this.afterPop(() => this.usernameInput.focus());
    return false;
  }

  isPostMode() {
    return !this.article && this.channelEntity() === 'feed';
  }

  isSendKey(event) {
    if (!this.isPostMode()) return !event.shiftKey;
    return event.ctrlKey || event.metaKey;
  }

  saveDraft() {
    const text = this.messageInput.value;
    this.trackNoteText(text);
    if (text) this.drafts.set(this.chat, text);
    else this.drafts.delete(this.chat);
    writeMap(DRAFTS_KEY, this.drafts);
    const previous = this.mentionDrafts.get(this.chat);
    if (previous) {
      const tags = mentionTags(text);
      const retained = previous.filter(([tag]) => tags.has(tag));
      if (retained.length > 0) this.mentionDrafts.set(this.chat, retained);
      else this.mentionDrafts.delete(this.chat);
      writeMap(MENTION_DRAFTS_KEY, this.mentionDrafts);
    }
    resizeInput(this.messageInput);
  }

  restoreDraft() {
    this.messageInput.value = this.drafts.get(this.chat) ?? '';
    resizeInput(this.messageInput);
    this.renderPending();
  }

  pendingOf(key) {
    return this.pending.get(key) ?? [];
  }

  trackNoteText(text) {
    const before = this.drafts.get(this.chat) ?? '';
    if (before === text) return;
    const notes = this.pendingOf(this.chat)
      .map((file) => this.noteInfo.get(file))
      .filter((note) => note?.insertion);
    if (notes.length === 0) return;
    let start = 0;
    let oldEnd = before.length;
    let newEnd = text.length;
    while (start < oldEnd && start < newEnd && before[start] === text[start]) {
      start++;
    }
    while (
      oldEnd > start &&
      newEnd > start &&
      before[oldEnd - 1] === text[newEnd - 1]
    ) {
      oldEnd--;
      newEnd--;
    }
    for (const note of notes) {
      const insertion = note.insertion;
      if (oldEnd <= insertion.start) {
        insertion.start += newEnd - oldEnd;
      } else if (start < insertion.start + insertion.text.length) {
        note.insertion = null;
        note.textEdited = true;
      }
    }
  }

  mentionTargets(text, selected) {
    if (!text.includes('#')) return '[]';
    return resolveMentions(text, this.listContacts(), selected);
  }

  writePost(feed, text, files, targets = this.mentionTargets(text)) {
    const lines = text.split('\n');
    const id = generateUUID();
    this.attachFiles(this.replica, feed, id, files);
    const author = this.peerId;
    const nick = this.username;
    const title = lines[0].trim() || files[0].name;
    const content = lines.slice(1).join('\n').trim();
    const timestamp = Date.now();
    const post = {
      id,
      feed,
      author,
      nick,
      title,
      content,
      timestamp,
      mentions: targets,
    };
    createPost(this.replica, post);
    return id;
  }

  writeMessage(
    chat,
    content,
    replyTo,
    files,
    quote = '',
    targets = this.mentionTargets(content),
  ) {
    const replica = this.replicaOf(chat);
    const id = generateUUID();
    this.attachFiles(replica, chat, id, files);
    const author = this.peerId;
    const nick = this.username;
    const timestamp = Date.now();
    const message = {
      id,
      chat,
      author,
      nick,
      content,
      timestamp,
      replyTo,
      mentions: targets,
    };
    if (quote) message.quote = quote;
    createMessage(replica, message);
    return id;
  }

  attachFiles(replica, chat, message, files) {
    const author = this.peerId;
    const created = Date.now();
    for (const file of files) {
      const id = generateUUID();
      attachFile(replica, { ...file, id, chat, message, author, created });
    }
  }

  addFiles(files, chat = this.chat) {
    const pending = this.pendingOf(chat).slice();
    for (const file of files) {
      const isAllowed = file.size > 0 && file.size <= MAX_FILE_SIZE;
      if (isAllowed) {
        pending.push(file);
        continue;
      }
      const text = `${file.name}: files from 1 byte to ${MAX_FILE_MB} MB`;
      this.showNotification(text, 'warning');
    }
    this.pending.set(chat, pending);
    if (chat !== this.chat) return;
    this.renderPending();
    this.messageInput.focus();
  }

  removeFile(index) {
    const pending = this.pendingOf(this.chat);
    const file = pending[index];
    if (!file) return;
    const note = this.noteInfo.get(file);
    if (note) {
      note.controller?.abort();
      this.removeNoteText(note);
    }
    this.pending.set(this.chat, pending.toSpliced(index, 1));
    this.renderPending();
  }

  renderPending() {
    stopTranscription(this.pendingList);
    this.media.forget(this.pendingList);
    this.noteViews = new WeakMap();
    const files = this.pendingOf(this.chat);
    const items = files.map((file, index) => {
      const note = this.noteInfo.get(file);
      if (note?.data.presentation === 'voice') {
        return this.createPendingVoice(file, index, note);
      }
      const template = this.pendingFileTemplate;
      const element = cloneTemplate(template, '.pending-file');
      element.title = file.name;
      element.querySelector('.file-name').textContent = file.name;
      element.querySelector('.file-size').textContent = formatSize(file.size);
      const remove = element.querySelector('.remove-file');
      remove.dataset.index = index;
      const transcript = this.transcriptOf(file, () => file);
      if (!transcript) return element;
      remove.before(transcript.toggle);
      return withTranscript(element, transcript.output);
    });
    this.pendingList.replaceChildren(...items);
    this.pendingList.classList.toggle('hidden', items.length === 0);
  }

  createPendingVoice(file, index, note) {
    const box = element('div', 'pending-voice');
    const tools = element('div', 'pending-voice-tools');
    const asText = note.mode === 'text';
    const format = button('', () => {
      this.switchNoteFormat(note, asText ? 'audio' : 'text');
    });
    format.classList.add('pending-voice-format');
    format.setAttribute('aria-label', 'Send voice recording as text');
    format.setAttribute('aria-pressed', String(asText));
    format.title = asText ? 'Switch to audio' : 'Switch to text';
    const audioLabel = element('span', asText ? '' : 'current', 'Audio');
    const textLabel = element('span', asText ? 'current' : '', 'Text');
    format.append(audioLabel, element('span', '', '/'), textLabel);
    const remove = button('×');
    remove.classList.add('remove-file');
    remove.dataset.index = index;
    remove.title = 'Remove voice recording';
    remove.setAttribute('aria-label', remove.title);
    tools.append(format, remove);
    const status = element('span', 'pending-voice-status muted');
    status.setAttribute('role', 'status');
    status.tabIndex = -1;
    let picker;
    const paint = () => {
      format.hidden = !note.transcript;
      status.textContent = note.status;
      if (note.retryLanguage && !picker && canTranscribe()) {
        picker = transcriptLanguagePicker((language) => {
          if (!this.prepareTranscription()) return;
          status.focus({ preventScroll: true });
          this.retryVoiceTranscript(file, note, language);
        });
        box.append(picker);
      }
      if (picker) picker.hidden = !note.retryLanguage;
    };
    const audio = { name: file.name, mime: file.type, ...note.data };
    if (note.mode === 'audio') {
      box.append(this.media.create(audio, () => file));
    } else {
      box.append(element('span', 'pending-voice-text', 'Transcript in draft'));
    }
    box.append(tools, status);
    this.noteViews.set(file, paint);
    paint();
    return box;
  }

  async finishVoiceTranscript(file, note, transcription) {
    Object.assign(note, await transcription);
    note.controller = null;
    this.noteViews.get(file)?.();
  }

  retryVoiceTranscript(file, note, language) {
    stopTranscription();
    const controller = new AbortController();
    const { signal } = controller;
    note.controller = controller;
    note.retryLanguage = false;
    note.status = 'Transcribing…';
    this.settings.appearance.set('dictationLanguage', language);
    this.noteViews.get(file)?.();
    const transcription = transcribe(file, { language, signal }).then(
      transcriptResult,
      transcriptFailure,
    );
    this.finishVoiceTranscript(file, note, transcription);
  }

  switchNoteFormat(note, mode) {
    if (note.mode === mode || !note.transcript) return;
    const input = this.messageInput;
    if (mode === 'audio') {
      this.removeNoteText(note);
    } else if (!note.textEdited) {
      const { value } = input;
      const start = value.length;
      const separator = value && !value.endsWith('\n') ? '\n' : '';
      const text = separator + note.transcript;
      if (start + text.length > input.maxLength) {
        this.showNotification(
          'The transcript cannot fit in this draft',
          'warning',
        );
        return;
      }
      input.setRangeText(text, start, start, 'end');
      this.saveDraft();
      note.insertion = { start, text };
    }
    note.mode = mode;
    this.renderPending();
    if (mode === 'text') input.focus();
  }

  removeNoteText(note) {
    if (!note.insertion) return;
    const { start, text } = note.insertion;
    note.insertion = null;
    const input = this.messageInput;
    const end = start + text.length;
    if (input.value.slice(start, end) !== text) {
      note.textEdited = true;
      return;
    }
    input.setRangeText('', start, end, 'preserve');
    this.saveDraft();
  }

  submit() {
    this.sendMessage().catch((error) => this.report(error));
  }

  async sendMessage() {
    const content = this.messageInput.value.trim();
    const { chat, selection } = this;
    const pending = this.pendingOf(chat);
    const media = pending.filter(
      (file) => this.noteInfo.get(file)?.mode !== 'text',
    );
    const isEmpty = content === '' && media.length === 0;
    if (isEmpty || !this.hasNick() || this.contactState(chat)) return;
    const isPostMode = this.isPostMode();
    const replyTo = this.targetId() || this.article;
    const quote = this.fragments.get(chat) ?? '';
    const selected = new Map(this.mentionDrafts.get(chat));
    const targets = this.mentionTargets(content, selected);
    const isInside = this.threadItems().includes(replyTo);
    const isEnding = selection?.cleared ?? false;
    this.threadTarget = '';
    this.messageInput.value = '';
    this.pending.delete(chat);
    for (const file of pending) this.noteInfo.get(file)?.controller?.abort();
    this.quotes.delete(chat);
    this.fragments.delete(chat);
    this.saveDraft();
    this.renderPending();
    this.renderComposer();
    const files = await Promise.all(
      media.map(async (file) => {
        const attachment = await storeFile(file);
        return { ...attachment, ...this.noteInfo.get(file)?.data };
      }),
    );
    const id = isPostMode
      ? this.writePost(chat, content, files, targets)
      : this.writeMessage(chat, content, replyTo, files, quote, targets);
    if (selection && selection === this.selection) {
      if (isEnding && selection.cleared) this.closeThread();
      else if (isInside) selection.chosen = id;
    }
    this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
    const names = files.map((file) => file.name).join(', ');
    await this.reportDelivery(content || names);
  }

  async reportDelivery(content) {
    const uplink = this.uplinkOf(this.chat);
    const isSaved = uplink ? await uplink.flush() : false;
    if (isPair(this.chat)) return void this.reportDirect(content, isSaved);
    if (isSaved && this.connected) {
      this.logger.log('Sent message:', content);
    } else if (this.mesh.linked > 0) {
      this.logger.log('Sent to peers, queued for the server:', content);
      this.showNotification('Sent to peers, queued for the server');
    } else {
      this.logger.log('Message queued (offline):', content);
      this.showNotification('Message queued - will send when online');
    }
  }

  reportDirect(content, isSaved) {
    const peer = this.peerOf(this.chat);
    const isLinked = this.mesh.links.get(peer)?.connected === true;
    if (isLinked) return void this.logger.log('Sent over WebRTC:', content);
    const where = isSaved ? 'saved locally' : 'queued in this tab';
    this.logger.log(`Direct message ${where}, waiting for peer:`, content);
    this.showNotification('Direct message waits until the peer is reachable');
  }

  recordOf(id) {
    const record = this.replicaOf(this.chat).get(id);
    return record ? { id, ...record } : null;
  }

  toggleReaction(id, reaction) {
    const { chat } = this;
    const replica = this.replicaOf(chat);
    if (!replica.get(id)) return;
    const author = this.peerId;
    const key = `${id}/${author}/${reaction}`;
    const active = replica.get(key)?.active !== true;
    setReaction(replica, { chat, message: id, author, reaction, active });
    const verb = active ? 'Added' : 'Removed';
    this.logger.log(`${verb} reaction:`, reaction, 'to message:', id);
  }

  copyText(id) {
    const record = this.recordOf(id);
    const parts = [record?.title, record?.content].filter(Boolean);
    this.writeClipboard(parts.join('\n'), 'Copied to clipboard');
  }

  readMessage(id) {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const text = [record.title, plainOf(videoContent(record))];
    this.readAloud(text.filter(Boolean).join('\n'), id);
  }

  paintReading(id, control) {
    const button =
      control ??
      (id ? this.itemOf(id)?.querySelector('.read-aloud') : this.speechOutput);
    if (!button) return;
    const active = this.reading?.id === id;
    const pressed = String(active);
    if (button.getAttribute('aria-pressed') === pressed) return;
    button.setAttribute('aria-pressed', pressed);
    button.replaceChildren(createIcon(active ? 'stop' : 'speaker'));
    const label = active ? 'Stop reading' : 'Read aloud';
    button.title = id ? `${label} (L)` : label;
  }

  finishReading(reading) {
    if (this.reading !== reading) return;
    this.reading = null;
    this.paintReading(reading.id);
  }

  stopReading() {
    const reading = this.reading;
    if (!reading) return false;
    reading.controller.abort();
    this.finishReading(reading);
    return true;
  }

  async readAloud(text, id = '') {
    if (!canSpeak()) return;
    const isCurrent = this.reading?.id === id;
    if (isCurrent) return void this.stopReading();
    const value = text.trim();
    if (!value) return;
    this.stopReading();
    const controller = new AbortController();
    const reading = { id, controller };
    this.reading = reading;
    this.paintReading(id);
    const { signal } = controller;
    try {
      await speak(
        value,
        this.settings.appearance.settings.speechLanguage,
        signal,
      );
    } catch (error) {
      if (!signal.aborted) {
        this.showNotification(speechMessage(error), 'warning');
      }
    } finally {
      this.finishReading(reading);
    }
  }

  transcriptOf(file, load) {
    if (!isSpeechMedia(file) || !canTranscribe()) return null;
    const toggle = button('');
    toggle.classList.add('speech-tool');
    toggle.append(createIcon('transcript'));
    const output = element('div', 'speech-transcript');
    bindTranscript(toggle, output, {
      name: file.name,
      load,
      language: () => this.settings.appearance.settings.dictationLanguage,
      setLanguage: (value) => {
        this.settings.appearance.set('dictationLanguage', value);
      },
      prepare: () => this.prepareTranscription(),
    });
    return { toggle, output };
  }

  prepareTranscription() {
    if (this.composerMedia.firstElementChild) {
      this.showNotification('Finish or cancel the recording first');
      return false;
    }
    this.cancelDictation();
    return true;
  }

  openComposerMedia(open) {
    const host = this.composerMedia;
    const active = host.firstElementChild;
    if (active) return void active.focus({ preventScroll: true });
    this.cancelDictation();
    stopTranscription();
    this.media.close();
    this.stopReading();
    this.closeComposerMedia = open(host);
  }

  paintDictation(status = '') {
    const listening = Boolean(this.dictation);
    this.speechInput.setAttribute('aria-pressed', String(listening));
    this.speechInput.title = listening ? 'Stop dictation' : 'Start dictation';
    this.speechInput.replaceChildren(
      createIcon(listening ? 'stop' : 'transcript'),
    );
    this.dictationStatus.textContent = status;
  }

  cancelDictation() {
    if (!this.dictation) return false;
    this.dictation.controller.abort();
    this.dictation = null;
    this.paintDictation();
    return true;
  }

  closeSpeechTools() {
    this.closeComposerMedia();
    this.cancelDictation();
    stopTranscription();
  }

  async dictate() {
    if (this.dictation) {
      this.dictation.stop();
      this.dictationStatus.textContent = 'Finishing dictation…';
      return;
    }
    if (this.contactState(this.chat)) return;
    const recording = this.composerMedia.firstElementChild;
    if (recording) return void recording.focus({ preventScroll: true });
    stopTranscription();
    this.media.close();
    this.stopReading();
    const controller = new AbortController();
    const { signal } = controller;
    const { dictationLanguage } = this.settings.appearance.settings;
    const language = dictationLanguage || defaultLanguage();
    const { result, stop } = recognize({ language, signal });
    const session = { controller, stop };
    this.dictation = session;
    this.paintDictation('Listening…');
    try {
      const text = await result;
      if (this.dictation !== session) return;
      if (text) {
        this.insertDictation(text);
      } else {
        this.showNotification(
          'The recognizer could not turn your dictation into text',
        );
      }
    } catch (error) {
      if (!signal.aborted) {
        this.showNotification(speechMessage(error), 'warning');
      }
    } finally {
      if (this.dictation === session) {
        this.dictation = null;
        this.paintDictation();
      }
    }
  }

  insertDictation(text) {
    const input = this.messageInput;
    const { value, selectionStart: start, selectionEnd: end } = input;
    const prefix = /\S/.test(value[start - 1] ?? '') ? ' ' : '';
    const suffix = /\S/.test(value[end] ?? '') ? ' ' : '';
    const replacement = `${prefix}${text}${suffix}`;
    if (value.length - (end - start) + replacement.length > input.maxLength) {
      this.showNotification(
        'The dictation cannot fit in this draft',
        'warning',
      );
      return;
    }
    input.setRangeText(replacement, start, end, 'end');
    this.saveDraft();
    input.focus();
  }

  downloadFile(id) {
    this.exportFile(id).catch((error) => this.report(error));
  }

  async attachRecording(read) {
    const chat = this.chat;
    try {
      const file = await read();
      if (file.size > MAX_FILE_SIZE) {
        const size = `This file exceeds ${MAX_FILE_MB} MB.`;
        const tip = 'Set a size limit in Edit to attach a smaller copy.';
        const message = `${size} ${tip}`;
        this.showNotification(message, 'warning');
        return;
      }
      if (chat === this.chat) this.closeRecordings();
      this.afterPop(() => this.addFiles([file], chat));
    } catch (error) {
      this.showNotification(error.message, 'warning');
    }
  }

  async saveIncomingVideo(id) {
    const record = this.recordOf(id);
    if (!record || !isVideoFile(record)) return;
    this.videoSaves ??= new Set();
    const saving = this.videoSaves;
    if (saving.has(id)) return;
    saving.add(id);
    try {
      const blob = await this.loadFile(record);
      if (!blob) {
        throw new Error('The video is not available yet. Try again shortly.');
      }
      const file = new File([blob], record.name, { type: record.mime });
      const signal = new AbortController().signal;
      const chat = record.chat;
      await importVideo(file, signal, { chat, chatName: this.chatName(chat) });
      this.refreshRecordings();
      this.showNotification('Video saved to Recordings');
    } catch (error) {
      this.showNotification(error.message, 'warning');
    } finally {
      saving.delete(id);
    }
  }

  async exportFile(id) {
    const file = this.recordOf(id);
    if (!file) return;
    const blob = await this.loadFile(file);
    if (!blob) {
      const source = isPair(file.chat) ? 'peer' : 'server';
      const text = `File is not available yet, waiting for the ${source}`;
      return void this.showNotification(text, 'warning');
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS);
    this.logger.log('Saved file:', file.name);
  }

  async loadFile(file) {
    const local = await readFile(file);
    if (local) return local;
    const isServed = !isPair(file.chat) && this.connected;
    if (!isServed) return null;
    const { checksum } = file;
    const { download } = this.api.files;
    const call = (id) => download({ id, checksum });
    const blob = await readBlob(this.metacom, call).catch(() => null);
    if (!blob) return null;
    await saveFile(file, blob);
    return blob;
  }

  videoDestinations() {
    if (!this.hasNick()) return null;
    const destinations = this.switchEntries()
      .filter(
        ({ hidden, peer }) =>
          !hidden && (!peer || !this.contactState(pairOf(this.peerId, peer))),
      )
      .map((entry) => ({
        id: entry.peer ? pairOf(this.peerId, entry.peer) : entry.id,
        label: entry.label,
      }));
    return { destinations, current: this.chat };
  }

  postVideo(chat, url, title, details) {
    if (this.contactState(chat) || (isPair(chat) && !this.peerOf(chat))) {
      throw new Error('This contact cannot receive video posts.');
    }
    const video = new URL(url).hash.slice(1);
    if (!readShare(`#${video}`)) throw new Error('The video link is invalid.');
    const content = [details.description, `[Watch video](${url})`]
      .filter(Boolean)
      .join('\n\n');
    const record = {
      id: generateUUID(),
      author: this.peerId,
      nick: this.username,
      title,
      content,
      timestamp: Date.now(),
      video,
      videoTitle: title,
      videoPoster: details.poster,
      videoDuration: details.duration,
    };
    if (this.channelEntity(chat) === 'feed') {
      createPost(this.replica, { ...record, feed: chat });
    } else {
      createMessage(this.replicaOf(chat), { ...record, chat });
    }
    this.uplinkOf(chat)
      ?.flush()
      .catch((error) => this.report(error));
    this.scheduleRender();
  }

  replyAtTime(id, at) {
    const record = this.recordOf(id);
    if (!record?.video || isDeleted(record) || !Number.isFinite(at) || at < 0) {
      return;
    }
    const url = videoUrlOf(record.video, {
      time: at,
      chat: this.chat,
      message: id,
    });
    if (!url) return;
    if (isPost(record) && this.article !== id) this.openArticle(id);
    if (!isPost(record)) this.startReply(id);
    const stamp = `[${timeText(at * 1000)}](${url})`;
    const input = this.messageInput;
    input.value = input.value ? `${input.value} ${stamp} ` : `${stamp} `;
    this.saveDraft();
    input.focus();
  }

  openCollections() {
    openCollection('Collections', (body, close) => {
      for (const key of COLLECTION_COMMANDS) {
        const command = COMMANDS[key];
        body.append(
          button(command.label, () => {
            close();
            command.run(this);
          }),
        );
      }
    });
  }

  openInvite() {
    const url = inviteUrl(this.peerId);
    openCollection('Invite contact', (body, close) => {
      const input = element('input');
      input.value = url;
      input.readOnly = true;
      input.setAttribute('aria-label', 'Contact link');
      body.append(
        input,
        button('Copy link', () => {
          this.writeClipboard(url, 'Contact link copied');
          close();
        }),
      );
    });
  }

  offerContact(peer) {
    if (!isContactPeer(peer) || peer === this.peerId) return;
    const chat = pairOf(this.peerId, peer);
    this.selectDirect(peer);
    if (this.contactState(chat)) return;
    const nick = this.nickMap().get(peer) ?? shortId(peer);
    openCollection('Request contact', (body, close) => {
      const alias = element('input');
      alias.setAttribute('aria-label', 'Your nickname');
      alias.placeholder = 'Your nickname';
      alias.maxLength = 32;
      body.append(element('p', '', `Send a contact request to ${nick}?`));
      if (!this.username) body.append(alias);
      body.append(
        button('Send request', () => {
          if (!this.username) {
            if (!alias.value.trim()) return void alias.focus();
            this.usernameInput.value = alias.value;
            this.syncUsername();
          }
          this.updateContactRequest('requested');
          close();
        }),
      );
    });
  }

  contactState(chat) {
    const peer = this.peerOf(chat);
    if (!peer) return '';
    if (isBlocked(peer)) return 'blocked';
    const replica = this.directs.get(chat)?.replica;
    return replica ? requestState(replica, chat, this.peerId, peer) : '';
  }

  updateContactRequest(state) {
    const { chat, peerId, username } = this;
    if (!this.peerOf(chat) || !this.hasNick()) return;
    setRequest(this.replicaOf(chat), chat, peerId, state, username);
    this.uplinkOf(chat)
      ?.flush()
      .catch((error) => this.report(error));
    this.render();
  }

  toggleBlock(peer) {
    const blocked = !isBlocked(peer);
    setBlocked(peer, blocked);
    if (blocked && this.peerOf(this.chat) === peer) this.media.close();
    this.scheduleRender();
  }

  paintContactRequest() {
    const state = this.contactState(this.chat);
    this.composer.classList.toggle('hidden', Boolean(state));
    this.requestBar.classList.toggle('hidden', !state);
    const key = `${this.chat}/${state}`;
    if (key === this.requestPaint) return;
    if (state) this.closeSpeechTools();
    this.requestPaint = key;
    const peer = this.peerOf(this.chat);
    const text = {
      incoming: 'This contact wants to start a conversation.',
      outgoing: 'Waiting for this contact to accept your request.',
      declined: 'The contact request was declined.',
      blocked: 'You blocked this contact.',
    };
    this.requestBar.replaceChildren(element('p', '', text[state]));
    if (state === 'incoming') {
      this.requestBar.append(
        button('Accept', () => this.updateContactRequest('accepted')),
        button('Decline', () => this.updateContactRequest('declined')),
        button('Block', () => {
          this.updateContactRequest('declined');
          this.toggleBlock(peer);
        }),
      );
    }
    if (state === 'blocked') {
      this.requestBar.append(button('Unblock', () => this.toggleBlock(peer)));
    }
  }

  pickMention() {
    const input = this.messageInput;
    const { selectionStart, selectionEnd } = input;
    const { chat } = this;
    chooseMention(this.listContacts(), (tag, peer) => {
      if (this.chat !== chat) return;
      const selected = new Map(this.mentionDrafts.get(chat));
      selected.set(tag.toLowerCase(), peer);
      this.mentionDrafts.set(chat, [...selected]);
      const previous = input.value[selectionStart - 1] ?? '';
      const prefix = /[\p{L}\p{M}\p{N}_#-]/u.test(previous) ? ' ' : '';
      input.setRangeText(
        `${prefix}${tag} `,
        selectionStart,
        selectionEnd,
        'end',
      );
      this.saveDraft();
      input.focus();
    });
  }

  openNote(kind) {
    if (this.contactState(this.chat)) return;
    const { chat } = this;
    const accept = (file, data, transcription, controller) => {
      const note = {
        data,
        controller,
        mode: 'audio',
        transcript: '',
        status: '',
        retryLanguage: false,
      };
      if (transcription) note.status = 'Transcribing…';
      this.noteInfo.set(file, note);
      this.addFiles([file], chat);
      if (transcription) this.finishVoiceTranscript(file, note, transcription);
    };
    const trigger = kind === 'voice' ? this.voiceBtn : this.videoNoteBtn;
    const combined = kind === 'voice' && canRecognizeTrack();
    const { dictationLanguage } = this.settings.appearance.settings;
    const language = combined ? dictationLanguage : undefined;
    const notice = (message) => this.showNotification(message, 'warning');
    const options = { accept, trigger, language, notice };
    this.openComposerMedia((host) => captureNote(host, kind, options));
  }

  saveMessage(id) {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const files = this.view.attachments.get(id);
    const saved = saveRecord(this.chat, record, files);
    this.showNotification(
      saved ? 'Saved to Saved Messages' : 'Removed from Saved Messages',
    );
  }

  followMessage(id) {
    const follow = this.collections.follow(this.chat, id);
    this.showNotification(follow ? 'Following thread' : 'Unfollowed thread');
  }

  togglePin(id) {
    const record = this.recordOf(id);
    if (!record) return;
    pin(this.replicaOf(this.chat), record, record.pinned !== true);
  }

  async writeClipboard(text, notice) {
    try {
      await navigator.clipboard.writeText(text);
      this.showNotification(notice);
    } catch (error) {
      this.report(error);
    }
  }

  shareMessage(id) {
    const url = messageUrl(this.chat, id);
    this.writeClipboard(url, 'Link copied');
  }

  findRecord(id) {
    const record = this.replica.get(id);
    if (record) return { id, ...record };
    for (const { replica } of this.directs.values()) {
      const direct = replica.get(id);
      if (direct) return { id, ...direct };
    }
    return null;
  }

  openOrigin(id) {
    const original = this.recordOf(id)?.forwarded ?? '';
    const record = original ? this.findRecord(original) : null;
    const chat = record?.chat;
    if (!chat || isDeleted(record)) {
      const text = 'The original message is not available';
      return void this.showNotification(text, 'warning');
    }
    this.openLink({ chat, message: original });
  }

  handleWorkerMessage(data) {
    if (data?.type !== 'xxii:open') return;
    const { chat, message } = data;
    if (typeof chat !== 'string' || typeof message !== 'string') return;
    this.closeSettings();
    this.closeRecordings();
    this.openLink({ chat, message });
  }

  openLink({ chat, message, at = null }) {
    const peer = this.peerOf(chat);
    if (isPair(chat) && !peer) {
      const text = 'This link points to a direct chat of other people';
      return void this.showNotification(text, 'warning');
    }
    if (peer && chat !== this.chat) this.selectDirect(peer);
    else if (chat !== this.chat) this.selectChat(chat);
    this.linked = message;
    this.linkTime = at;
    this.revealLinked();
  }

  revealLinked() {
    const id = this.linked;
    if (!id || !this.view?.records.has(id)) return;
    const at = this.linkTime;
    this.linked = '';
    this.linkTime = null;
    queueMicrotask(() => {
      this.revealMessage(id);
      if (at !== null) this.replyAtTime(id, at);
    });
  }

  ownRecords(ids) {
    const records = [];
    for (const id of ids) {
      const record = this.recordOf(id);
      const isOwn = record?.author === this.peerId;
      const isMessage = isOwn && !isPost(record) && !isDeleted(record);
      if (isMessage) records.push(record);
    }
    return records;
  }

  deleteMessages(ids) {
    const records = this.ownRecords(ids);
    if (records.length === 0) return false;
    const count = plural(records.length, 'message', 'messages');
    const question = records.length === 1 ? 'this message' : count;
    if (!window.confirm(`Delete ${question}?`)) return false;
    const replica = this.replicaOf(this.chat);
    const deleted = Date.now();
    const target = this.targetId();
    for (const record of records) {
      deleteMessage(replica, record, deleted);
      if (record.id === this.editing) this.dropEdit();
      if (record.id === target) this.setQuote('');
    }
    this.logger.log('Deleted:', count);
    return true;
  }

  editableRecord(id) {
    const record = this.recordOf(id);
    if (record?.author !== this.peerId || isDeleted(record)) return null;
    return record;
  }

  startEdit(id) {
    const record = this.editableRecord(id);
    if (!record || !this.itemOf(id)) return;
    if (isPost(record) && this.article !== id) {
      this.afterPop(() => {
        this.openArticle(id);
        this.startEdit(id);
      });
      return;
    }
    const input = this.editInput;
    if (this.editing === id) return void input.focus();
    this.dropEdit();
    this.editing = id;
    const post = isPost(record);
    input.maxLength = post ? MAX_LENGTH + 1 + TEXT_LENGTH : MAX_LENGTH;
    input.value = post ? `${record.title}\n${record.content}` : record.content;
    this.placeEditor();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  placeEditor() {
    const row = this.itemOf(this.editing);
    const line = row?.querySelector('.line, .post-text');
    if (!line || row.classList.contains('deleted')) return void this.dropEdit();
    this.editForm.closest(ITEMS)?.classList.remove('editing');
    row.classList.add('editing');
    if (this.editForm.parentElement !== line) line.append(this.editForm);
    resizeInput(this.editInput);
  }

  cancelEdit() {
    const id = this.editing;
    if (!id) return;
    this.dropEdit();
    this.selectById(id, false);
  }

  dropEdit() {
    if (!this.editing) return;
    this.editForm.closest(ITEMS)?.classList.remove('editing');
    this.editForm.remove();
    this.editing = '';
  }

  saveEdit() {
    const id = this.editing;
    const record = this.editableRecord(id);
    if (!record) return void this.cancelEdit();
    const content = this.editInput.value.trim();
    if (isPost(record)) return void this.savePostEdit(record, content);
    const hasFiles = (this.view?.attachments.get(id) ?? []).length > 0;
    if (content === '' && !hasFiles) {
      const text = 'A message needs text or files, use Delete to remove it';
      return void this.showNotification(text, 'warning');
    }
    this.cancelEdit();
    if (content === record.content) return;
    const replica = this.replicaOf(this.chat);
    const mentions = this.mentionTargets(
      content,
      readMentionTargets(record.mentions) ?? undefined,
    );
    editMessage(replica, id, { content, edited: Date.now(), mentions });
    this.logger.log('Edited message:', content);
  }

  savePostEdit(record, text) {
    const [line, ...body] = text.split('\n');
    const title = line.trim();
    const content = body.join('\n').trim();
    if (!title || title.length > MAX_LENGTH || content.length > TEXT_LENGTH) {
      return void this.showNotification(
        'A post needs a title and text within the length limit',
        'warning',
      );
    }
    this.cancelEdit();
    if (title === record.title && content === record.content) return;
    const mentions = this.mentionTargets(
      text,
      readMentionTargets(record.mentions) ?? undefined,
    );
    editPost(this.replica, record.id, {
      title,
      content,
      edited: Date.now(),
      mentions,
    });
  }

  forwardMessages(ids) {
    const records = ids
      .map((id) => this.recordOf(id))
      .filter((record) => record && !isPost(record) && !isDeleted(record));
    if (records.length === 0) return;
    this.forwarding = records.map((record) => record.id);
    const count = plural(records.length, 'message', 'messages');
    const prompt = `Forward ${count} to`;
    this.switcher.open(this.forwardEntries(), prompt);
    this.updateBackdrop();
    this.pushLayer('switcher');
  }

  forwardEntries() {
    const isTarget = (entry) =>
      entry.kind !== 'feed' &&
      entry.id !== this.chat &&
      !entry.hidden &&
      (!entry.peer || !this.contactState(pairOf(this.peerId, entry.peer)));
    return this.switchEntries().filter(isTarget);
  }

  forwardTo(entry) {
    const ids = this.forwarding;
    const source = this.chat;
    const attachments = this.view?.attachments ?? new Map();
    this.closeLayer('switcher');
    const chat = entry.peer ? pairOf(this.peerId, entry.peer) : entry.id;
    const replica = this.replicaOf(chat);
    for (const id of ids) {
      const record = this.replicaOf(source).get(id);
      if (!record || isDeleted(record)) continue;
      const files = attachments.get(id) ?? [];
      this.forwardOne(replica, chat, { id, ...record }, files);
    }
    const count = plural(ids.length, 'message', 'messages');
    this.showNotification(`Forwarded ${count} to ${entry.label}`);
    this.logger.log(`Forwarded ${count} to`, entry.label);
  }

  forwardOne(replica, chat, record, files) {
    const id = generateUUID();
    this.attachFiles(replica, chat, id, files);
    const forwarded = record.forwarded ?? record.id;
    const original = record.origin ?? '';
    const origin = record.forwarded ? original : record.nick;
    createMessage(replica, {
      id,
      chat,
      author: this.peerId,
      nick: this.username,
      content: record.content,
      mentions: record.mentions,
      video: record.video,
      videoTitle: record.videoTitle,
      videoPoster: record.videoPoster,
      videoDuration: record.videoDuration,
      timestamp: Date.now(),
      forwarded,
      origin,
    });
  }

  startPicking(id) {
    if (this.picked) return void this.togglePick(id);
    const record = this.view?.records.get(id);
    if (!record || isPost(record) || isDeleted(record)) return;
    const isSelectionOnTop = this.layers.at(-1) === 'selection';
    if (this.selection) {
      this.dropThread(true);
      this.renderSelection();
      this.renderComposer();
    }
    if (isSelectionOnTop) this.layers[this.layers.length - 1] = 'picking';
    else this.pushLayer('picking');
    this.picked = new Set([id]);
    this.pickAnchor = id;
    this.renderPicked();
  }

  pickRange(from, to) {
    const rows = Array.from(this.messageList.querySelectorAll('.message'));
    const ids = rows.map((row) => row.dataset.id);
    const start = ids.indexOf(from);
    const end = ids.indexOf(to);
    if (start < 0 || end < 0) return [to];
    const range = ids.slice(Math.min(start, end), Math.max(start, end) + 1);
    return range.filter((id) => !isDeleted(this.view.records.get(id) ?? {}));
  }

  togglePick(id, isRange = false) {
    const record = this.view?.records.get(id);
    if (!this.picked || !record || isDeleted(record)) return;
    if (isRange && this.pickAnchor) {
      for (const each of this.pickRange(this.pickAnchor, id)) {
        this.picked.add(each);
      }
    } else if (this.picked.has(id)) {
      this.picked.delete(id);
    } else {
      this.picked.add(id);
    }
    this.pickAnchor = id;
    if (this.picked.size === 0) return void this.closePicking();
    this.renderPicked();
  }

  pickedIds() {
    const picked = this.picked;
    if (!picked || !this.view) return [];
    const isPicked = (record) => picked.has(record.id) && !isDeleted(record);
    return this.view.shown.filter(isPicked).map((record) => record.id);
  }

  renderPicked() {
    const { picked } = this;
    this.messageList.classList.toggle('picking', picked !== null);
    this.pickBar.classList.toggle('hidden', picked === null);
    if (!picked) {
      for (const row of this.messageList.querySelectorAll('.picked')) {
        row.classList.remove('picked');
      }
      return;
    }
    const ids = this.pickedIds();
    const shown = new Set(ids);
    for (const row of this.messageList.querySelectorAll('.message')) {
      row.classList.toggle('picked', shown.has(row.dataset.id));
    }
    this.pickCount.textContent = `${ids.length} selected`;
    const isOwn = this.ownRecords(ids).length === ids.length;
    this.pickDelete.disabled = ids.length === 0 || !isOwn;
    this.pickCopy.disabled = ids.length === 0;
    this.pickForward.disabled = ids.length === 0;
  }

  leavePicking() {
    if (!this.picked) return;
    this.picked = null;
    this.pickAnchor = '';
    this.renderPicked();
  }

  closePicking() {
    if (this.picked) this.closeLayer('picking');
  }

  dropPicking() {
    if (!this.picked) return;
    this.leavePicking();
    this.popLayer('picking');
  }

  afterPop(run) {
    if (this.pops === 0) return void run();
    window.addEventListener('popstate', () => this.afterPop(run), {
      once: true,
    });
  }

  copyPicked() {
    const lines = this.pickedIds().map((id) => pickLine(this.recordOf(id)));
    const count = plural(lines.length, 'message', 'messages');
    this.closePicking();
    this.writeClipboard(lines.join('\n'), `Copied ${count}`);
  }

  forwardPicked() {
    const ids = this.pickedIds();
    this.closePicking();
    this.afterPop(() => this.forwardMessages(ids));
  }

  deletePicked() {
    const isDone = this.deleteMessages(this.pickedIds());
    if (isDone) this.closePicking();
  }

  showLinks() {
    this.updateInterface();
    this.scheduleRender();
  }

  aboutState() {
    return {
      version: this.version,
      next: this.nextVersion,
      checkedAt: this.checkedAt,
      canInstall: this.prompt !== null,
      connected: this.connected,
      online: this.online,
      leader: this.mesh?.isLeader === true,
      linked: this.mesh?.linked ?? 0,
    };
  }

  updateInterface() {
    const info = this.aboutState();
    const nick = this.username;
    this.profileRow.paint({
      nick,
      photo: this.avatar,
      peer: this.peerId,
      link: linkOf(info),
      isLeader: info.leader,
      text: summaryOf(info),
    });
    this.settings?.refresh();
  }

  showStatus(connected) {
    const text = connected ? 'Server connected' : 'Server disconnected';
    const isReconnect = !connected || this.hasConnected;
    const type = connected ? 'info' : 'warning';
    this.hasConnected ||= connected;
    this.logger.log(text);
    if (isReconnect) this.showNotification(text, type);
    this.updateInterface();
    this.mesh.serverChanged();
  }

  report(error) {
    this.logger.log('Request failed:', error.message);
    this.showNotification('Request failed', 'error');
  }

  showVersion({ version, next }) {
    this.profileRow.markUpdate(next !== '');
    this.profileRow.paintVersion({ version, next });
    this.settings?.refresh();
    if (!next || next === this.notified) return;
    this.notified = next;
    this.showNotification(`Version ${next} is ready · restart`);
  }

  handleVersionClick() {
    const action = this.nextVersion ? this.restart() : this.checkNow();
    action.catch((error) => this.report(error));
  }

  async checkNow() {
    this.versionBtn.disabled = true;
    this.profileVersionBtn.disabled = true;
    try {
      const next = await this.checkUpdate(true);
      const text = next
        ? `Version ${next} is ready`
        : 'This is the latest version';
      this.showNotification(text);
    } finally {
      this.versionBtn.disabled = false;
      this.profileVersionBtn.disabled = false;
      this.settings.refresh();
    }
  }

  canRestart() {
    const hasFiles = Array.from(this.pending.values()).some(
      (files) => files.length > 0,
    );
    const isBusy = this.lightbox.isOpen || this.menu.isOpen;
    const isFree = !hasFiles && !isBusy && !this.switcher.isOpen;
    return (
      isFree &&
      !this.editing &&
      !this.recordings?.editor &&
      !this.recordings?.shares.active &&
      !this.capture?.isActive &&
      super.canRestart()
    );
  }

  async clearDatabase() {
    this.logger.log('Database clear requested...');
    try {
      await this.api.chat.clear();
      this.logger.log('Database cleared successfully');
      this.showNotification('Messages and files cleared');
    } catch (error) {
      this.logger.log('Database clear failed:', error.message);
      this.showNotification('Could not clear messages and files', 'error');
    }
  }

  async deleteRecordings() {
    const storage = navigator.storage;
    if (typeof storage?.getDirectory !== 'function') {
      return void this.showNotification('Recordings are unavailable', 'error');
    }
    try {
      const { removed, failed } = await this.recordings.removeAll(storage);
      this.logger.log(`Recordings deleted: ${removed}, failed: ${failed}`);
      const text = `Deleted ${plural(removed, 'recording', 'recordings')}`;
      if (failed === 0) this.showNotification(text);
      else this.showNotification(`${text}, ${failed} failed`, 'warning');
    } catch (error) {
      this.logger.log('Recordings delete failed:', error.message);
      this.showNotification('Could not delete recordings', 'error');
    }
    this.refreshRecordings();
  }

  resetSettings() {
    try {
      resetSettings(localStorage);
    } catch {
      return void this.showNotification('Could not reset settings', 'error');
    }
    this.iceCache = null;
    this.renderIce();
    this.callStage?.volume?.forget();
    window.dispatchEvent(new window.StorageEvent('storage', { key: null }));
    this.logger.log('Settings reset');
    this.showNotification('Settings reset');
  }

  showInstallButton(visible = true) {
    const text = 'App installed successfully!';
    if (!visible) {
      this.prompt = null;
      this.showNotification(text);
    }
    this.settings.refresh();
  }

  ensureCallStage() {
    if (this.callStage) return this.callStage;
    const hooks = {
      preferences: this.preferences,
      settings: () => this.openSettings('media'),
      shortcuts: () => this.openSettings('shortcuts'),
      recordings: () => this.openLibrary(),
      state: () => this.renderRecordingsState(),
      pushLayer: (name) => {
        this.afterPop(() => {
          if (!this.layers.includes(name)) this.pushLayer(name);
        });
      },
      popLayer: (name) => this.popLayer(name),
      afterPop: (run) => this.afterPop(run),
      mounted: (mode) => {
        if (mode === 'mini') return;
        this.closeSpeechTools();
        this.closeSettings();
        this.closeRecordings();
      },
      nick: () => this.username,
      hasNick: () => this.username !== '',
      saveNick: (nick) => {
        this.usernameInput.value = nick;
        this.syncUsername();
      },
      titleOf: (chat) => this.chatName(chat),
      update: (flags) => this.pushCallState(flags),
      ice: () => this.iceConfiguration(),
      stream: (args) => this.api.stream.whip(args),
      recordStart: (record) => this.recordRecordingStart(record),
      recordStop: (record) => this.recordRecordingStop(record),
      confirm: (text) => window.confirm(text),
      focusChat: (id) => this.focusCallChat(id),
      unread: (chat) => this.unreadOf(chat),
      changed: () => this.scheduleRender(),
      search: () => this.toggleSearch(),
      closeSearch: () => this.closeSearch(),
      hideChat: () => this.closeSpeechTools(),
      isSearching: () => this.isSearching(),
      fail: (error) => this.report(error),
      notice: (text, region) => this.showNotification(text, 'warning', region),
      admit: (call, endpoint) => this.api.call.admit({ call, endpoint }),
      deny: (call, endpoint) => this.api.call.deny({ call, endpoint }),
      host: (args) => this.api.call.host(args),
      end: (call) => this.api.call.end({ call }),
      copyLink: (call) => this.copyCallLink(call),
      ready: () => this.linkReady ?? Promise.resolve(),
      closed: () => {
        this.callSession = null;
        this.renderRecordingsState();
      },
      leave: () => this.closeCall(),
      isText: (element) => isEditable(element),
      before: (node) => this.chatView.before(node),
      listen: (listener) => this.api.call.on('state', listener),
      unlisten: (listener) => this.api.call.off('state', listener),
    };
    this.callStage = new CallStage(this.app, hooks);
    return this.callStage;
  }

  bindCalls() {
    if (this.callBound) return Promise.resolve();
    this.attachCallEvents();
    if (this.callBound) return Promise.resolve();
    if (this.callBinding) return this.callBinding;
    this.callBinding = this.openCallEvents();
    return this.callBinding;
  }

  noteCallDown() {
    if (!this.hasConnected) return;
    const session = this.callSession;
    if (!isInCall(session)) return;
    this.callLost = true;
    session.hold();
  }

  restoreCall() {
    const run = async () => {
      await this.bindCalls();
      const mesh = this.mesh;
      if (mesh?.connected && this.connected) await mesh.attach();
      await this.resumeCall();
    };
    run().catch((error) => this.report(error));
  }

  async resumeCall() {
    if (!this.callLost) return;
    this.callLost = false;
    const session = this.callSession;
    if (!isInCall(session)) return;
    const stored = this.replicaOf(session.chat).get(session.call);
    const started = stored?.timestamp;
    const host = typeof stored?.host === 'string' ? stored.host : '';
    const named = typeof stored?.chat === 'string';
    const chat = named ? stored.chat : session.chat;
    const call = session.call;
    const token = this.callToken;
    const record = { call, chat, host, started, token };
    await session.resume(record);
  }

  async openCallEvents() {
    try {
      if (this.callBound || !this.metacom?.active) return;
      await this.metacom.load('call');
      this.attachCallEvents();
    } finally {
      this.callBinding = null;
    }
  }

  onCallActive(data) {
    if (!data || typeof data.call !== 'string') return;
    const call = data.call;
    if (data.ended === true) {
      this.endLive(call);
    } else {
      const chat = typeof data.chat === 'string' ? data.chat : '';
      const count = typeof data.count === 'number' ? data.count : 0;
      const started = typeof data.started === 'number' ? data.started : 0;
      this.liveCalls.set(call, { call, chat, count, started });
      this.raisePeak(call, count);
      if (count >= 2) this.ring.stop(call);
    }
    this.scheduleRender();
  }

  endLive(call) {
    this.liveCalls.delete(call);
    this.markBookEnded(call);
    this.ring.stop(call);
  }

  onCallEnded(data) {
    const call = data?.call;
    if (typeof call !== 'string') return;
    const stage = this.callStage;
    if (stage?.session?.call === call && data.by) {
      const text = `${stage.nickOf(data.by)} ended the call`;
      this.showNotification(text, 'info', stage.announcements);
    }
    this.endLive(call);
    this.dropPrejoin(call);
    this.scheduleRender();
  }

  async loadLiveCalls() {
    const list = await this.api.call.active();
    if (!Array.isArray(list)) return;
    for (const item of list) this.onCallActive(item);
  }

  noteRoster(state) {
    const book = this.callBook;
    if (!book || !state || state.call !== book.id) return;
    const list = Array.isArray(state.participants) ? state.participants : [];
    if (list.length > book.peak) book.peak = list.length;
    for (const item of list) {
      const nick = typeof item.nick === 'string' ? item.nick : '';
      if (nick === '' || book.names.includes(nick)) continue;
      book.names.push(nick);
    }
  }

  raisePeak(call, count) {
    const book = this.callBook;
    if (!book || book.id !== call) return;
    if (count > book.peak) book.peak = count;
  }

  markBookEnded(call) {
    const book = this.callBook;
    if (!book || book.id !== call) return;
    book.ended = true;
    if (book.phase === 'idle') this.writeCallEnd(book);
  }

  beginCallBook(id, chat, isHost, nick) {
    const names = [];
    if (nick) names.push(nick);
    this.callBook = {
      id,
      chat,
      isHost,
      joined: false,
      ended: false,
      closed: false,
      phase: '',
      peak: 1,
      names,
    };
  }

  storedTitle(chat) {
    if (isPair(chat)) return '';
    const name = this.replica.get(chat)?.name;
    if (typeof name !== 'string') return '';
    return name;
  }

  recordCallStart(chat, opened) {
    const state = opened.state;
    const id = opened.id;
    const host = this.peerId;
    const nick = this.username;
    const started = state?.started;
    const timestamp = typeof started === 'number' ? started : Date.now();
    const title = this.storedTitle(chat);
    const record = { id, chat, host, nick, timestamp, title };
    saveCall(this.replicaOf(chat), record);
    this.beginCallBook(id, chat, true, nick);
    if (state) this.noteRoster(state);
  }

  prepareJoinedCall(chat, id) {
    this.beginCallBook(id, chat, false, this.username);
    const live = this.liveOf(chat);
    if (!live || live.call !== id) return;
    if (live.count > this.callBook.peak) this.callBook.peak = live.count;
  }

  followCall(session) {
    const book = this.callBook;
    if (!book || book.id !== session.call) return;
    if (session.phase === 'joined') book.joined = true;
    book.phase = session.phase;
    const onPhase = (phase) => {
      book.phase = phase;
      if (phase === 'joined') book.joined = true;
      if (phase !== 'idle') return;
      session.off('state', onPhase);
      this.writeCallEnd(book);
    };
    session.on('state', onPhase);
  }

  writeCallEnd(book) {
    if (book.closed || !book.joined || !book.ended) return;
    const replica = this.replicaOf(book.chat);
    const current = replica.get(book.id);
    book.closed = true;
    if (typeof current?.ended === 'number') return;
    const ended = Date.now();
    const peak = book.peak > 0 ? book.peak : 1;
    const names = book.names.join(', ');
    saveCallEnd(replica, book.id, { ended, peak, names });
  }

  async existingCall(error, chat) {
    if (error?.code !== 'call/exists') return '';
    if (typeof error.cause === 'string' && error.cause !== '') {
      return error.cause;
    }
    const list = await this.api.call.active();
    if (!Array.isArray(list)) return '';
    for (const item of list) {
      if (item.chat === chat) return item.call;
    }
    return '';
  }

  async openCall(chat, endpoint, nick) {
    try {
      const result = await this.api.call.start({ chat, endpoint, nick });
      const state = result?.state ?? null;
      const id = state?.call;
      const token = typeof result?.token === 'string' ? result.token : '';
      if (typeof id !== 'string' || id === '') {
        throw new Error('Call did not start');
      }
      return { id, token, state, created: true };
    } catch (error) {
      const id = await this.existingCall(error, chat);
      if (!id) throw error;
      return { id, token: '', state: null, created: false };
    }
  }

  async closeCall() {
    this.linkReady = null;
    if (this.callLeaving) await this.callLeaving;
    const session = this.callStage?.session;
    if (!session) return;
    this.callStage.detach();
    const leaving = session.leave().catch((error) => this.report(error));
    this.callLeaving = leaving;
    try {
      await leaving;
    } finally {
      if (this.callLeaving === leaving) this.callLeaving = null;
    }
  }

  attachCallEvents() {
    if (this.callBound) return;
    const call = this.api?.call;
    if (!call?.on) return;
    this.callBound = true;
    call.on('active', (data) => this.onCallActive(data));
    call.on('state', (data) => this.noteRoster(data));
    call.on('ended', (data) => this.onCallEnded(data));
    call.on('ring', (data) => this.onRing(data));
    call.on('ringing', (data) => this.onRinging(data));
    this.loadLiveCalls().catch((error) => this.report(error));
  }

  onRing(data) {
    if (!data || typeof data.call !== 'string') return;
    const from = data.from ?? {};
    const nick = typeof from.nick === 'string' ? from.nick : '';
    const peer = typeof from.peer === 'string' ? from.peer : '';
    const chat = typeof data.chat === 'string' ? data.chat : '';
    if (this.isHiddenChat(chat) || this.contactState(chat)) return;
    const tab = tabId();
    this.ring.show({ call: data.call, chat, nick, peer, tab });
  }

  onRinging(data) {
    const call = data?.call;
    const state = data?.state;
    if (typeof call !== 'string') return;
    const missed = state === 'declined' || state === 'missed';
    if (!missed) return;
    this.recordMissed(call);
  }

  recordMissed(call) {
    const book = this.callBook;
    if (!book || book.id !== call || book.closed) return;
    if (!isPair(book.chat)) return;
    book.ended = true;
    if (book.peak > 1) return;
    book.peak = 1;
    const replica = this.replicaOf(book.chat);
    book.closed = true;
    if (typeof replica.get(book.id)?.ended === 'number') return;
    const ended = Date.now();
    const names = book.names.join(', ');
    saveCallEnd(replica, book.id, { ended, peak: 1, names });
    this.scheduleRender();
  }

  async answerRing(kind) {
    const chat = this.ring.chat;
    if (chat === '') return;
    requestCallNotifications();
    const camera = kind === 'video';
    await this.startCall(chat, { camera });
  }

  async declineRing() {
    const call = this.ring.call;
    if (call === '') return;
    this.ring.stop(call);
    await this.api.call.decline({ call });
  }

  dropPrejoin(call) {
    const stage = this.callStage;
    const session = stage?.session;
    if (!session || session.call !== call) return;
    if (stage.mode !== 'prejoin') return;
    stage.detach();
  }

  leaveCapture() {
    if (this.panel === 'capture') this.closePanel();
    return this.panel !== 'capture';
  }

  callEndpoint() {
    return `${this.peerId}:${tabId()}`;
  }

  attachSession(endpoint, call, chat, token, camera) {
    const ice = () => this.iceConfiguration();
    const { api } = this;
    const options = { api, endpoint, call, chat, ice, pagehide: false };
    const session = new CallSession(options);
    this.closeSearch();
    this.ensureCallStage().attach(session, token, camera);
    this.callSession = session;
    this.renderRecordingsState();
    return session;
  }

  presentCallLink(link) {
    if (!this.leaveCapture()) return;
    this.attachCallEvents();
    const { call, token } = link;
    if (token !== '') this.callToken = token;
    const endpoint = this.callEndpoint();
    const session = this.attachSession(endpoint, call, '', token, true);
    session.begin();
    this.linkReady = this.finishCallLink(session);
  }

  async finishCallLink(session) {
    await this.mesh.greet();
    if (this.callSession !== session) return;
    const list = await this.api.call.active();
    if (this.callSession !== session || !Array.isArray(list)) return;
    const preview = list.find((item) => item.call === session.call) ?? null;
    const chat = typeof preview?.chat === 'string' ? preview.chat : '';
    if (chat) {
      session.chat = chat;
      this.prepareJoinedCall(chat, session.call);
      this.followCall(session);
    }
    this.callStage?.applyPreview(preview);
  }

  async copyCallLink(call) {
    const result = await this.api.call.link({ call });
    const token = typeof result?.token === 'string' ? result.token : '';
    const url = callUrl(call, token);
    const write = navigator.clipboard?.writeText;
    if (!write) return url;
    try {
      await write.call(navigator.clipboard, url);
      this.showNotification('Link copied');
    } catch (error) {
      this.logger.log('Clipboard:', error.message);
    }
    return url;
  }

  async startCall(chat, options = {}) {
    if (this.callOpening || !this.leaveCapture()) return;
    this.callOpening = true;
    this.renderCaptureButtons();
    try {
      await this.enterCall(chat, options);
    } finally {
      this.callOpening = false;
      this.renderCaptureButtons();
    }
  }

  async enterCall(chat, options) {
    await this.closeCall();
    await this.bindCalls();
    this.attachCallEvents();
    const endpoint = this.callEndpoint();
    const nick = this.username;
    const opened = await this.openCall(chat, endpoint, nick);
    const given = options.token;
    const hasToken = typeof given === 'string' && given !== '';
    const token = hasToken ? given : opened.token;
    const camera = options.camera !== false;
    if (token !== '') this.callToken = token;
    if (opened.created) this.recordCallStart(chat, opened);
    else this.prepareJoinedCall(chat, opened.id);
    const session = this.attachSession(
      endpoint,
      opened.id,
      chat,
      token,
      camera,
    );
    this.followCall(session);
    session.begin();
    if (opened.state) this.callStage.onCallState(opened.state);
  }

  focusCallChat(id) {
    if (!id || this.chat === id) return;
    this.callHold = true;
    this.selectChat(id);
    this.callHold = false;
  }

  async pushCallState(flags) {
    const session = this.callSession;
    if (!session) return;
    const call = session.call;
    const endpoint = session.endpoint;
    const args = { call, endpoint };
    for (const name of CALL_FLAGS) {
      if (typeof flags[name] === 'boolean') args[name] = flags[name];
    }
    if (typeof flags.title === 'string') args.title = flags.title;
    await this.api.call.update(args);
  }

  recordRecordingStart({ id, chat, call, timestamp }) {
    const author = this.peerId;
    const nick = this.username;
    const record = { id, chat, call, author, nick, timestamp };
    saveRecording(this.replicaOf(chat), record);
    this.refreshRecordings();
  }

  recordRecordingStop({ id, chat, stopped }) {
    saveRecordingStop(this.replicaOf(chat), id, { stopped });
    this.refreshRecordings();
  }

  recordCapture({ id, chat, started }, { stopped }) {
    if (chat) {
      const author = this.peerId;
      const nick = this.username;
      const record = {
        id,
        chat,
        call: '',
        author,
        nick,
        timestamp: started,
        stopped,
      };
      saveRecording(this.replicaOf(chat), record);
    }
    this.refreshRecordings();
  }

  showNotification(message, type = 'info', region = this.notification) {
    const separate = region !== this.notification;
    this.notification.setAttribute('aria-live', separate ? 'off' : 'polite');
    if (separate) region.textContent = message;
    this.notification.textContent = message;
    this.notification.className = `notification ${type}`;
    clearTimeout(this.#notificationTimer);
    this.#notificationTimer = setTimeout(() => {
      this.notification.classList.add('hidden');
      this.#notificationTimer = null;
    }, this.config.notificationTimeout);
  }
}

const logger = new Logger('output');
const options = { logger, syncTimeout: 2000, units: UNITS };
const app = new ChatApplication(options);

export { ChatApplication, app };
