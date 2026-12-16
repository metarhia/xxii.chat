import { userName } from './names.js';
import { bindReservations } from './reservation-client.js';
import { createStaleAnnouncer } from './stale-notice.js';
import { REACTIONS, ICONS, CHANNELS, GENERAL } from './chat.js';
import { MAX_LENGTH, TEXT_LENGTH, QUOTE_LENGTH } from './chat.js';
import { pairOf, pairFor, otherOf, isPair, isStrongId } from './pair.js';
import { fieldsOf } from './authorship-rules.js';
import { addressesOf, contactsOf } from './contact-identity.js';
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
import { threadSize, repliesToMe } from './replies.js';
import { bindAttachments, isImage, storeFile, readFile } from './files.js';
import { hasFileWork, withFileWork } from './files.js';
import { onFileStored } from './files.js';
import { PreviewCache } from './preview-cache.js';
import {
  PROFILE_PHOTO,
  isProfileJpeg,
  profilePhotoId,
} from './hosted-profile-photo.js';
import { isVideoFile, importVideo } from './video-library.js';
import { timeOf, dayKey, dayOf, plural, formatSize } from './view.js';
import { readSetting, writeSetting } from './view.js';
import { readJson, writeJson } from './view.js';
import {
  hasLocalPreferences,
  preferenceEntries,
  preferences,
  preferencesFor,
  refreshLocalPreferences,
} from './preferences.js';
import { isEditable, isReducedMotion } from './view.js';
import { parseMarkdown, plainOf } from './markdown.js';
import './chat-composer.js';
import { choicesOf, voteIdOf, votesOf } from './voting.js';
import { voteControls } from './voting.js';
import { CallPreferences } from './call-preferences.js';
import { ICE_KEY, isIceUrl, readIce, writeIce, buildIce } from './ice.js';
import { Press } from './overlays.js';
import './overlay-components.js';
import './chat-panel.js';
import './chat-sidebar.js';
import { beginActivity, cancelActivity, watchActivity } from './activity.js';
import './chat-header.js';
import './chat-scroll.js';
import './contact-request.js';
import { createReactionButtons } from './emoji-palette.js';
import './pick-bar.js';
import './toast.js';
import { ITEMS, videoContent, toolIcon } from './chat-timeline.js';
import { ChatThreads } from './chat-thread.js';
import { dismissMenu } from './overlays.js';
import { ChatProjection } from './chat-projection.js';
import { generateUUID } from './metautil.js';
import { Mesh } from './mesh.js';
import { createPairingController } from './pairing-controller.js';
import { createDevicesController } from './devices-controller.js';
import { askConfirm } from './confirm-dialog.js';
import { Application } from './application.js';
import { CallSession } from './call.js';
import { requestCallNotifications } from './notifications.js';
import { CallStage, RingAlert } from './stage.js';
import { Recordings, measureRecordings } from './recordings.js';
import { addProtectedFile, createRemote } from './file-client.js';
import { fileUrlOf } from './file-playback.js';
import { MAX_LENGTH as MAX_PROTECTED_FILE } from './file-manifest.js';
import { localIdsOf, sameIds } from './recording-links.js';
import { linksOf, callLinkText } from './recording-links.js';
import { resetSettings, resetPersonal } from './settings-reset.js';
import { clearSiteData, announceCleared, onCleared } from './site-data.js';
import { SoloCapture } from './capture.js';
import { SettingsView } from './settings.js';
import './app-shell.js';
import './protection-notice.js';
import { describeApplication } from './transport-protection.js';
import './dashboard.js';
import { MessageNotices } from './message-notice.js';
import './recordings-screen.js';
import { statusWord } from './profile-row.js';
import { readMentionTargets } from './chat.js';
import { avatarOf, avatarUrlOf, PHOTO_NAME, PHOTO_SIDE } from './avatar.js';
import { isRandomId } from './ids.js';
import { linkOf, summaryOf } from './settings-about.js';
import { estimate } from './storage-usage.js';
import { Hidden, isReturning } from './hidden.js';
import { createIcon } from './icons.js';
import { ChatCollections, isSaved, saveRecord } from './chat-collections.js';
import {
  isBlocked,
  setBlocked,
  connectCollections,
} from './chat-collections.js';
import { createPersonalHub } from './personal-hub.js';
import {
  OPEN,
  BOOK_KEY,
  readBook,
  deliveryLabel,
  startDirectChat,
  conversationsOf,
  requestStateOf,
  noteLinks,
  verifyContact,
  needsVerification,
} from './domain-logical.js';
import { volumeBackend } from './call-volume.js';
import { createDomainSync } from './domain-sync.js';
import { personalScope } from './scopes.js';
import { ChatMedia, captureNote } from './chat-media.js';
import { canSpeak, canTranscribe } from './speech.js';
import { canRecognizeTrack } from './speech.js';
import { defaultLanguage, recognize, speak, speechMessage } from './speech.js';
import { transcribe, transcriptResult, transcriptFailure } from './speech.js';
import {
  bindTranscript,
  retainTranscripts,
  stopTranscription,
} from './speech-controls.js';
import {
  isContactPeer,
  inviteUrl,
  contactLink,
  mentions,
  mentionTags,
  resolveMentions,
  chooseMention,
} from './chat-contacts.js';
import { openCollection } from './collection-dialog.js';
import { renderHostedCatalogue } from './hosted-catalogue.js';
import { button, element } from './view.js';
import { readShare, videoUrlOf } from './video-pieces.js';
import { renderWatchLibrary } from './watch-library.js';
import { timeText, typeOf } from './recording-files.js';

const CLOSING_REASONS = ['escape', 'tab', 'select'];
const MENU_GLYPHS = { bookmark: 'bookmark', follow: 'chat' };

const PANELS = {
  pins: 'Pinned',
  members: 'Members',
  capture: 'Recording',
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

const COLLECTION_NAV = ['recordings', ...COLLECTION_COMMANDS];

const COMMANDS = {
  playlists: {
    iconName: 'playlist',
    label: 'Playlists',
    run: (app) => app.openWatchCollection('playlists'),
  },
  later: {
    iconName: 'clock',
    label: 'Watch Later',
    run: (app) => app.openWatchCollection('later'),
  },
  continueWatching: {
    iconName: 'resume',
    label: 'Continue Watching',
    run: (app) => app.openWatchCollection('continueWatching'),
  },
  saved: {
    iconName: 'bookmark',
    label: 'Saved Messages',
    run: (app) => app.collections.openSaved(),
  },
  followed: {
    iconName: 'threads',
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
    iconName: 'recordings',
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
  pin: (app, entry, target) => app.setSidebarPin(target, entry.pinned),
  hosted: (app, entry, { kind, id }) => app.openHostedCatalogue(kind, id),
  'contact-request': (app, entry, { id }) => app.offerContact(id),
  'contact-block': (app, entry, { id }) => app.toggleBlock(id),
  leave: (app, entry, target) => app.hideTarget(target),
};

const VIDEO_REVEAL_MS = 8000;
const UPLOAD_SHARE = 0.9;
const OPEN_PROGRESS = 0.95;

const videoByName = (name) => {
  const nodes = document.querySelectorAll('.attachments video');
  let found = null;
  for (const node of nodes) {
    if (node.getAttribute('aria-label') === name) found = node;
  }
  return found;
};

const revealVideo = (name) =>
  new Promise((resolve) => {
    let stopped = false;
    const finish = () => {
      if (stopped) return;
      stopped = true;
      resolve();
    };
    const timer = setTimeout(finish, VIDEO_REVEAL_MS);
    const arm = (video) => {
      if (video.readyState >= 2) {
        clearTimeout(timer);
        finish();
        return;
      }
      const done = () => {
        clearTimeout(timer);
        finish();
      };
      video.addEventListener('loadeddata', done, { once: true });
      video.addEventListener('error', done, { once: true });
    };
    const find = () => {
      if (stopped) return;
      const video = videoByName(name);
      if (video) arm(video);
      else requestAnimationFrame(find);
    };
    requestAnimationFrame(find);
  });

const beginVideoTask = (file) => {
  const control = new AbortController();
  const task = beginActivity({
    title: file.name || 'Video',
    detail: 'Preparing',
    progress: 0,
    cancel: () => control.abort(),
  });
  let uploading = false;
  const update = (patch) => {
    if (patch.detail === 'Uploading') uploading = true;
    else if (patch.detail !== undefined) uploading = false;
    const ratio = patch.progress;
    const shouldScale = uploading && typeof ratio === 'number';
    const progress = shouldScale ? ratio * UPLOAD_SHARE : ratio;
    const next = shouldScale ? { ...patch, progress } : patch;
    task.update(next);
  };
  return {
    task: { update, finish: () => task.finish() },
    signal: control.signal,
  };
};

const isSpeechMedia = (file) =>
  isVideoFile(file) ||
  (file.type ?? file.mime)?.startsWith('audio/') ||
  /\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i.test(file.name);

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
    const { icon, iconName, label } = COMMANDS[command];
    const kind = 'command';
    const id = command;
    const searchOnly = COLLECTION_COMMANDS.includes(command);
    entries.push({
      id,
      command,
      kind,
      icon,
      iconName,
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
  menu: (app, id, button) => app.toggleMenuAt(button),
  'attachment-menu': (app, id, button) => app.toggleAttachmentMenu(button),
  pin: (app, id) => app.togglePin(id),
  bookmark: (app, id) => app.bookmarkMessage(id),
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
  lightbox: (app) => {
    app.lightbox.close();
    app.previewCache.trim();
  },
  switcher: (app) => app.hideSwitcher(),
  sidebar: (app) => {
    app.app.menuOpen = false;
  },
  panel: (app) => app.hidePanel(),
  call: (app) => app.callStage?.collapse(),
  callSheet: (app) => app.callStage?.hideSheet(),
  callDialog: (app) => app.callStage?.controls?.closeDialog(),
  selection: (app) => app.leaveThread(),
  picking: (app) => app.leavePicking(),
  article: (app) => app.leaveArticle(),
  settings: (app) => app.leaveSettings(),
  recordings: (app) => app.leaveRecordings(),
  collections: (app) => app.leaveCollections(),
  dashboard: (app) => app.leaveDashboard(),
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
const UNITS = ['presence', 'signal', 'files', 'ice', 'call', 'stream'];
const PERSON_FLAGS = ['mic', 'camera', 'screen', 'windowShare', 'hand'];
const PROGRAM_FLAGS = ['recording', 'live', 'optOut'];
const CALL_FLAGS = PERSON_FLAGS.concat(PROGRAM_FLAGS);
const TITLE = 'XXII Chat';
const DIRECT_ENCRYPTION = describeApplication(true);
const NARROW = '(max-width: 900px)';
const COARSE = '(pointer: coarse)';
const FLASH_COLOR = 'rgba(255, 97, 0, 0.25)';
const MAX_FILE_MB = MAX_FILE_SIZE / 1024 / 1024;
const PAGE_SIZE = 50;
const GROUP_MS = 5 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const REVOKE_MS = 10000;
const UNDO_MS = 5000;
const FLASH_MS = 1600;
const MENU_INDENT_PX = 48;
const BOTTOM_PX = 40;
const SELECTION_PAGES = 10;
const CHAT_KEY = 'xxii:chat';
const SINCE_KEY = 'xxii:since';
const DRAFTS_KEY = 'xxii:drafts:';
const MENTION_DRAFTS_KEY = 'xxii:mention-drafts:';
const SIDEBAR_KEY = 'xxii:sidebar';
const TAB_KEY = 'xxii:tab';

const keyOf = (target) => `${target.kind}:${target.id}`;

const navigationOf = (owner) => {
  try {
    return sessionStorage.getItem(`${CHAT_KEY}:${owner}`) ?? GENERAL;
  } catch {
    return GENERAL;
  }
};

const saveNavigation = (owner, chat) => {
  if (!owner) return;
  try {
    sessionStorage.setItem(`${CHAT_KEY}:${owner}`, chat);
  } catch {
    return undefined;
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

const loadSince = () => {
  const saved = Number(readSetting(SINCE_KEY, '0'));
  if (saved > 0) return saved;
  const now = Date.now();
  writeSetting(SINCE_KEY, `${now}`);
  return now;
};

const betterStatus = (current, next) => {
  if (!current) return next;
  const order = STATUS_ORDER;
  return order.indexOf(next) < order.indexOf(current) ? next : current;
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

const pickLine = (record) => `${userName(record.nick)}: ${record.content}`;

const CONTROLS = 'button, a, input, .message-editor, .speech-transcript';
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

const pointBelow = (item) => {
  const rect = item.getBoundingClientRect();
  return { x: rect.left + MENU_INDENT_PX, y: rect.bottom };
};

const isGrouped = (previous, message, isSameThread) => {
  if (!isSameThread) return false;
  if (!previous || isPost(previous) || isPost(message)) return false;
  const isSameAuthor = previous.author === message.author;
  const isClose = message.timestamp - previous.timestamp < GROUP_MS;
  return isSameAuthor && isClose;
};

const minutesBetween = (start, end) => {
  const rounded = Math.round((end - start) / MINUTE_MS);
  if (rounded < 1) return 1;
  return rounded;
};

const minutesOf = (record) => minutesBetween(record.timestamp, record.ended);

const recordingLabel = (record, isLive) => {
  const nick = userName(record.nick) || 'guest';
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
  const nick = userName(record.nick) || 'guest';
  if (typeof record.ended === 'number') {
    const missed = isMissed(record);
    if (missed) return `📞 missed call from ${nick}`;
    const minutes = minutesOf(record);
    const names = (record.names || '').split(', ').map(userName).join(', ');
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

const isNarrow = () => matchMedia(NARROW).matches;

const scrollBehavior = () => (isReducedMotion() ? 'auto' : 'smooth');

const isItem = (element) => element?.matches?.(ITEMS) === true;

const cardKey = (view) => JSON.stringify([view.label, view.action, view.watch]);

const existingCall = async (error, chat, callApi) => {
  if (error?.code !== 'call/exists') return '';
  const list = await callApi.active();
  if (!Array.isArray(list)) return '';
  for (const item of list) {
    if (item.chat === chat) return item.call;
  }
  return '';
};

class ChatApplication extends Application {
  constructor(config = {}) {
    super(config);
    this.userId = '';
    this.deviceId = '';
    this.identityReady = null;
    this.directChat = null;
    this.sending = new Set();
    this.directList = new Map();
    this.trusted = new Map();
    this.blockBusy = new Set();
    this.contactBook = readBook();
    this.username = '';
    this.avatar = '';
    this.avatarPhoto = '';
    this.avatarRequest = null;
    this.since = loadSince();
    this.chat = GENERAL;
    this.limit = PAGE_SIZE;
    this.filter = '';
    this.panel = '';
    this.article = '';
    this.threads = new ChatThreads();
    this.timelineOffset = 0;
    this.picked = null;
    this.pickAnchor = '';
    this.editing = '';
    this.forwarding = [];
    this.linked = '';
    this.linkTime = null;
    this.view = null;
    this.readAt = new Map();
    this.drafts = new Map();
    this.mentionDrafts = new Map();
    this.pending = new Map();
    this.noteInfo = new WeakMap();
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
    this.sidebarPins = new Map();
    this.sync = null;
    this.personalReady = null;
    this.personal = createPersonalHub({
      report: (error) => this.logger.log('Personal state:', error.message),
      onFail: () => this.showNotification('A change could not sync', 'error'),
    });
    const canUse = () => this.canUsePersonal();
    const onChange = () => this.scheduleRender();
    connectCollections(this.personal, canUse, onChange);
    this.personal.subscribe('contacts', onChange);
    this.personal.subscribe('profile', () => this.updateInterface());
    this.personal.register('contact-volume', volumeBackend(preferences));
    this.sync = createDomainSync({
      hub: this.personal,
      localDrafts: () => this.localDrafts(),
      scope: () => this.activePersonalScope(),
      canApply: () => document.activeElement !== this.composerView.input,
      onApply: ({ drafts, mentions }) => {
        this.drafts = drafts;
        this.mentionDrafts = mentions;
        this.restoreDraft();
      },
      onProfile: ({ nick, avatar }) => {
        if (nick && nick !== this.username) this.showUsername(nick);
        this.applyAvatar(avatar);
      },
    });
    this.personal.subscribe('drafts', () => this.checkDraftConflicts());
    this.personal.subscribe('read-marks', (marks) => {
      if (!this.canUsePersonal()) return;
      this.readAt = new Map();
      for (const [chat, { floor }] of marks) this.readAt.set(chat, floor);
      this.scheduleRender();
    });
    this.personal.subscribe('sidebar-pins', (pins) => {
      if (!this.canUsePersonal()) return;
      this.sidebarPins = new Map(pins.map(({ key }) => [key, true]));
      this.scheduleRender();
    });
    this.hidden = new Hidden(this.personal, canUse, onChange);
    this.undo = null;
    this.undoTimer = null;
    this.cache = new Map();
    this.iceCache = null;
    this.previewCache = new PreviewCache({
      pins: () => this.previewPins(),
      show: (checksum, url) => {
        this.messageList.showPreview(checksum, url);
        const open = this.lightbox?.file;
        if (open?.checksum === checksum) this.lightbox.present(url);
      },
      markWaiting: (checksum) => this.messageList.markWaiting(checksum),
      load: (file) => this.loadFile(file),
    });
    this.photoPreviews = new PreviewCache({
      pins: () => {
        const pins = new Set();
        const nodes = document.querySelectorAll('[data-photo-checksum]');
        for (const node of nodes) pins.add(node.dataset.photoChecksum);
        return pins;
      },
      show: () => this.scheduleRender(),
      markWaiting: () => {},
      load: async (file) => {
        const blob = await this.loadFile(file);
        if (!blob || !isProfileJpeg(new Uint8Array(await blob.arrayBuffer()))) {
          return null;
        }
        return blob;
      },
    });
    this.layers = [];
    this.pops = 0;
    this.pointerType = 'mouse';
    this.hasConnected = false;
    this.isRenderScheduled = false;
    this.started = new Promise((resolve) => {
      this.on('ready', resolve);
    });
    this.settings = null;
    this.localRecordings = new Set();
    this.localRevision = 0;
    this.viewScroll = 0;
    this.notified = '';
    this.callStage = null;
    this.callSession = null;
    this.callToken = '';
    this.callLeaving = null;
    this.callOpening = false;
    this.pairingController = null;
    this.devicesController = null;
    this.conflictSignature = '';
    this.capture = null;
    this.captureAsk = null;
    this.callHold = false;
    this.liveCalls = new Map();
    this.callBook = null;
    this.callBound = false;
    this.callBinding = null;
    this.callLost = false;
    this.linkReady = null;
    this.synced = false;
    this.ring = new RingAlert({
      preferences: () => this.settings.appearance.settings,
      answer: (kind) => {
        this.answerRing(kind).catch((error) => this.report(error));
      },
      decline: () => {
        this.declineRing().catch((error) => this.report(error));
      },
    });
    this.replica = new ChatProjection((error) => this.report(error));
    this.notices = new MessageNotices({
      preferences: () => this.settings.appearance.settings,
      me: () => this.userId,
      names: {
        nick: (peer) => this.nickMap().get(peer) ?? shortId(peer),
        chat: (chat) => this.chatName(chat),
      },
      isHidden: (chat, record) => this.isHiddenFor(chat, record),
      isMention: (record) => mentions(record).has(this.userId),
      isFollowed: (chat, id) => this.collections.isFollowing(chat, id),
      canDirect: (chat) => !this.contactState(chat),
    });
    this.notices.watch(this.replica);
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
    this.mesh.on('links', () => {
      this.showLinks();
      this.noteContacts();
    });
    this.mesh.on('leader', () => this.logger.log('This tab runs the mesh'));
    this.mesh.on('error', (error) => this.logger.log('Mesh:', error.message));
    this.mesh.on('file', (file) => {
      this.logger.log('File received over WebRTC:', file.checksum);
    });
    const isSidebarHidden = readSetting(SIDEBAR_KEY, '') === 'hidden';
    this.app.setSidebarHidden(isSidebarHidden);
    this.settingsScreen.pages.profile.nick = this.username;
    this.preferences = new CallPreferences(
      this.settingsScreen,
      () => this.callStage,
      (text) => this.showNotification(text, 'warning'),
      this.personal,
    );
    this.settings = new SettingsView(
      this.app,
      this.settingsScreen,
      this.settingsNav,
      this.settingsHooks(),
    );
    const library = this.recordingsView;
    library.addEventListener('xxii-recordings-capture', () => {
      this.openCapture('');
    });
    library.addEventListener('xxii-recordings-close', () => {
      this.closeRecordings();
    });
    library.addEventListener('xxii-recordings-sidebar', () => {
      this.toggleSidebar();
    });
    this.recordings = new Recordings(
      library,
      () => this.refreshRecordings(),
      this.overlay,
      (ids) => this.setLocalRecordings(new Set(ids)),
      {
        remote: createRemote(() => this.api?.protectedfiles),
        attach: (read) => this.attachRecordings(read),
        publish: {
          destinations: () => this.videoDestinations(),
          send: (target, url, title, details) =>
            this.postVideo(target, url, title, details),
        },
      },
    );
    this.renderIce();
    this.restoreDraft();
    this.mesh.start();
    this.render();
    this.updateInterface();
    const collection = new URLSearchParams(location.search).get('collection');
    if (
      collection === 'recordings' ||
      COLLECTION_COMMANDS.includes(collection)
    ) {
      history.replaceState(history.state, '', location.pathname);
      COMMANDS[collection].run(this);
      return;
    }
    const section = readSettingsLink();
    if (section === null) return;
    history.replaceState(history.state, '', location.pathname);
    this.openSettings(section);
  }

  getElements() {
    const shell = document.querySelector('xxii-app');
    this.app = shell;
    this.sidebar = shell.sidebar;
    this.isCheckingVersion = false;
    this.profileRow = this.sidebar.profile;
    this.settingsScreen = shell.settings;
    this.settingsNav = this.sidebar.settingsNav;
    this.collectionsView = shell.collections;
    this.dashboard = shell.dashboard;
    this.dashboardAbort = null;
    this.panelView = shell.panel;
    this.capturePanel = this.panelView.capturePanel;
    this.header = shell.header;
    this.toast = shell.toast;
    shell.protection.board = this.protection;
    shell.protection.addEventListener(
      'xxii-protection-review',
      ({ detail }) => {
        if (detail?.name === 'node') this.openSettings('network');
      },
    );
    this.chatView = shell.chat;
    this.chatScroll = shell.scroll;
    this.chatMessages = this.chatScroll.messages;
    this.messageList = shell.timeline;
    this.messageList.configure({
      votingFor: (record, blocks, results) =>
        this.votingFor(record, blocks, results),
      paintReading: (id, control) => this.paintReading(id, control),
      loadFile: (file, signal) => this.loadFile(file, signal),
      saveVideo: (id) => this.saveIncomingVideo(id),
      transcriptOf: (file, load) => this.transcriptOf(file, load),
      createNote: (file, load, actions) =>
        this.media.create(file, load, actions),
      imageSource: (file, node) => {
        if (file.fileId) return fileUrlOf(file.fileId, file.name, file.chat);
        const url = this.previewCache.get(file.checksum);
        if (!url) this.observer.observe(node);
        return url;
      },
      authorFace: (author) => this.faceOf(author),
    });
    this.composerView = shell.composer;
    this.requestBar = shell.request;
    this.selectionBar = shell.thread;
    this.pickBar = shell.pick;
    this.palette = shell.palette;
    this.backdrop = shell.backdrop;
    this.menuElement = shell.menu;
    this.recordingsView = shell.recordings;
    this.overlay = {
      backdrop: this.backdrop,
      layers: {
        push: (name) => this.pushLayer(name),
        pop: (name) => this.popLayer(name),
      },
    };
    this.menu = this.menuElement.configure(this.overlay);
    this.navMenu = shell.navMenu.configure(this.overlay);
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
    this.lightbox = shell.lightbox;
    this.lightbox.loadImage = (file) => {
      if (file.fileId) {
        return Promise.resolve(fileUrlOf(file.fileId, file.name, file.chat));
      }
      const task = this.previewCache.request(file);
      this.previewCache.trim();
      return task;
    };
    this.lightbox.addEventListener('xxii-lightbox-close', () =>
      this.closeLayer('lightbox'),
    );
    this.lightbox.addEventListener('xxii-lightbox-download', ({ detail }) =>
      this.downloadFile(detail.id),
    );
    this.switcher = shell.switcher;
    this.switcher.addEventListener('xxii-switcher-select', ({ detail }) => {
      if (this.forwarding.length > 0) this.forwardTo(detail);
      else this.selectEntry(detail);
    });
  }

  setupComposer() {
    const actions = {
      reply: () => this.revealMessage(this.targetId()),
      'cancel-reply': () => this.cancelReply(),
      emoji: (anchor) => this.palette.open(anchor),
      voice: () => this.openNote('voice'),
      circle: () => this.openNote('circle'),
      mention: () => this.pickMention(),
      dictate: () => this.dictate(),
      read: (text) => this.readAloud(plainOf(text)),
      files: (files) => this.addFiles(files),
      'remove-file': (index) => this.removeFile(index),
      'voice-format': (index) => this.toggleNoteFormat(index),
      'retry-voice': (value) => this.retryPendingVoice(value),
      draft: () => this.saveDraft(),
      focus: () => this.closeSearch(),
      submit: () => this.submit(),
    };
    this.composerView.configurePending({
      forget: (root) => this.media.forget(root),
      transcriptOf: (file, load) => this.transcriptOf(file, load),
      createNote: (file, load) => this.media.create(file, load),
      createVideo: (file, circle, transcript) => {
        const save = () => this.saveVideo(file, this.chat, () => file);
        return this.media.previewVideo(file, circle, transcript, save);
      },
    });
    this.composerView.acceptsEnter = (event) => this.isSendKey(event);
    this.composerView.addEventListener('xxii-composer-action', (event) => {
      const { action, value } = event.detail;
      if (actions[action]?.(value) === false) event.preventDefault();
    });
  }

  setupChatBars() {
    const header = {
      sidebar: () => this.toggleSidebar(),
      back: () => this.closeArticle(),
      mine: () => this.jumpToReply(this.chat),
      call: () => beginCall(this),
      capture: () => this.openCapture(this.chat),
      search: () => this.toggleSearch(),
      pins: () => this.togglePanel('pins'),
      members: () => this.togglePanel('members'),
      'pin-chat': () => {
        const target = this.openTarget();
        this.setSidebarPin(target, !this.sidebarPins.has(keyOf(target)));
      },
      'shared-media': () => this.collections.openMedia(),
      'sync-settings': () => {
        const { kind, id } = this.openTarget();
        this.openHostedCatalogue(kind, id);
      },
      'edit-topic': () => this.editDescription(),
      'save-topic': (text) => this.saveDescription(text),
      'close-topic': () => this.closeDescription(),
      'close-search': () => this.closeSearch(),
      filter: (text) => {
        this.filter = text;
        this.renderMessages();
      },
    };
    const pick = {
      copy: () => this.copyPicked(),
      forward: () => this.forwardPicked(),
      delete: () => this.deletePicked(),
      close: () => this.closePicking(),
    };
    const scroll = {
      older: () => this.loadOlder(),
      latest: () => this.jumpToLatest(),
      back: () => this.goBack(),
    };
    this.header.addEventListener('xxii-chat-header-action', ({ detail }) => {
      header[detail.action](detail.value);
    });
    this.pickBar.addEventListener('xxii-pick-action', ({ detail }) => {
      pick[detail]();
    });
    this.chatScroll.addEventListener(
      'xxii-chat-scroll-action',
      ({ detail }) => {
        scroll[detail]();
      },
    );
    this.toast.addEventListener('xxii-toast-undo', () => this.runUndo());
    this.toast.addEventListener('xxii-toast-dismiss', () => {
      this.staleAnnouncer?.dismiss();
    });
    this.palette.addEventListener('xxii-emoji-pick', ({ detail }) => {
      this.insertEmoji(detail);
    });
    this.requestBar.addEventListener(
      'xxii-contact-request-action',
      ({ detail }) => {
        this.handleRequestAction(detail);
      },
    );
  }

  handleRequestAction(action) {
    const peer = this.peerOf(this.chat);
    if (action === 'accept') return void this.updateContactRequest('accepted');
    if (action === 'request') {
      return void this.updateContactRequest('requested');
    }
    if (action === 'verify') {
      return void verifyContact(this, peer).catch((error) =>
        this.report(error),
      );
    }
    if (action === 'unblock') return void this.toggleBlock(peer);
    this.updateContactRequest('declined');
    if (action === 'block') this.toggleBlock(peer);
  }

  setupSettingsEvents() {
    const { profile, network } = this.settingsScreen.pages;
    profile.addEventListener('xxii-settings-nick', ({ detail }) => {
      this.syncUsername(detail);
    });
    profile.savePhoto = (file, signal) => this.setAvatar(file, signal);
    network.addEventListener('xxii-network-switch-node', ({ detail }) => {
      this.switchNode(detail).catch((error) =>
        this.showNotification(error.message, 'warning'),
      );
    });
    network.addEventListener('xxii-network-known-peer', ({ detail }) => {
      this.mesh
        .connectKnown(detail)
        .then(() => this.showNotification('Connecting to the known device'))
        .catch((error) => this.showNotification(error.message, 'warning'));
    });
    network.addEventListener('xxii-network-flags', ({ detail }) => {
      this.saveIceFlags(detail);
    });
    network.addEventListener('xxii-network-add', (event) => {
      if (!this.addIceServer(event.detail)) event.preventDefault();
    });
    network.addEventListener('xxii-network-remove', ({ detail }) => {
      this.removeIceServer(detail);
    });
    network.addEventListener('xxii-network-hosted', ({ detail }) =>
      this.openHostedCatalogue(detail),
    );
  }

  setupEvents() {
    this.setupComposer();
    this.setupChatBars();
    this.profileRow.addEventListener('xxii-profile-version', () =>
      this.handleVersionClick(),
    );
    this.profileRow.addEventListener('xxii-profile-settings', () =>
      this.openSettings('profile'),
    );
    this.profileRow.addEventListener('xxii-profile-profile', () =>
      this.openSettings('profile'),
    );
    this.setupSettingsEvents();
    this.panelView.addEventListener('xxii-panel-close', () =>
      this.closePanel(),
    );
    this.selectionBar.addEventListener('xxii-thread-step', ({ detail }) =>
      this.stepThread(detail),
    );
    this.selectionBar.addEventListener('xxii-thread-close', () =>
      this.closeThread(),
    );
    this.messageList.addEventListener('xxii-edit-cancel', () => {
      this.cancelEdit();
    });
    this.messageList.addEventListener('xxii-edit-save', ({ detail }) => {
      this.saveEdit(detail);
    });
    this.sidebar.addEventListener('xxii-sidebar-home', () => {
      if (this.settings.isOpen) this.closeSettings();
      else if (this.app.viewName === 'dashboard') this.closeDashboard();
      else this.openDashboard();
    });
    this.sidebar.addEventListener('xxii-sidebar-invite', () =>
      this.openInvite(),
    );
    this.sidebar.addEventListener('xxii-sidebar-hosted', ({ detail }) =>
      this.openHostedCatalogue(detail),
    );
    const collections = COLLECTION_NAV.map((id) => {
      const { iconName, label } = COMMANDS[id];
      return { id, iconName, label };
    });
    this.sidebar.paintCollections(collections);
    watchActivity((items) => this.sidebar.paintActivity(items));
    this.sidebar.addEventListener('xxii-sidebar-cancel', ({ detail }) => {
      cancelActivity(detail);
    });
    this.sidebar.addEventListener('xxii-sidebar-collection', ({ detail }) =>
      COMMANDS[detail].run(this),
    );
    this.collectionsView.addEventListener('xxii-collections-close', () =>
      this.closeCollections(),
    );
    this.collectionsView.addEventListener('xxii-collections-sidebar', () =>
      this.toggleSidebar(),
    );
    this.backdrop.onclick = () => this.closeTop();

    this.chatView.addEventListener('dragover', (event) => {
      event.preventDefault();
    });
    this.chatView.addEventListener('drop', (event) => {
      event.preventDefault();
      this.addFiles(event.dataTransfer.files);
    });
    this.sidebar.createChannel = (kind, value) => this.addChannel(kind, value);

    this.sidebar.addEventListener('click', (event) => {
      this.handleNavClick(event);
    });
    this.sidebar.addEventListener('contextmenu', (event) => {
      this.handleNavContext(event);
    });
    this.sidebar.addEventListener('pointerdown', (event) => {
      this.startNavPress(event);
    });
    this.panelView.addEventListener('xxii-panel-member', ({ detail }) =>
      this.selectDirect(detail),
    );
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
    this.panelView.addEventListener('xxii-panel-pin', ({ detail }) =>
      this.handlePin(detail),
    );
    document.addEventListener('keydown', (event) => this.handleKey(event));
    document.addEventListener(
      'pointerdown',
      (event) => {
        this.pointerType = event.pointerType;
      },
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

    let pendingInvite = null;
    const openInvite = () => {
      if (!pendingInvite?.ready || !this.api?.call) return;
      const { owner, link } = pendingInvite;
      pendingInvite = null;
      if (this.userId === owner) this.presentCallLink(link);
    };

    this.on('ready', () => {
      this.session?.keepAlive(
        () => isInCall(this.callSession) || this.isRecording(),
      );
      this.since = loadSince();
      this.metacom
        .load('hosted')
        .then(() => {
          this.api.hosted.on('changed', () => this.refreshCallLink());
          this.refreshCallLink();
        })
        .catch(() => null);
      this.api.identity.on('changed', ({ reason }) => {
        pendingInvite = null;
        this.identityChanged(reason).catch((error) => this.report(error));
      });
      this.api.identity.on('upstreamReady', () => {
        this.mesh.attach().catch((error) => this.report(error));
      });
      if (this.api.personal?.state) {
        this.personalReady = this.ensureIdentity()
          .then(() => this.personal.bind(this.api.personal, window))
          .then(async () => {
            if (!this.canUsePersonal()) return;
            const profile = this.personal.refresh('profile');
            await profile.catch((error) => this.report(error));
          })
          .then(() => {
            this.updateInterface();
            this.promptNick();
          })
          .catch((error) => this.logger.log('Personal state:', error.message));
        this.composerView.input.addEventListener('blur', () => {
          this.sync?.flushAll();
          this.sync?.reconcile();
        });
      }
      if (this.link) this.startPairing();
      this.mesh.bindWorker();
      this.startDevices()?.start();
      this.settings.paintGate();
      const pair = this.takePairText();
      if (pair !== '') this.presentPair(pair);
      this.ensureIdentity()
        .then(async (ready) => {
          if (!ready) return;
          const link = readCallLink();
          if (link) {
            const invite = { owner: this.userId, link, ready: false };
            pendingInvite = invite;
            await this.personalReady;
            if (pendingInvite === invite && this.canUsePersonal()) {
              await this.personal
                .refresh('profile')
                .catch((error) => this.report(error));
            }
            invite.ready = true;
            openInvite();
          }
          const peer = contactLink();
          const message = readMessageLink();
          if (peer || message) {
            history.replaceState(history.state, '', location.pathname);
          }
          if (peer) this.offerContact(peer);
          if (message) this.openLink(message);
          if (!this.api.personal?.state) this.promptNick();
        })
        .catch((error) => this.report(error));
      this.startSync().catch((error) => this.report(error));
    });
    const avatarChanged = () => this.loadAvatar();
    this.on('remote', () => {
      this.api.files?.off('changed', avatarChanged);
      this.api.files?.on('changed', avatarChanged);
      this.bindCalls().catch((error) => this.report(error));
      openInvite();
      this.ensureIdentity()
        .then(() => this.mesh.attach())
        .catch((error) => this.report(error));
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
    this.on('protection', () => this.updateInterface());
    this.on('version', (versions) => this.showVersion(versions));
    this.on('storage', ({ message }) =>
      this.showNotification(message, 'error'),
    );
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
    onCleared(() => location.replace('/'));
    navigator.serviceWorker?.addEventListener('message', (event) =>
      this.handleWorkerMessage(event.data),
    );
    window.addEventListener('beforeunload', () => this.syncUsername());
    window.addEventListener('pagehide', ({ persisted }) => {
      this.releaseAll();
      this.sync?.flushAll();
      this.closeSpeechTools();
      const session = this.callSession;
      this.callStage?.pagehide();
      if (session) session.leave().catch((error) => this.report(error));
      if (this.panel === 'capture') this.hidePanel(false);
      this.mesh.stop();
      if (!persisted) {
        for (const direct of this.directs.values()) direct.close();
      }
    });
    window.addEventListener('pageshow', ({ persisted }) => {
      if (persisted) this.mesh.start();
    });
  }

  isOwn(author) {
    return Boolean(this.userId) && author === this.userId;
  }

  async loadIdentity() {
    const found = await this.identity.identity();
    if (!hasLocalPreferences(found?.userId ?? null)) {
      await refreshLocalPreferences().catch((error) => this.report(error));
    }
    this.userId = found?.userId ?? '';
    this.deviceId = found?.deviceId ?? '';
    this.iceCache = null;
    this.renderIce();
    this.contactBook = readBook(this.userId);
    if (this.userId) this.chat = navigationOf(this.userId);
    if (found?.enrolled) {
      this.username = '';
      this.avatar = '';
      this.avatarPhoto = '';
      this.avatarRequest = null;
      this.settingsScreen.pages.profile.nick = '';
    }
    this.updateInterface();
    return Boolean(found);
  }

  async ensureIdentity() {
    if (!this.api) await this.started;
    this.identityReady ??= this.loadIdentity();
    return this.identityReady;
  }

  chatBridge() {
    this.directChat ??= startDirectChat(this);
    return this.directChat;
  }

  async startSync() {
    const gate = globalThis.__xxiiSyncGate;
    if (gate && typeof gate.then === 'function') await gate;
    await this.ensureIdentity();
    this.chatBridge();
    this.reservations = bindReservations(this.metacom, this.identity);
    this.recordings
      .repair()
      .then(() => this.refreshRecordings())
      .catch((error) => this.report(error));
    try {
      const network = this.settingsScreen.pages.network;
      const showNode = (state) => {
        network.selectedNode = state;
        this.noteStale(state?.stale ?? null);
      };
      this.api.uplink.on('changed', showNode);
      showNode(await this.api.uplink.state());
      await Promise.all([
        bindAttachments(this.metacom),
        this.replica.bind(this.metacom),
      ]);
      this.synced = true;
      this.saveAuthor();
    } catch (error) {
      this.report(error);
    }
  }

  async switchNode(endpoint) {
    const owner = this.userId;
    if (!owner || !endpoint) return;
    const state = await this.api.uplink.state();
    const review =
      state.review?.endpoint === new URL(endpoint).origin ? state.review : null;
    const lines = [endpoint];
    if (review) {
      lines.push(`Previous key: ${review.previous}`);
      lines.push(`Replacement key: ${review.fingerprint}`);
      lines.push('Confirm this fingerprint with the node operator.');
    }
    lines.push('This device keeps its account, local data, and pending work.');
    const approved = await askConfirm({
      title: review
        ? 'Verify the replacement node key?'
        : 'Switch to this node?',
      lines,
      action: 'Switch node',
    });
    if (!approved || owner !== this.userId) return;
    await this.api.uplink.switch({
      endpoint,
      approved: true,
      fingerprint: review?.fingerprint,
    });
  }

  peerOf(pair) {
    return otherOf(pair, this.userId);
  }

  async openDirect(peer) {
    const ready = await this.ensureIdentity();
    if (!ready) throw new Error('Direct identity is unavailable');
    const pair = pairFor(this.userId, peer);
    if (pair === '') return Promise.reject(new Error('Invalid direct chat'));
    const existing = this.directs.get(pair);
    if (existing) return existing.ready;
    const { userId, deviceId } = this;
    const bridge = this.chatBridge();
    const expected = { userId, deviceId };
    const view = bridge.open({ conversation: pair, peer, expected });
    const { replica } = view;
    const direct = { pair, peer, replica, ready: null, view };
    const log = (event) => this.showChanges(event);
    const clear = () => this.scheduleRender();
    replica.on('log', log);
    replica.on('clear', clear);
    const unwatch = this.notices.watch(replica);
    direct.close = () => {
      bridge.close(view);
      replica.off('log', log);
      replica.off('clear', clear);
      unwatch();
    };
    this.directs.set(pair, direct);
    direct.ready = bridge.load(view).then(() => {
      this.scheduleRender();
      return direct;
    });
    this.scheduleRender();
    return direct.ready;
  }

  directState(view) {
    if (!this.userId || (view.userId && view.userId !== this.userId)) return;
    if (view.deviceId && view.deviceId !== this.deviceId) return;
    const previous = this.directList;
    this.directList = conversationsOf(view);
    for (const [conversation, direct] of this.directs) {
      if (this.directList.has(conversation)) continue;
      direct.close();
      this.directs.delete(conversation);
    }
    for (const item of this.directList.values()) {
      if (previous.get(item.conversation)?.state !== item.state) {
        this.refreshAuthorTrust(item.peer);
      }
      if (!OPEN.includes(item.state)) continue;
      const opening = this.openDirect(item.peer);
      opening.catch((error) => this.report(error));
      const direct = this.directs.get(item.conversation);
      if (item.state === 'open' && direct?.view && !direct.view.loaded) {
        this.chatBridge()
          .load(direct.view)
          .then(() => this.scheduleRender())
          .catch((error) => this.report(error));
      }
    }
    this.scheduleRender();
  }

  reconcileBlocks() {
    if (!this.userId || this.personal.enabled('blocked-contacts')) return;
    for (const item of this.directList.values()) {
      const { conversation, peer } = item;
      const isWanted = isBlocked(peer);
      const isSettled = item.state !== 'open' || item.blocked === isWanted;
      if (isSettled || this.blockBusy.has(conversation)) continue;
      this.blockBusy.add(conversation);
      const action = isWanted ? 'block' : 'unblock';
      this.api.direct[action]({ conversation })
        .catch((error) => this.report(error))
        .finally(() => this.blockBusy.delete(conversation));
    }
  }

  noteContacts() {
    if (!this.userId) return;
    const notices = noteLinks(this, this.mesh.links.values());
    for (const { nick, kind } of notices) {
      const name = userName(nick) || 'A contact';
      const text =
        kind === 'changed'
          ? `${name} changed identity. Verify them before trusting new messages`
          : `${name} claims an older contact. Verify them before trusting`;
      this.showNotification(text, 'warning');
    }
    if (notices.length > 0) this.scheduleRender();
  }

  replicaOf(chat) {
    if (chat === GENERAL) return this.replica;
    if (!isPair(chat)) {
      const publicChat = CHANNELS.some((entity) =>
        this.replica.keys(entity).some((id) => id === chat),
      );
      return publicChat ? this.replica : null;
    }
    const peer = this.peerOf(chat);
    if (!peer) return null;
    if (this.directList.get(chat)?.state !== 'open') {
      return null;
    }
    if (!this.directs.has(chat)) {
      this.openDirect(peer).catch((error) => this.report(error));
    }
    return this.directs.get(chat)?.replica ?? null;
  }

  saveAuthor() {
    if (!this.replica || !this.username || !this.userId) return;
    saveAuthor(this.replica, this.userId, this.username);
  }

  applyAvatar(next, local = false) {
    const avatar = isRandomId(next) ? next : '';
    if (avatar === this.avatar && !local) return;
    this.avatar = avatar;
    this.avatarPhoto = local ? avatarUrlOf(avatar) : '';
    this.avatarRequest = null;
    this.updateInterface();
    this.scheduleRender();
    if (!local) this.loadAvatar();
  }

  async loadAvatar() {
    const { avatar } = this;
    if (!avatar || this.avatarPhoto || this.avatarRequest) return;
    const request = { avatar };
    this.avatarRequest = request;
    try {
      const result = await this.api.protectedfiles.fetch({ fileId: avatar });
      if (this.avatarRequest !== request || result.state !== 'complete') return;
      this.avatarPhoto = avatarUrlOf(avatar);
      this.updateInterface();
      this.scheduleRender();
    } catch {
      return;
    } finally {
      if (this.avatarRequest === request) this.avatarRequest = null;
    }
  }

  async setAvatar(file, signal) {
    const expected = { userId: this.userId, deviceId: this.deviceId };
    if (!expected.userId || !expected.deviceId) {
      throw new Error('Device identity is unavailable');
    }
    const check = () => {
      signal?.throwIfAborted();
      const { userId, deviceId } = this;
      if (userId !== expected.userId || deviceId !== expected.deviceId) {
        throw new Error('The account has changed');
      }
      if (!this.canSetAvatar()) {
        throw new Error('Personal storage is unavailable');
      }
    };
    await this.personalReady;
    check();
    const photo = file ? await avatarOf(file) : null;
    check();
    let avatar = '';
    if (photo) {
      const { fileId } = await addProtectedFile(this.metacom, photo, {
        expected,
        name: PHOTO_NAME,
        kind: 'image',
        width: PHOTO_SIDE,
        height: PHOTO_SIDE,
      });
      if (!isRandomId(fileId)) {
        throw new Error('The photo could not be stored');
      }
      avatar = fileId;
    }
    check();
    const fields = { avatar };
    await this.personal.act('profile', { type: 'set', fields });
    check();
    if (this.personal.read('profile').avatar !== avatar) {
      throw new Error('Could not confirm your profile photo');
    }
    this.applyAvatar(avatar, true);
    this.publishProfilePhoto(photo, expected).catch((error) => {
      this.logger.log('Profile photo:', error.message);
    });
  }

  publishProfilePhoto(photo, expected) {
    const publish = async () => {
      const current = () =>
        this.userId === expected.userId && this.deviceId === expected.deviceId;
      if (!current()) return;
      const { settings } = await this.api.protectedfiles.state();
      if (!current() || settings.profile === 'local') return;
      const { resources, connection } = await this.api.hosted.state();
      const offline = connection === 'offline';
      const selected = resources.filter(
        ({ state, writable }) =>
          (state === 'selected' && writable) ||
          (offline && state === 'pending'),
      );
      if (!current() || selected.length === 0) return;
      const bytes = photo ? await storeFile(photo, expected) : null;
      const timestamp = Date.now();
      for (const { scope, id: chat } of selected) {
        if (!current()) return;
        const author = expected.userId;
        const target = await profilePhotoId(scope, author);
        const previous = this.replica.get(target);
        if (!bytes && !previous?.active) continue;
        const fields = {
          chat,
          author,
          timestamp,
          active: bytes !== null,
          checksum: bytes?.checksum ?? '',
          size: bytes?.size ?? 0,
          width: PHOTO_SIDE,
          height: PHOTO_SIDE,
        };
        const entity = PROFILE_PHOTO;
        const proof =
          previous?.proof ??
          (
            await this.api.authorship.sign({
              entity,
              id: target,
              fields: fieldsOf(entity, fields),
            })
          ).proof;
        if (!current()) return;
        try {
          await this.replica.assign(entity, target, { ...fields, proof });
        } catch (error) {
          const code = error?.code ?? error?.message;
          if (!offline || code !== 'hosting/unavailable') throw error;
        }
      }
    };
    const next = (this.photoUpdates ?? Promise.resolve()).then(publish);
    this.photoUpdates = next.catch(() => {});
    return next;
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
    const reader = this.userId;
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
    const isTheirs = !this.isOwn(record.author) && !isDeleted(record);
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
      const pair = pairOf(this.userId, peer);
      const replica = this.directs.get(pair)?.replica;
      if (!replica) continue;
      const at = this.hidden.hiddenAt('contacts', peer);
      const isBack = isReturning(replica, pair, this.userId, at);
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
    return repliesToMe(records, this.userId, readAt);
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
    const category = 'read-marks';
    const t = Date.now();
    if (this.canUsePersonal()) {
      this.personal.write(category, { type: 'mark', key: this.chat, t });
    }
    this.readAt.set(this.chat, t);
    this.unread.set(this.chat, 0);
    this.markDirectRead(this.chat);
  }

  markDirectRead(chat) {
    const replica = this.directs.get(chat)?.replica;
    if (!this.directChat || !replica) return;
    const ids = [];
    for (const id of replica.keys('message')) {
      if (!this.isOwn(replica.get(id).author)) ids.push(id);
    }
    this.directChat.markRead(chat, ids).catch((error) => this.report(error));
  }

  handleStorage({ key }) {
    if (this.settings?.isOpen) this.settings.sync(key);
    if (key === SIDEBAR_KEY || key === null) {
      const hidden = readSetting(SIDEBAR_KEY, '') === 'hidden';
      this.app.setSidebarHidden(hidden);
    }
    if (key === null || key.startsWith(BOOK_KEY)) {
      this.contactBook = readBook(this.userId);
      this.scheduleRender();
    }
    if (key === ICE_KEY || key === null) {
      this.iceCache = null;
      this.renderIce();
    }
  }

  checkDraftConflicts() {
    const found = this.sync?.conflicts() ?? [];
    this.devicesController?.paintDrafts();
    const signature = found.map(({ chat }) => chat).join();
    if (signature === this.conflictSignature) return;
    this.conflictSignature = signature;
    if (found.length === 0) return;
    const text = 'Choose a draft in Profile → Linked devices.';
    this.showNotification(text, 'warning');
  }

  resetView() {
    this.logger.log('Local copy cleared');
    this.chat = GENERAL;
    this.dropArticle();
    this.quotes.clear();
    this.fragments.clear();
    this.forget(new Map());
    this.cache.clear();
    this.trusted.clear();
    this.dropPreviews();
    saveNavigation(this.userId, GENERAL);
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
    this.reconcileBlocks();
    this.unread = this.countUnread();
    this.mine = this.countMine();
    this.markRead(isAtBottom);
    const contacts = this.renderContacts();
    this.renderChannels();
    this.renderMessages(isAtBottom);
    this.renderPanel(contacts);
    this.renderComposer();
    this.updateTitle();
    this.callStage?.paintCounts();
  }

  updateTitle() {
    let total = 0;
    for (const count of this.unread.values()) total += count;
    const title = total > 0 ? `(${total}) ${TITLE}` : TITLE;
    this.refreshDashboard();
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
      const { id } = author;
      if (!isStrongId(id)) continue;
      const contact = contactOf(id);
      contact.nick = author.nick;
      contact.avatar = author.avatar;
    }
    for (const { userId, nick } of contactsOf(this.contactBook)) {
      const contact = contactOf(userId);
      if (!contact.nick) contact.nick = nick;
    }
    for (const entry of this.mesh.peers.values()) {
      const user = entry.userId;
      if (!isStrongId(user)) continue;
      const contact = contactOf(user);
      contact.nick = entry.nick;
      contact.status = betterStatus(contact.status, entry.status);
      contact.time = Math.max(contact.time ?? 0, entry.seen ?? 0);
    }
    for (const direct of this.directs.values()) {
      const contact = contactOf(direct.peer);
      const last = activityOf(direct.replica).get(direct.pair) ?? 0;
      if (last > 0) contact.time = last;
    }
    for (const link of this.mesh.links.values()) {
      const user = this.userOfDevice(link.remote);
      if (link.connected && user !== '') contactOf(user).status = 'linked';
    }
    if (this.canUsePersonal()) {
      for (const { key, name } of this.personal.read('contacts')) {
        if (!isStrongId(key) || contacts.has(key)) continue;
        const contact = contactOf(key);
        contact.nick = name;
        contact.imported = true;
      }
    }
    contacts.delete(this.userId);
    for (const contact of contacts.values()) {
      if (!contact.nick) contact.nick = shortId(contact.peer);
    }
    return Array.from(contacts.values()).toSorted(byStatus);
  }

  userOfDevice(device) {
    const principal = this.mesh.links.get(device)?.principal;
    return principal?.perms.includes('read-direct') ? principal.userId : '';
  }

  nickMap() {
    const nicks = new Map();
    for (const author of listAuthors(this.replica)) {
      nicks.set(author.id, author.nick);
    }
    for (const entry of this.mesh.peers.values()) {
      if (isStrongId(entry.userId)) nicks.set(entry.userId, entry.nick);
    }
    nicks.set(this.userId, 'you');
    return nicks;
  }

  renderContacts() {
    const contacts = this.listContacts();
    const online = contacts.filter((contact) => contact.status !== 'offline');
    const reachable = online.filter((contact) => contact.status !== 'unknown');
    this.profileRow.countPeers(reachable.length);
    const isShown = (contact) => !this.hidden.has('contacts', contact.peer);
    const shown = contacts.filter(isShown);
    const photos = new Map();
    for (const id of this.replica.keys(PROFILE_PHOTO)) {
      const photo = this.replica.get(id);
      if (!photo) continue;
      const previous = photos.get(photo.author);
      if (
        !previous ||
        photo.timestamp > previous.timestamp ||
        (photo.timestamp === previous.timestamp && id < previous.id)
      ) {
        photos.set(photo.author, { ...photo, id });
      }
    }
    this.profilePhotos = photos;
    const rows = shown.map((contact) => {
      const photo = photos.get(contact.peer);
      const avatar = photo?.active
        ? this.photoPreviews.get(photo.checksum)
        : '';
      return this.contactRow({ ...contact, avatar });
    });
    this.sidebar.paintContacts(rows);
    const visible = this.sidebar.querySelectorAll('.contact-item[data-peer]');
    for (const row of visible) {
      const photo = photos.get(row.dataset.peer);
      if (!photo?.active) {
        delete row.dataset.photoChecksum;
        continue;
      }
      row.dataset.photoChecksum = photo.checksum;
      if (this.photoPreviews.get(photo.checksum)) continue;
      const media = { ...photo, mime: 'image/jpeg', name: PHOTO_NAME };
      this.photoPreviews.request(media).catch(() => {});
    }
    return contacts;
  }

  navRow(chat, id, kind, name, time) {
    const call = kind === 'feed' ? null : this.liveOf(chat);
    return {
      chat,
      id,
      kind,
      name,
      time,
      active: chat === this.chat,
      pinned: this.sidebarPins.has(keyOf({ kind, id })),
      unread: this.unreadOf(chat),
      replies: this.repliesCount(chat),
      call: call?.count ?? null,
    };
  }

  contactRow(contact) {
    const { peer, nick, status, avatar } = contact;
    const pair = pairOf(this.userId, peer);
    const state = this.contactState(pair);
    const time = state === 'incoming' ? 'request' : dayOf(contact.time);
    const row = this.navRow(pair, peer, 'contact', nick, time);
    const statusLabel = contact.imported
      ? 'unverified address'
      : STATES[status];
    return { ...row, status, avatar, statusLabel };
  }

  renderChannels() {
    const activity = activityOf(this.replica);
    const lists = { feed: [], chat: [] };
    for (const entity of CHANNELS) {
      for (const channel of listChannels(this.replica, entity)) {
        if (this.isHiddenChat(channel.id)) continue;
        const { id } = channel;
        const time = dayOf(activity.get(id) ?? channel.created);
        const row = this.navRow(id, id, entity, channel.name, time);
        row.icon = channel.icon ?? ICONS.chat;
        lists[entity].push(row);
      }
    }
    this.sidebar.paintChannels(lists);
  }

  currentView() {
    const { chat } = this;
    const replica = this.replicaOf(chat);
    if (!replica || this.contactState(chat)) {
      return {
        replica,
        attachments: new Map(),
        reactions: new Map(),
        votes: new Map(),
        nicks: new Map(),
        ...threadsOf(null, chat),
      };
    }
    const attachments = attachmentsOf(replica, chat);
    const reactions = reactionsOf(replica, chat);
    const nicks = this.nickMap();
    const threads = threadsOf(replica, chat);
    const votes = votesOf(replica, chat, this.userId);
    return { replica, attachments, reactions, votes, nicks, ...threads };
  }

  isAtBottom() {
    const box = this.chatMessages;
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
    return distance < BOTTOM_PX;
  }

  prove(replica, entity, id) {
    const sign = this.api.authorship?.sign;
    if (!this.userId || !sign) return;
    const fields = fieldsOf(entity, replica.get(id));
    sign({ entity, id, fields })
      .then(({ proof }) => {
        if (replica.get(id)) replica.assign(entity, id, { proof });
      })
      .catch((error) => this.report(error));
  }

  async createTimelineRecord(replica, record) {
    const { id, chat } = record;
    if (isPair(chat)) {
      if (!this.peerOf(chat)) {
        throw new Error('This conversation is not available');
      }
      const { id: target, ...fields } = record;
      for (const name of Object.keys(fields)) {
        if (fields[name] === undefined) delete fields[name];
      }
      return this.api.direct
        .post({ conversation: chat, id: target, fields })
        .then(() => target);
    }
    if (isPost(record)) {
      await createPost(replica, record);
      this.prove(replica, 'post', id);
    } else {
      await createMessage(replica, record);
      this.prove(replica, 'message', id);
    }
    return id;
  }

  statusOf(message) {
    if (message.kind) return { delivery: '', trust: '' };
    const chat = message.chat ?? message.feed;
    const isOwn = this.isOwn(message.author);
    if (isPair(chat)) {
      const state = isOwn && this.directChat?.deliveryOf(chat, message.id);
      return { delivery: state ? deliveryLabel(state) : '', trust: '' };
    }
    return { delivery: '', trust: this.trustOf(message) };
  }

  trustOf(message) {
    const { id, proof, author } = message;
    const entity = isPost(message) ? 'post' : 'message';
    const verify = this.api.authorship?.verify;
    if (typeof proof !== 'string' || !isStrongId(author) || !verify) {
      return 'unverified';
    }
    const fields = fieldsOf(entity, message);
    const binding = JSON.stringify([entity, fields, proof]);
    const known = this.trusted.get(id);
    if (known?.binding === binding) return known.trust;
    const entry = { author, binding, trust: 'unverified' };
    this.trusted.set(id, entry);
    verify({ proof, entity, id, record: fields })
      .then(({ trust }) => {
        if (trust !== 'verified' || this.trusted.get(id) !== entry) return;
        entry.trust = '';
        this.scheduleRender();
      })
      .catch((error) => {
        if (this.trusted.get(id) === entry) this.trusted.delete(id);
        this.report(error);
      });
    return entry.trust;
  }

  refreshAuthorTrust(userId) {
    let changed = false;
    for (const [id, entry] of this.trusted) {
      if (entry.author !== userId) continue;
      this.trusted.delete(id);
      changed = true;
    }
    if (changed) this.scheduleRender();
  }

  detailsOf(message, view) {
    const { id, replyTo, quote: fragment } = message;
    const isArticle = id === this.article;
    const threadRoot = threadRootOf(view, id, this.article);
    const hasCounter = threadRoot === id || (isPost(message) && !isArticle);
    const replyCount = hasCounter ? threadSize(view.replies, id) : 0;
    const quote = fragment && replyTo ? quoteOf(replyTo, view, fragment) : null;
    const isGone = isDeleted(message);
    const attached = view.attachments.get(id) ?? [];
    const files = isGone ? [] : attached;
    const byReaction = isGone ? null : view.reactions.get(id);
    const reactions = this.summarize(byReaction, view.nicks);
    const votes = isGone ? null : view.votes.get(id);
    const isContinued = false;
    const isThreadContinued = false;
    const { delivery, trust } = this.statusOf(message);
    return {
      delivery,
      trust,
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
    const box = this.chatMessages;
    const previousEnd = box.scrollHeight - box.clientHeight;
    const view = this.currentView();
    view.shown = this.shownOf(view);
    this.view = view;
    const isArticleShown = view.records.has(this.article);
    const limit = isArticleShown ? Infinity : this.limit;
    const visible = view.shown.slice(-limit);
    const active = document.activeElement;
    const focused = isItem(active) ? active.dataset.id : '';
    const voteFocus = this.messageList.voteFocus(active);
    const editorFocused = this.messageList.editorFocused;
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
        const section = this.messageList.day(key, message.timestamp, parts);
        nodes = [section.firstChild];
        parts.push({ key, section, nodes });
        previous = null;
      }
      if (!isMarked && this.isNew(message)) {
        nodes.push(this.messageList.label('new-divider', 'new messages'));
        isMarked = true;
        previous = null;
      }
      if (message.kind === 'call') {
        const recorded = links.get(message.id) ?? [];
        const view = this.callCardView(message, recorded);
        const create = () => this.messageList.createCallCard(view);
        nodes.push(this.placeCard(message.id, view, cache, create));
        previous = null;
        continue;
      }
      if (message.kind === 'recording') {
        const view = this.recordingCardView(message);
        const create = () => this.messageList.createRecordingCard(view);
        nodes.push(this.placeCard(message.id, view, cache, create));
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
      nodes.push(this.messageList.label('replies-divider', count));
      previous = null;
    }
    this.forget(cache);
    this.cache = cache;
    const empty = parts.length === 0 ? this.emptyTimelineText() : '';
    this.messageList.reconcile(parts, empty);
    this.previewCache.trim();
    if (this.editing) this.placeEditor();
    if (editorFocused && this.editing) this.messageList.focusEditor();
    const hasOlder = view.shown.length > limit;
    this.chatScroll.hasOlder = hasOlder;
    this.renderHeader(view);
    // A redraw at the same extent must preserve a scroll already in progress.
    if (isAtBottom) {
      const end = box.scrollHeight - box.clientHeight;
      if (end !== previousEnd) box.scrollTop = end;
    }
    this.renderSelection();
    this.renderPicked();
    this.updateJump();
    if (focused) this.selectById(focused, false);
    if (voteFocus && !active.isConnected) {
      this.messageList.focusVote(voteFocus.id, voteFocus.choice);
    }
    this.revealLinked();
  }

  isNew(message) {
    const { chat, at } = this.divider;
    const author = message.kind === 'call' ? message.host : message.author;
    const isOthers = !this.isOwn(author);
    const isTimeline = chat === this.chat && !this.article;
    return isTimeline && isOthers && message.timestamp > at;
  }

  messageElement(message, details, cache) {
    const { trust } = details;
    const key = JSON.stringify([
      { ...message, proof: undefined },
      { ...details, trust: undefined },
    ]);
    const cached = this.cache.get(message.id);
    const element =
      cached?.key === key
        ? this.observePending(cached.element)
        : this.messageList.createRecord(message, details, this.userId);
    if (cached && cached.element !== element) {
      retainTranscripts(cached.element, element);
    } else if (cached && cached.trust !== trust) {
      this.messageList.paintTrust(element, trust);
    }
    cache.set(message.id, { key, element, trust });
    return element;
  }

  forget(cache) {
    for (const [id, { element }] of this.cache) {
      if (cache.get(id)?.element === element) continue;
      this.media.forget(element);
      stopTranscription(element);
      this.messageList.ignoreImages(element, this.observer);
    }
  }

  emptyTimelineText() {
    const isFeedOpen = this.channelEntity() === 'feed';
    return isFeedOpen
      ? 'No posts yet: the first line of a post is its title'
      : 'No messages yet, say hello 👋';
  }

  isMatch(message, view) {
    const nick = userName(message.nick);
    const title = message.title ?? '';
    const content = message.content ?? '';
    const names = (message.names || '').split(', ').map(userName).join(', ');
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
    const nick = peer === this.userId ? '' : this.nickMap().get(peer);
    return userName(nick || shortId(peer));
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
    const linked = this.mesh.reachable().some(({ userId }) => userId === peer);
    return linked ? 'Direct device connected' : DIRECT_ENCRYPTION.label;
  }

  renderHeader(view) {
    const root = view.records.get(this.article);
    const isFeed = this.channelEntity() === 'feed';
    const live = isFeed ? null : this.liveOf(this.chat);
    this.header.paint({
      chat: this.chat,
      title: this.chatName(),
      info: root ? articleInfo(view) : this.chatDescription(view.items),
      article: Boolean(root),
      editable: !root && this.canDescribe(),
      pinned: this.sidebarPins.has(keyOf(this.openTarget())),
      sync: !isPair(this.chat),
      replies: this.repliesCount(this.chat),
      call: {
        count: live?.count ?? null,
        hidden: isFeed || Boolean(this.contactState(this.chat)),
      },
    });
  }

  liveOf(chat) {
    for (const item of this.liveCalls.values()) {
      if (item.chat === chat) return item;
    }
    return null;
  }

  placeCard(id, view, cache, create) {
    const key = cardKey(view);
    const saved = this.cache.get(id);
    const element = saved?.key === key ? saved.element : create();
    cache.set(id, { key, element });
    return element;
  }

  callCardView(record, recorded = []) {
    const live = this.liveCalls.get(record.id) ?? null;
    const watch =
      recorded.length === 0
        ? null
        : { label: callLinkText(recorded.length), ids: recorded.join(',') };
    return {
      id: record.id,
      label: callLabel(record, live),
      action: callAction(record, live),
      watch,
    };
  }

  recordingCardView(record) {
    const watch = this.localRecordings.has(record.id)
      ? { label: '▶ watch', ids: record.id }
      : null;
    return {
      id: record.id,
      label: recordingLabel(record, this.liveCalls.has(record.call)),
      watch,
    };
  }

  createCallCard(record, recorded = []) {
    const view = this.callCardView(record, recorded);
    return this.messageList.createCallCard(view);
  }

  createRecordingCard(record) {
    const view = this.recordingCardView(record);
    return this.messageList.createRecordingCard(view);
  }

  renderComposer() {
    this.paintContactRequest();
    const isPostMode = this.isPostMode();
    const quote = this.currentQuote();
    const root = this.view?.records.get(this.article);
    const recipient = this.view?.records.get(this.targetId());
    const to = recipient?.nick || root?.nick;
    const noun = isPostMode ? 'post' : 'message';
    const target = to
      ? `reply to ${userName(to)}`
      : `new ${noun} to ${this.chatName()}`;
    const nick = userName(this.username) || 'set your nick first';
    const hint = isPostMode ? ', first line is the title, Ctrl+Enter' : '';
    const keys = this.callStage?.inCall ? ' · Ctrl D mic · Ctrl E camera' : '';
    const inThread = quote && this.threads.items(this.view).includes(quote.id);
    this.composerView.paint({
      placeholder: target,
      maxLength: isPostMode ? TEXT_LENGTH : MAX_LENGTH,
      info: `${nick}${hint}${keys}`,
      reply: quote && {
        prefix: inThread ? '↩ to thread:' : 'reply to',
        author: userName(quote.nick),
        text: quote.text,
        hasQuote: this.fragments.has(this.chat),
      },
    });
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
    const author = this.userId;
    const id = await voteIdOf(message, author, choice);
    if (this.contactState(chat)) return;
    const replica = this.replicaOf(chat);
    const record = replica?.get(message);
    if (!record || isDeleted(record) || containerOf(record) !== chat) return;
    const choices = choicesOf(parseMarkdown(videoContent(record)));
    if (![...choices.values()].some(({ key }) => key === choice.key)) return;
    if ((replica.get(id)?.active === true) === active) return;
    const { label, occurrence } = choice;
    const fields = { chat, message, author, label, occurrence, active };
    if (isPair(chat)) {
      await this.mutateDirect(chat, 'vote', id, fields);
    } else {
      setVote(replica, id, fields);
    }
  }

  summarize(byReaction, nicks) {
    if (!byReaction) return [];
    const summary = [];
    for (const reaction of Object.keys(REACTIONS)) {
      const authors = byReaction.get(reaction);
      if (!authors?.size) continue;
      const names = Array.from(authors, (id) =>
        id === this.userId ? 'you' : userName(nicks.get(id) ?? shortId(id)),
      );
      const mine = authors.has(this.userId);
      const count = authors.size;
      summary.push({ reaction, count, mine, names: names.toSorted() });
    }
    return summary;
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

  get previews() {
    return this.previewCache.urls;
  }

  previewPins() {
    const used = new Set();
    const list = this.messageList;
    if (list) {
      const nodes = list.querySelectorAll('.image[data-checksum]');
      for (const node of nodes) used.add(node.dataset.checksum);
    }
    const open = this.lightbox?.isOpen ? this.lightbox.file : null;
    if (open?.checksum) used.add(open.checksum);
    return used;
  }

  previewOf(file) {
    return this.previewCache.request(file);
  }

  rememberPreview(checksum, url) {
    this.previewCache.remember(checksum, url);
  }

  dropPreviews() {
    this.previewCache.drop();
    this.photoPreviews.drop();
  }

  observePending(element) {
    this.messageList.watchImages(element, this.observer);
    return element;
  }

  fileStored(checksum) {
    this.media.fileStored(checksum);
    this.previewCache.stored(checksum, () => {
      for (const files of this.view?.attachments.values() ?? []) {
        const file = files.find((item) => item.checksum === checksum);
        if (file) return file;
      }
      return null;
    });
  }

  handleMessageClick(event) {
    const { target } = event;
    const mention = target.closest('a[href^="/?mention="]');
    if (mention && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      const peer = new URL(mention.href).searchParams.get('mention');
      if (isContactPeer(peer) && peer !== this.userId) this.selectDirect(peer);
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
    const kind = item ? this.messageList.kind(item) : '';
    if (this.picked) {
      if (kind === 'message') this.togglePick(id, event.shiftKey);
      return;
    }
    if (kind === 'post') return void this.openArticle(id);
    const isMessage = kind === 'message';
    if (isMessage && event.detail > 1) return;
    if (isMessage && this.isSearching()) return void this.openFound(id);
    this.clickThread(isMessage ? id : '');
  }

  mineOf(id) {
    const mine = new Set();
    const byReaction = this.view?.reactions.get(id);
    if (!byReaction) return mine;
    for (const reaction of byReaction.keys()) {
      if (byReaction.get(reaction).has(this.userId)) mine.add(reaction);
    }
    return mine;
  }

  startPress(event) {
    const controls = '.message-editor, .speech-transcript, .video-attachment';
    if (event.target.closest(`${controls}, [data-attachment]`)) {
      return;
    }
    const item = event.target.closest(ITEMS);
    if (!item?.dataset.id) return;
    const canSwipe = this.messageList.kind(item) === 'message';
    this.press.start(event, item, canSwipe);
  }

  handleContextMenu(event) {
    if (event.target.closest('.message-editor, .speech-transcript')) return;
    const item = event.target.closest(ITEMS);
    if (!item?.dataset.id) return;
    if (this.menu.isLifted) return void event.preventDefault();
    const attachment = event.target.closest('[data-attachment]');
    if (attachment) {
      event.preventDefault();
      this.press.cancel();
      const { clientX: x, clientY: y } = event;
      const anchor = attachment.querySelector('.attachment-menu');
      const place = !x && !y && anchor ? { anchor } : { point: { x, y } };
      return void this.openAttachmentMenu(item, attachment, place);
    }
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

  toggleMenuAt(button) {
    if (button.getAttribute('aria-expanded') === 'true') {
      return void this.closeMenu();
    }
    const item = button.closest(ITEMS);
    const isShown = button.offsetParent !== null;
    if (isShown) return void this.openMenu(item, { anchor: button }, false);
    this.openMenu(item, pointBelow(item), false);
  }

  openMenuFor(item) {
    this.openMenu(item, pointBelow(item), false);
    this.menu.focus();
  }

  toggleAttachmentMenu(button) {
    if (button.getAttribute('aria-expanded') === 'true') {
      return void this.closeMenu();
    }
    const item = button.closest(ITEMS);
    const attachment = button.closest('[data-attachment]');
    this.openAttachmentMenu(item, attachment, { anchor: button });
  }

  openAttachmentMenu(item, attachment, place) {
    const { id } = item.dataset;
    const fileId = attachment.dataset.attachment;
    const file = this.view?.attachments
      .get(id)
      ?.find(({ id }) => id === fileId);
    if (!file) return;
    const entries = [];
    if (isVideoFile(file)) entries.push(['save-video', 'Save', 'bookmark']);
    entries.push(['download', 'Download', 'download']);
    const items = entries.map(([action, label, icon]) => ({
      action,
      label,
      glyph: createIcon(icon),
      file: fileId,
    }));
    this.menuFragment = '';
    this.messageList.aim(item);
    this.menu.open({
      ...place,
      id,
      items,
      label: 'Attachment actions',
      select: (entry, button) => this.chooseMenuItem(button, id, false),
      close: (reason) => this.menuDismissed(reason),
    });
    this.updateBackdrop();
  }

  openMenu(item, place, isLifted, fragment = fragmentOf(item.dataset.id)) {
    const { id } = item.dataset;
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const spot = this.settleFound(item, place);
    this.menuFragment = fragment;
    const items = this.menuItems(item);
    const mine = this.mineOf(id);
    this.messageList.aim(item);
    const anchor = spot.anchor ?? null;
    const point = anchor ? null : spot;
    const reactions = createReactionButtons;
    const select = (entry, button) => this.chooseMenuItem(button, id, isLifted);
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
    const kind = this.messageList.kind(item);
    const items = [];
    if (kind === 'post') {
      items.push({ action: 'article', label: 'Open post' });
    } else {
      items.push({ action: 'reply', label: 'Reply' });
      items.push({ action: 'reply-quote', label: 'Quote' });
    }
    if (this.isOwn(record?.author) && isPost(record)) {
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
      action: 'bookmark',
      label: saved ? 'Remove bookmark' : 'Bookmark',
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
    for (const entry of items) {
      const named = MENU_GLYPHS[entry.action];
      if (named) {
        entry.glyph = createIcon(named);
        continue;
      }
      const action = entry.action === 'reply' ? 'reply-hover' : entry.action;
      entry.glyph = toolIcon(action);
    }
    return items;
  }

  commentStudio(record) {
    const stage = this.callStage;
    const session = stage?.session;
    if (!stage?.inCall || !stage.studio?.enabled || !session?.chat) return null;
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
    const isOwn = this.isOwn(record?.author);
    const tools = [
      { action: 'share', label: 'Share' },
      { action: 'forward', label: 'Forward' },
      { action: 'edit', label: 'Edit', isOwn: true },
      { action: 'delete', label: 'Delete', isOwn: true },
      { action: 'pick', label: 'Select' },
    ];
    return tools.filter((tool) => isOwn || !tool.isOwn);
  }

  chooseMenuItem(button, id, isLifted) {
    const { action } = button.dataset;
    const run = () => MESSAGE_ACTIONS[action](this, id, button);
    if (LAYER_ACTIONS.includes(action) && isLifted) this.afterPop(run);
    else run();
  }

  closeMenu() {
    if (!this.menu.isOpen) return;
    const hasFocus = this.menu.hasFocusedItem;
    const id = this.menu.target;
    this.hideMenu();
    if (hasFocus) this.selectById(id);
  }

  menuDismissed(reason) {
    if (CLOSING_REASONS.includes(reason)) return void this.closeMenu();
    this.hideMenu();
  }

  hideMenu() {
    this.menu.close();
    this.messageList.aim(null);
    this.updateBackdrop();
  }

  updateBackdrop() {
    const isShown = this.menu.isModal || this.switcher.isOpen;
    this.backdrop.classList.toggle('hidden', !isShown);
  }

  pushLayer(name) {
    this.afterPop(() => {
      history.pushState({ layer: name }, '');
      this.layers.push(name);
    });
  }

  ensureLayer(name) {
    this.afterPop(() => {
      if (!this.layers.includes(name)) this.pushLayer(name);
    });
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
      const isHidden = this.app.toggleSidebarHidden();
      return void writeSetting(SIDEBAR_KEY, isHidden ? 'hidden' : '');
    }
    if (this.app.menuOpen) return void this.closeLayer('sidebar');
    this.app.menuOpen = true;
    this.pushLayer('sidebar');
  }

  closeSidebar() {
    if (this.app.menuOpen) this.closeLayer('sidebar');
  }

  settingsHooks() {
    const hooks = {
      pushLayer: (name) => this.ensureLayer(name),
      closeLayer: (name) => this.closeLayer(name),
      close: () => this.closeSettings(),
      open: (section) => this.openSettings(section),
      sidebar: () => this.toggleSidebar(),
      closeSidebar: () => this.closeSidebar(),
      isNarrow: () => isNarrow(),
      devices: () => this.preferences.refresh(),
      preview: (isOn) => this.preferences.setPreview(isOn),
      personId: () => this.userId,
      device: () => this.deviceId,
      copy: (text, notice = 'Copied') => this.writeClipboard(text, notice),
      library: () => this.openLibrary(),
      about: () => this.aboutState(),
      versionAction: () => this.handleVersionClick(),
      install: () => this.install(),
      clear: () => this.clearDatabase(),
      delete: () => this.deleteRecordings(),
      reset: () => this.resetSettings(),
      wipe: () => this.clearDevice(),
      session: () => this.session,
      notify: (text) => this.showNotification(text),
      personal: this.personal,
      measureRecordings,
      storageDetails: (signal) => this.measureStorage(signal),
      isRecording: () => this.isRecording(),
      isOffline: () => !navigator.onLine || !this.connected,
    };
    const identity = () => this.resetIdentity();
    const synced = () => this.resetSettings('all');
    Object.defineProperties(hooks, {
      synced: {
        get: () => (this.personal.enabled() ? synced : undefined),
        enumerable: true,
      },
      identity: {
        get: () => (this.identity ? identity : undefined),
        enumerable: true,
      },
      linked: {
        get: () => this.startDevices(),
        enumerable: true,
      },
    });
    return hooks;
  }

  get link() {
    return this.api?.link?.state ? this.api.link : null;
  }

  startPairing() {
    this.pairingController ??= createPairingController({
      api: this.link,
      panel: this.settings.devices.querySelector('xxii-pairing'),
      reveal: () => {
        const { isOpen, section, isHidden } = this.settings;
        if (!isOpen || section !== 'profile' || isHidden) {
          this.openSettings('profile');
        }
      },
      copy: (value, notice) => this.writeClipboard(value, notice),
      addresses: () => {
        const owner = this.userId;
        return addressesOf(readBook(owner), owner) ?? undefined;
      },
    });
    return this.pairingController;
  }

  startDevices() {
    if (!this.link || !this.api.devices?.overview) return null;
    this.devicesController ??= createDevicesController({
      api: this.api,
      identity: this.identity,
      copy: (text, notice) => this.writeClipboard(text, notice),
      notify: (text) => this.showNotification(text),
      ask: askConfirm,
      openPairing: (mode) => this.openPairing(mode),
      resetIdentity: () => this.resetIdentity(),
      drafts: {
        list: () => this.sync?.conflicts() ?? [],
        resolve: (chat, version) => this.sync.resolve(chat, version),
      },
    });
    return this.devicesController;
  }

  openPairing(mode = 'link', text = '') {
    return this.startPairing().open(mode, text);
  }

  presentPair(fragment) {
    if (this.link) return void this.openPairing('join', fragment);
    this.showNotification('Linked devices are unavailable', 'warning');
  }

  async identityChanged(reason) {
    if (this.collectionsView.querySelector('[data-hosted-catalogue]')) {
      this.closeCollections();
    }
    await this.refreshIdentity();
    if (reason === 'enroll' || reason === 'recover') {
      this.showNotification('This device now uses the linked account');
    }
    this.emit('identity', await this.identity.sync());
  }

  async refreshIdentity() {
    this.mesh.stop();
    this.closeCall().catch((error) => this.report(error));
    this.ring.stop(this.ring.call);
    this.liveCalls.clear();
    this.callBook = null;
    this.callToken = '';
    this.media.close();
    this.closeSpeechTools();
    for (const files of this.pending.values()) {
      for (const file of files) this.noteInfo.get(file)?.controller?.abort();
    }
    this.pending.clear();
    this.quotes.clear();
    this.fragments.clear();
    this.dropEdit();
    this.settings.appearance.resetIdentity();
    this.preferences.resetIdentity();
    this.userId = '';
    this.deviceId = '';
    this.identityReady = null;
    for (const direct of this.directs.values()) direct.close();
    this.directs.clear();
    this.directList.clear();
    this.trusted.clear();
    this.drafts = new Map();
    this.mentionDrafts = new Map();
    this.readAt = new Map();
    this.sidebarPins = new Map();
    this.username = '';
    this.settingsScreen.pages.profile.nick = '';
    this.avatar = '';
    this.avatarPhoto = '';
    this.avatarRequest = null;
    this.updateInterface();
    this.restoreDraft();
    if (isPair(this.chat)) this.selectChat(GENERAL);
    try {
      await this.ensureIdentity();
      this.saveAuthor();
      this.directState(await this.api.direct.state());
    } finally {
      this.mesh.start();
      this.scheduleRender();
    }
  }

  enterView(view) {
    this.closeSearch();
    this.closeSidebar();
    this.palette.close();
    if (this.callStage?.mode === 'call') this.callStage.collapse();
    this.closeViews(view);
  }

  closeViews(keep = '') {
    if (keep !== 'settings') this.closeSettings();
    if (keep !== 'recordings') this.closeRecordings();
    if (keep !== 'collections') this.closeCollections();
    if (keep !== 'dashboard') this.closeDashboard();
  }

  returnToChat() {
    this.chatMessages.scrollTop = this.viewScroll;
    if (!matchMedia(COARSE).matches) this.composerView.input.focus();
  }

  openSettings(section = '') {
    this.enterView('settings');
    this.afterPop(() => this.showSettings(section));
  }

  showSettings(section) {
    if (!this.settings.isOpen) {
      this.closeMenu();
      this.closeSpeechTools();
      this.viewScroll = this.chatMessages.scrollTop;
    }
    if (!isNarrow() && this.app.classList.contains('sidebar-hidden')) {
      this.toggleSidebar();
    }
    this.settings.open(section);
    this.paintSettingsButton();
    this.sidebar
      .querySelector('.settings-list [aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' });
  }

  paintSettingsButton() {
    this.profileRow.paintSettings(this.settings.isOpen);
    this.paintBrand();
  }

  paintBrand() {
    const context = this.app.viewName === 'dashboard' ? 'Dashboard' : '';
    this.sidebar.paintBrand(context);
  }

  closeSettings() {
    if (this.settings.isOpen) this.closeLayer('settings');
  }

  leaveSettings() {
    this.popLayer('settings-section');
    this.settings.hide();
    this.paintSettingsButton();
    this.returnToChat();
  }

  openLibrary() {
    this.enterView('recordings');
    this.afterPop(() => this.showRecordings());
  }

  showRecordings() {
    if (!this.recordingsView.isOpen) {
      this.closeMenu();
      this.closeSpeechTools();
      this.viewScroll = this.chatMessages.scrollTop;
      this.app.setView('recordings');
      this.pushLayer('recordings');
      this.recordings.list.focus({ preventScroll: true });
    }
    this.renderRecordingsState();
    this.refreshRecordings();
  }

  closeRecordings() {
    if (!this.recordings.requestEditorClose()) return;
    if (this.recordingsView.isOpen) this.closeLayer('recordings');
  }

  leaveRecordings() {
    if (this.recordingsView.isOpen) this.app.setView('');
    this.recordings.close();
    this.renderRecordingsState();
    this.returnToChat();
  }

  openWatchCollection(id) {
    const { label } = COMMANDS[id];
    this.openCollectionView(id, label, (body) =>
      renderWatchLibrary(this.personal, body, label),
    );
  }

  openHostedCatalogue(entity, focusId) {
    if (!CHANNELS.includes(entity)) return;
    const title =
      entity === 'chat' ? 'Chats on this node' : 'Feeds on this node';
    this.openCollectionView(`hosted-${entity}`, title, (body) =>
      renderHostedCatalogue(body, entity, {
        load: async () => {
          if (!this.metacom) return null;
          if (!this.api.hosted?.state) {
            await this.metacom.load('hosted').catch(() => null);
          }
          return this.api.hosted?.state ? this.api.hosted : null;
        },
        focusId,
        cached: () => listChannels(this.replica, entity),
        open: (id) => {
          this.closeCollections();
          this.selectChat(id);
        },
        copy: (text, notice) => this.writeClipboard(text, notice),
      }),
    );
  }

  openCollectionView(id, title, build) {
    this.enterView('collections');
    this.afterPop(() => {
      if (this.settings.isOpen || this.recordingsView.isOpen) return;
      this.closeMenu();
      if (this.app.viewName !== 'collections') {
        this.closeSpeechTools();
        this.media.close();
        this.stopReading();
        this.viewScroll = this.chatMessages.scrollTop;
        this.app.setView('collections');
        this.pushLayer('collections');
      }
      this.sidebar.setCollection(id);
      this.collectionsView.show(title, build);
    });
  }

  closeCollections() {
    if (this.app.viewName !== 'collections') return;
    this.closeSidebar();
    this.leaveCollections();
    this.afterPop(() => this.popLayer('collections'));
  }

  leaveCollections() {
    this.app.setView('');
    this.collectionsView.clear();
    this.sidebar.setCollection('');
    this.returnToChat();
  }

  openDashboard() {
    this.enterView('dashboard');
    this.afterPop(() => {
      if (this.settings.isOpen || this.recordingsView.isOpen) return;
      if (this.app.viewName === 'collections') return;
      this.showDashboard();
    });
  }

  showDashboard() {
    if (this.app.viewName !== 'dashboard') {
      this.closeMenu();
      this.closeSpeechTools();
      this.media.close();
      this.stopReading();
      this.viewScroll = this.chatMessages.scrollTop;
      this.app.setView('dashboard');
      this.pushLayer('dashboard');
    }
    this.refreshDashboard();
    this.paintBrand();
    this.loadDashboardStorage();
  }

  closeDashboard() {
    if (this.app.viewName !== 'dashboard') return;
    this.closeLayer('dashboard');
  }

  leaveDashboard() {
    this.dashboardAbort?.abort();
    this.dashboardAbort = null;
    this.app.setView('');
    this.dashboard.clear();
    this.paintBrand();
    this.returnToChat();
  }

  refreshDashboard() {
    if (this.app?.viewName !== 'dashboard') return;
    this.dashboard.paint(this.dashboardSnapshot());
  }

  dashboardSnapshot() {
    const info = this.aboutState();
    let unread = 0;
    for (const count of this.unread.values()) unread += count;
    const reachable = this.listContacts().filter(
      (contact) => contact.status !== 'offline' && contact.status !== 'unknown',
    );
    return {
      status: statusWord({ link: linkOf(info), isLeader: info.leader }),
      peers: reachable.length,
      unread,
    };
  }

  loadDashboardStorage() {
    this.dashboardAbort?.abort();
    const lifetime = new AbortController();
    this.dashboardAbort = lifetime;
    const { signal } = lifetime;
    this.dashboard.paintStorage(null);
    this.readDashboardStorage(signal)
      .then((details) => {
        if (signal.aborted || this.app.viewName !== 'dashboard') return;
        this.dashboard.paintStorage(details);
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        if (signal.aborted || this.app.viewName !== 'dashboard') return;
        this.dashboard.paintStorage({ rows: null, quota: null, recordings: 0 });
      });
  }

  async readDashboardStorage(signal) {
    const measured = await Promise.all([
      this.measureStorage(signal).catch(() => null),
      estimate().catch(() => null),
      measureRecordings().catch(() => ({ bytes: 0 })),
    ]);
    signal.throwIfAborted();
    return {
      rows: measured[0],
      quota: measured[1],
      recordings: measured[2]?.bytes ?? 0,
    };
  }

  async measureStorage(signal) {
    if (!this.api.chat?.storageDetails) return null;
    const id = crypto.randomUUID();
    const scan = (cancel) => this.api.chat.storageDetails({ id, cancel });
    const stop = () => scan(true).catch(() => {});
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await scan(false);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  renderRecordingsState() {
    const isOpen = this.recordingsView.isOpen;
    const isBusy = Boolean(this.callOpening || this.callSession);
    const isRecording = this.isRecording();
    this.recordingsView.captureBusy = isBusy;
    this.sidebar.paintRecordings(isOpen, isRecording);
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
      const id = pairOf(this.userId, contact.peer);
      const { peer, time } = contact;
      const label = userName(contact.nick);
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
    const target = this.sidebar.step(step);
    if (!target) return;
    if (target.peer) this.selectDirect(target.peer);
    else this.selectChat(target.id);
  }

  handlePin({ id, isUnpin }) {
    if (isUnpin) return void this.togglePin(id);
    if (isNarrow()) this.closePanel();
    this.revealMessage(id);
  }

  renderPanel(contacts) {
    this.app.setPanel(this.panel);
    this.header.panel = this.panel;
    this.renderCaptureButtons();
    if (!this.panel) return;
    this.panelView.heading = PANELS[this.panel];
    this.panelView.caption = this.panel === 'capture';
    if (this.panel === 'pins') this.renderPins();
    else if (this.panel === 'members') this.renderMembers(contacts);
  }

  scrollToHeading(index) {
    const heading = this.messageList.heading(index);
    const behavior = scrollBehavior();
    heading?.scrollIntoView({ block: 'start', behavior });
  }

  renderPins() {
    const records = Array.from(this.view.records.values());
    const isPinned = (record) => record.pinned === true && !isDeleted(record);
    const pinned = records.filter(isPinned);
    const messages = pinned.toSorted((a, b) => a.timestamp - b.timestamp);
    this.panelView.paintPins(messages);
  }

  renderMembers(contacts = this.listContacts()) {
    const self = createContact('');
    self.nick = this.username;
    self.avatar = this.avatarPhoto;
    self.status = this.connected || this.mesh.linked > 0 ? 'online' : 'offline';
    const role = this.mesh.isLeader ? 'mesh tab' : 'follower tab';
    const members = [{ ...self, state: `you, ${role}` }];
    for (const contact of contacts) {
      const state = STATES[contact.status];
      const seen = contact.time ? `, ${dayOf(contact.time)}` : '';
      members.push({ ...contact, state: `${state}${seen}` });
    }
    this.panelView.paintMembers(members);
  }

  togglePanel(name) {
    if (this.panel === name) return void this.closePanel();
    this.showPanel(name);
  }

  showPanel(name) {
    if (name !== 'capture' && this.capture?.isActive) {
      this.askStopCapture((allowed) => {
        if (allowed) this.showPanel(name);
      });
      return;
    }
    if (name !== 'capture' && this.capture) this.stopCaptureNow();
    this.closeSearch();
    const isOpen = this.panel !== '';
    this.panel = name;
    this.renderPanel();
    if (!isOpen && isNarrow()) this.pushLayer('panel');
  }

  hidePanel(confirm = true) {
    if (confirm && this.capture?.isActive) {
      this.askStopCapture((allowed) => {
        if (!allowed) return;
        this.hidePanel(false);
        if (this.layers.includes('panel')) this.popLayer('panel');
      });
      return false;
    }
    if (this.capture) this.stopCaptureNow();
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
    this.header.paintCapture({
      hidden: !supported || !direct,
      active: captureChat === this.chat,
      disabled: inCall,
      title,
    });
    this.renderRecordingsState();
  }

  openCapture(chat) {
    const canRecord = typeof MediaRecorder === 'function';
    const isBusy = Boolean(this.callOpening || this.callSession);
    const isGroup = Boolean(chat && !isPair(chat));
    if (!canRecord || isBusy || isGroup) return;
    if (this.app.viewName === 'collections') {
      this.closeCollections();
      return void this.afterPop(() => this.openCapture(chat));
    }
    if (this.app.viewName === 'dashboard') {
      this.closeDashboard();
      return void this.afterPop(() => this.openCapture(chat));
    }
    if (this.settings.isOpen) {
      this.closeSettings();
      return void this.afterPop(() => this.openCapture(chat));
    }
    if (this.capture?.context().chat === chat) return void this.closePanel();
    if (this.capture?.isActive) {
      this.askStopCapture((allowed) => {
        if (allowed) this.openCapture(chat);
      });
      return;
    }
    if (this.capture) this.stopCaptureNow();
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
      remember: (name, value) => this.preferences.set(name, value),
      callSettings: () => this.preferences.settings,
      preferences: this.preferences,
      pushLayer: (name) => this.pushLayer(name),
      popLayer: (name) => this.popLayer(name),
    };
    this.capture = new SoloCapture(
      this.capturePanel,
      context,
      this.preferences.settings,
      hooks,
    );
    this.showPanel('capture');
    this.panelView.focusClose();
  }

  changeCaptureSettings() {
    const open = () => {
      if (this.panel === '') this.openSettings('recordings');
    };
    if (this.panel === 'capture' && this.capture?.isActive) {
      this.askStopCapture((allowed) => {
        if (!allowed) return;
        this.hidePanel(false);
        if (this.layers.includes('panel')) this.popLayer('panel');
        open();
      });
      return;
    }
    this.closePanel();
    open();
  }

  stopCaptureNow() {
    const capture = this.capture;
    if (!capture) return;
    this.capture = null;
    this.renderRecordingsState();
    capture.dispose().catch((error) => this.report(error));
  }

  askStopCapture(next) {
    const capture = this.capture;
    if (!capture?.isActive) {
      if (capture) this.stopCaptureNow();
      next(true);
      return;
    }
    if (this.captureAsk) return;
    this.captureAsk = this.finishStopCapture(next);
  }

  async finishStopCapture(next) {
    const read = async () => {
      try {
        return Boolean(
          await askConfirm({
            title: 'Stop the recording and close?',
            lines: ['You are recording.'],
            action: 'stop',
          }),
        );
      } catch {
        return false;
      }
    };
    const allowed = await read();
    if (allowed) this.stopCaptureNow();
    this.captureAsk = null;
    next(allowed);
  }

  refreshRecordings() {
    const request = ++this.localRevision;
    if (this.recordingsView.isOpen) {
      return this.recordings.refresh().catch((error) => this.report(error));
    }
    return localIdsOf(navigator.storage)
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
    this.settingsScreen.pages.network.settings = readIce(
      preferencesFor(this.userId),
    );
  }

  commitIce(settings) {
    const saved = writeIce(preferencesFor(this.userId), settings);
    this.iceCache = null;
    if (!saved) {
      this.showNotification('Could not save network settings', 'error');
    }
    this.renderIce();
    return saved;
  }

  saveIceFlags(flags) {
    const settings = readIce(preferencesFor(this.userId));
    this.commitIce({ ...settings, ...flags });
  }

  addIceServer(server) {
    if (!isIceUrl(server.url)) {
      this.showNotification('Use a stun: or turn: URL', 'warning');
      return false;
    }
    const settings = readIce(preferencesFor(this.userId));
    const servers = settings.servers.concat(server);
    return this.commitIce({ ...settings, servers });
  }

  removeIceServer(index) {
    if (!Number.isInteger(index)) return;
    const settings = readIce(preferencesFor(this.userId));
    const servers = settings.servers.toSpliced(index, 1);
    this.commitIce({ ...settings, servers });
  }

  async iceConfiguration(now = Date.now()) {
    const cache = this.iceCache;
    if (cache && now < cache.freshUntil) return cache.value;
    const host = location.hostname;
    const servers = await this.api.ice.servers({ host });
    const settings = readIce(preferencesFor(this.userId));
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

  get selection() {
    return this.threads.selection;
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
    this.threads.enter(root, chosen, fromBottom);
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
    return this.threads.items(this.view).filter((id) => this.cache.has(id));
  }

  dropThread(keepLayer = false) {
    if (!this.threads.drop()) return;
    this.hideBack();
    if (!keepLayer) this.popLayer('selection');
  }

  renderSelection() {
    const isOpen = this.selection !== null;
    const ids = this.threads.items(this.view);
    const loaded = ids.filter((id) => this.cache.has(id));
    const chosen = this.threads.chosen(loaded);
    this.messageList.paintSelection(isOpen, ids, chosen);
    this.selectionBar.paint(isOpen, loaded, chosen);
  }

  stepThread(step) {
    if (!this.selection) return;
    const id = this.threads.step(this.loadedThread(), step);
    if (!id) return;
    this.renderSelection();
    const element = this.itemOf(id);
    if (!element) return;
    this.scrollToSelection(element);
    if (isItem(document.activeElement)) {
      this.messageList.focusEntry(element, false);
    }
  }

  scrollToSelection(element) {
    if (!element) return;
    const box = this.chatMessages;
    const row = element.getBoundingClientRect();
    const delta = row.top - box.getBoundingClientRect().top;
    const center = box.scrollTop + delta + (row.height - box.clientHeight) / 2;
    const max = box.scrollHeight - box.clientHeight;
    const top = Math.max(0, Math.min(center, max));
    if (Math.abs(top - box.scrollTop) >= 1) this.threads.markMoved();
    box.scrollTo({ top, behavior: scrollBehavior() });
  }

  clickThread(id) {
    const root = id ? threadRootOf(this.view, id, this.article) : '';
    if (!root) return void this.closeThread();
    if (root !== this.selection?.root) return void this.enterThread(root, id);
    if (this.itemOf(id)?.matches('.chosen')) return void this.closeThread();
    this.threads.choose(id);
    this.quotes.delete(this.chat);
    this.fragments.delete(this.chat);
    this.renderSelection();
    this.renderComposer();
  }

  targetId() {
    const explicit = this.quotes.get(this.chat) ?? '';
    return this.threads.replyTarget(explicit, this.view);
  }

  currentQuote() {
    const id = this.quotes.get(this.chat);
    const fragment = this.fragments.get(this.chat);
    return id && this.view ? quoteOf(id, this.view, fragment) : null;
  }

  setQuote(id, fragment = '') {
    this.threads.resetReply(id);
    if (id) this.quotes.set(this.chat, id);
    else this.quotes.delete(this.chat);
    if (id && fragment) this.fragments.set(this.chat, fragment);
    else this.fragments.delete(this.chat);
    this.renderComposer();
  }

  cancelReply() {
    this.threads.cancelReply();
    this.setQuote('');
  }

  startReply(id, fragment = '') {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const isCard = isPost(record) && id !== this.article;
    if (isCard) return void this.openArticle(id);
    const isPlain = id === this.article && !this.selection && !fragment;
    this.setQuote(isPlain ? '' : id, fragment);
    this.composerView.input.focus();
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
    this.chatScroll.hasBack = false;
  }

  showBack(id) {
    this.backTo = id;
    this.chatScroll.hasBack = true;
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
    return this.messageList.item(id);
  }

  selectById(id, scroll = true) {
    const item = this.itemOf(id);
    if (item) this.messageList.focusEntry(item, scroll);
    else this.composerView.input.focus();
  }

  selectLast() {
    const last = this.messageList.lastEntry();
    if (last) this.messageList.focusEntry(last);
  }

  moveSelection(item, step) {
    const next = this.messageList.move(item, step);
    if (next === 'composer') return void this.composerView.input.focus();
    if (next !== 'older') return void this.messageList.focusEntry(next);
    if (!this.chatScroll.hasOlder) return;
    const { id } = item.dataset;
    this.loadOlder();
    const current = this.itemOf(id);
    if (current) this.moveSelection(current, step);
  }

  insertEmoji(emoji) {
    this.palette.close();
    const input = this.composerView.input;
    const position = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, position);
    const after = input.value.slice(position);
    input.value = `${before}${emoji}${after}`;
    input.focus();
    this.saveDraft();
  }

  handleKey(event) {
    if (event.isComposing) return;
    if (event.target.closest?.('dialog')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      const isCapture = this.panel === 'capture';
      const collection = this.app.viewName === 'collections';
      if (isCapture && !this.settings.isOpen && !collection) {
        return void this.closePanel();
      }
      return void this.closeTop();
    }
    if (event.target.closest?.('.recordings-preview')) return;
    if (
      this.settings.isOpen ||
      this.recordingsView.isOpen ||
      this.app.viewName === 'collections' ||
      this.app.viewName === 'dashboard'
    ) {
      return void this.handleSettingsKey(event);
    }
    if (this.lightbox.isOpen) {
      const step = LIGHTBOX_KEYS[event.key];
      if (step) this.lightbox.step(step);
      return;
    }
    const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
    const isEmpty = this.composerView.input.value === '';
    const isComposer = event.target === this.composerView.input;
    const isUp = event.key === 'ArrowUp' && !hasModifier && !event.shiftKey;
    if (isComposer && isEmpty && isUp) {
      event.preventDefault();
      if (this.selection) {
        const ids = this.loadedThread();
        return void this.selectById(this.threads.chosen(ids));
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
    const find = event.key.toLowerCase() === 'f';
    if (isCommand && find && this.app.viewName === 'collections') {
      event.preventDefault();
      this.collectionsView.toggleFind();
      return;
    }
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
    this.composerView.input.focus();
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
    if (this.app.viewName === 'dashboard') {
      if (this.app.menuOpen) return void this.closeSidebar();
      return void this.closeDashboard();
    }
    if (this.app.viewName === 'collections') {
      if (this.collectionsView.closeFind()) return;
      if (this.app.menuOpen) return void this.closeSidebar();
      return void this.closeCollections();
    }
    if (this.palette.isOpen) return void this.palette.close();
    if (this.header.editingTopic) return void this.closeDescription();
    if (this.isSearching()) return void this.closeSearch();
    if (this.editing) return void this.cancelEdit();
    if (this.picked) return void this.closePicking();
    if (this.closeComposerMedia(true)) return;
    if (this.cancelDictation()) return;
    if (this.stopReading()) return;
    if (this.quotes.has(this.chat)) return void this.setQuote('');
    if (this.selection) return void this.closeThread();
    if (this.backTo) return void this.goBack();
    if (isItem(document.activeElement)) {
      return void this.composerView.input.focus();
    }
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
    this.messageList.clearFound();
    this.closeViews();
    const stage = this.callStage;
    const other = stage?.mode === 'call' && id !== stage.chat;
    if (other && !this.callHold) stage.collapse();
    this.chat = id;
    this.limit = PAGE_SIZE;
    const at = this.unreadOf(id) > 0 ? this.readAtOf(id) : Infinity;
    this.divider = { chat: id, at };
    saveNavigation(this.userId, id);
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
    if (!matchMedia(COARSE).matches) this.composerView.input.focus();
  }

  scrollToStart() {
    const divider = this.messageList.divider();
    const box = this.chatMessages;
    if (divider) divider.scrollIntoView({ block: 'center' });
    else box.scrollTop = box.scrollHeight;
    this.updateJump();
  }

  selectDirect(peer) {
    const pair = pairFor(this.userId, peer);
    if (!pair) return;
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
    this.chatScroll.paintJump(isAway, count);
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
    return this.header.searching;
  }

  toggleSearch() {
    if (this.isSearching()) return void this.closeSearch();
    this.callStage?.selectTab('chat');
    this.header.searching = true;
    this.callStage?.paintTabs();
    this.closeThread();
    this.header.focusSearch();
  }

  closeSearch() {
    if (!this.isSearching()) return;
    this.header.searching = false;
    this.callStage?.paintTabs();
    this.filter = '';
    this.renderMessages();
  }

  settleFound(item, place) {
    if (!this.isSearching()) return place;
    this.closeSearch();
    item.scrollIntoView({ block: 'center' });
    return place.anchor ? place : pointBelow(item);
  }

  openFound(id) {
    const root = threadRootOf(this.view, id, this.article);
    this.closeSearch();
    if (root) this.enterThread(root, id);
    const item = this.itemOf(id);
    if (!item) return;
    this.scrollToSelection(item);
    this.messageList.markFound(item);
    this.messageList.focusEntry(item, false);
  }

  handleNavClick(event) {
    const action = event.target.closest('[data-action]');
    if (action) {
      const { dataset } = action;
      return void NAV_ACTIONS[dataset.action](this, dataset, action);
    }
    const item = event.target.closest('.nav-item');
    if (!item) return;
    const { peer, id } = item.dataset;
    if (peer) return void this.selectDirect(peer);
    if (id) this.selectChat(id);
  }

  async addChannel(entity, value) {
    if (!value.trim()) return false;
    const { icon, name } = parseTitle(value, entity);
    const id = generateUUID();
    const owner = this.userId;
    const created = Date.now();
    try {
      await createChannel(this.replica, entity, {
        id,
        name,
        icon,
        owner,
        created,
      });
      this.prove(this.replica, entity, id);
      this.logger.log(`Created ${entity}:`, labelOf({ entity, name }));
      this.selectChat(id);
      return true;
    } catch (error) {
      const code = typeof error.code === 'string' ? error.code : error.message;
      if (
        code === 'hosting/approval-required' ||
        code === 'Node operator approval is required'
      ) {
        this.showNotification(
          `Ask the node operator to approve this ${entity}.`,
          'warning',
        );
      } else if (code === 'hosting/offline') {
        this.showNotification(
          'Connect to the selected node to create a channel.',
          'warning',
        );
      } else {
        this.report(error);
      }
      return false;
    }
  }

  openTarget() {
    const chat = this.chat;
    if (isPair(chat)) return { kind: 'contact', id: this.peerOf(chat) };
    return { kind: this.channelEntity(chat), id: chat };
  }

  navTargetOf(item) {
    const { id, peer } = item.dataset;
    if (peer) return { kind: 'contact', id: peer };
    if (!id) return null;
    return { kind: this.channelEntity(id), id };
  }

  toggleNavMenu(button) {
    const row = button.closest('.nav-item');
    const target = this.navTargetOf(row);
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
      items: this.navMenuItems(target),
      trigger: anchor ?? item?.querySelector('.row-more'),
      anchor,
      point: anchor ? null : place.point,
      label: 'Actions',
      select: (entry) => this.chooseNavItem(entry, target),
    });
  }

  navMenuItems(target) {
    const pinned = this.sidebarPins.has(keyOf(target));
    const items = [
      { action: 'pin', label: pinned ? 'Unpin' : 'Pin', pinned: !pinned },
    ];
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
    const isHosted = CHANNELS.includes(target.kind);
    if (isHosted) {
      items.push({ action: 'hosted', label: 'Sync settings' });
    }
    const useHosted = isHosted && Boolean(this.api?.hosted?.state);
    const label = useHosted ? `Hide ${target.kind}` : LEAVE_LABELS[target.kind];
    if (label && target.id !== GENERAL) items.push({ action: 'leave', label });
    return items;
  }

  async setSidebarPin(target, pinned) {
    try {
      const key = keyOf(target);
      const userId = this.userId;
      await this.personalReady;
      if (!userId || userId !== this.userId) return;
      if (!this.canUsePersonal()) {
        throw new Error('Sidebar pins are unavailable.');
      }
      await this.personal.act('sidebar-pins', { type: 'pin', key, pinned });
    } catch (error) {
      this.report(error);
    }
  }

  chooseNavItem(entry, target) {
    const run = NAV_MENU_ACTIONS[entry.action];
    if (!run) return;
    const modal = entry.action === 'contact-request';
    const perform = () => run(this, entry, target);
    if (modal) this.afterPop(perform);
    else perform();
  }

  handleNavContext(event) {
    const item = event.target.closest('.nav-item');
    if (!item || !this.navTargetOf(item)) return;
    event.preventDefault();
    if (this.navMenu.isOpen) return;
    this.openNavMenu(item, { point: { x: event.clientX, y: event.clientY } });
  }

  startNavPress(event) {
    const item = event.target.closest('.nav-item');
    if (!item || event.target.closest('button:not(.name), input')) return;
    this.navPress.start(event, item, false);
  }

  hideTarget(target) {
    const rule = HIDING[target.kind];
    if (!rule || target.id === GENERAL) return;
    const chat =
      target.kind === 'contact' ? pairOf(this.userId, target.id) : target.id;
    const name = this.chatName(chat);
    if (!this.hidden.hide(rule.kind, target.id)) return;
    const isHosted = CHANNELS.includes(target.kind) && this.api?.hosted?.state;
    const message = isHosted ? `Hidden ${name}` : rule.text(name);
    this.logger.log(message);
    if (this.chat === chat) this.selectChat(GENERAL);
    else this.render();
    this.showUndo(message, () => {
      this.hidden.restore(rule.kind, target.id);
      this.render();
    });
  }

  showUndo(text, undo) {
    this.undo = undo;
    this.toast.undo = text;
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => this.hideUndo(), UNDO_MS);
  }

  hideUndo() {
    clearTimeout(this.undoTimer);
    this.undoTimer = null;
    this.undo = null;
    this.toast.undo = null;
  }

  runUndo() {
    const undo = this.undo;
    this.hideUndo();
    undo?.();
  }

  canDescribe() {
    if (isPair(this.chat)) return false;
    const channel = this.replica.get(this.chat);
    if (!channel) return false;
    return !channel.owner || channel.owner === this.userId;
  }

  editDescription() {
    if (this.article || !this.canDescribe()) return;
    const { description = '' } = this.replica.get(this.chat);
    this.header.topic = description;
    this.reserve('topic', this.channelEntity(), this.chat, (lines) => {
      this.header.topicNote = lines;
    });
  }

  saveDescription(description) {
    if (this.canDescribe()) {
      const entity = this.channelEntity();
      describe(this.replica, entity, this.chat, description);
    }
    this.closeDescription();
  }

  closeDescription() {
    this.release('topic');
    this.header.topic = null;
    this.header.topicNote = [];
  }

  reserve(kind, entity, id, show) {
    this.release(kind);
    if (!this.reservations || isPair(this.chat)) return;
    const scope = `hosted:${this.channelEntity()}:${this.chat}`;
    const claim = { released: false, handle: null };
    this.claims ??= new Map();
    this.claims.set(kind, claim);
    const target = { entity, scope, id };
    const report = (error) => this.logger.log('Reservation:', error.message);
    const paint = (lines) => {
      if (!claim.released) show(lines);
    };
    this.reservations
      .hold(target, paint, report)
      .then((handle) => {
        if (claim.released) handle.release().catch(report);
        else claim.handle = handle;
      })
      .catch(report);
  }

  releaseAll() {
    const kinds = this.claims ? Array.from(this.claims.keys()) : [];
    for (const kind of kinds) this.release(kind);
  }

  release(kind) {
    const claim = this.claims?.get(kind);
    if (!claim) return;
    this.claims.delete(kind);
    claim.released = true;
    const report = (error) => this.logger.log('Reservation:', error.message);
    claim.handle?.release().catch(report);
  }

  activePersonalScope() {
    return this.userId ? personalScope(this.userId) : '';
  }

  canUsePersonal() {
    return (
      this.personal.mode() === 'replica' &&
      this.personal.scope() === this.activePersonalScope()
    );
  }

  canSetAvatar() {
    return (
      Boolean(this.userId && this.deviceId) &&
      this.canUsePersonal() &&
      this.personal.device() === this.deviceId
    );
  }

  saveProfile(fields) {
    const userId = this.userId;
    if (!userId) return;
    Promise.resolve(this.personalReady)
      .then(() => {
        if (this.userId !== userId || !this.canUsePersonal()) return;
        this.personal.write('profile', { type: 'set', fields });
      })
      .catch((error) => this.report(error));
  }

  syncUsername(value = this.settingsScreen.pages.profile.nick) {
    const username = value.trim();
    if (!username || username === this.username) return;
    this.username = username;
    this.saveProfile({ nick: username });
    this.saveAuthor();
    this.announce();
    this.scheduleRender();
    this.updateInterface();
  }

  showUsername(username) {
    this.username = username;
    this.settingsScreen.pages.profile.nick = username;
    this.announce();
    this.scheduleRender();
    this.updateInterface();
    this.logger.log('Username updated from other tab:', userName(username));
    if (!username || !this.nickPrompt) return;
    this.nickPrompt = false;
    this.closeSettings();
  }

  announce() {
    this.mesh
      .announce()
      .then((list) => this.mesh.update(list))
      .catch((error) => this.logger.log('Announce failed:', error.message));
  }

  faceOf(author) {
    const photo = this.profilePhotos?.get(author);
    if (!photo?.active) return { id: author, url: '', checksum: '' };
    const url = this.photoPreviews.get(photo.checksum) ?? '';
    if (!url) {
      const media = { ...photo, mime: 'image/jpeg', name: PHOTO_NAME };
      this.photoPreviews.request(media).catch(() => {});
    }
    return { id: author, url, checksum: photo.checksum };
  }

  promptNick() {
    if (this.username || globalThis.__xxiiTestNick) return;
    this.nickPrompt = true;
    this.openSettings('profile');
    this.afterPop(() => this.settingsScreen.pages.profile.focusNick());
  }

  hasNick() {
    this.syncUsername();
    if (!this.userId) {
      this.showNotification('Your device identity is not ready', 'warning');
      return false;
    }
    if (this.username) return true;
    this.showNotification('Please enter your nick', 'warning');
    this.openSettings('profile');
    this.afterPop(() => this.settingsScreen.pages.profile.focusNick());
    return false;
  }

  isPostMode() {
    return !this.article && this.channelEntity() === 'feed';
  }

  isSendKey(event) {
    if (!this.isPostMode()) return !event.shiftKey;
    return event.ctrlKey || event.metaKey;
  }

  localDrafts() {
    const storage = preferencesFor(this.userId);
    const drafts = new Map(preferenceEntries(storage, DRAFTS_KEY));
    const mentions = new Map();
    for (const [chat] of preferenceEntries(storage, MENTION_DRAFTS_KEY)) {
      const value = readJson(storage, MENTION_DRAFTS_KEY + chat);
      if (Array.isArray(value)) mentions.set(chat, value);
    }
    return {
      drafts,
      mentions,
    };
  }

  saveDraft() {
    const { chat } = this;
    const text = this.composerView.input.value;
    this.trackNoteText(text);
    if (text) this.drafts.set(chat, text);
    else this.drafts.delete(chat);
    const previous = this.mentionDrafts.get(chat) ?? [];
    const tags = mentionTags(text);
    const retained = previous.filter(([tag]) => tags.has(tag));
    if (retained.length > 0) this.mentionDrafts.set(chat, retained);
    else this.mentionDrafts.delete(chat);
    if (!chat.includes('/')) {
      this.sync?.editDraft(chat, text, retained);
    } else if (this.userId) {
      const storage = preferencesFor(this.userId);
      try {
        if (text) storage.setItem(DRAFTS_KEY + chat, text);
        else storage.removeItem(DRAFTS_KEY + chat);
        if (retained.length > 0) {
          writeJson(storage, MENTION_DRAFTS_KEY + chat, retained);
        } else {
          storage.removeItem(MENTION_DRAFTS_KEY + chat);
        }
      } catch (error) {
        this.report(error);
      }
    }
    this.composerView.resize();
  }

  restoreDraft() {
    const text = this.drafts.get(this.chat) ?? '';
    this.composerView.input.value = text;
    this.composerView.resize();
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
    if (!text.includes('@') && !selected?.size) return '[]';
    return resolveMentions(text, this.listContacts(), selected);
  }

  async writePost(feed, text, files, targets = this.mentionTargets(text)) {
    if (isPair(feed) || this.channelEntity(feed) !== 'feed') {
      throw new Error('This channel cannot receive posts');
    }
    const lines = text.split('\n');
    const id = generateUUID();
    const author = this.userId;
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
    await this.createTimelineRecord(this.replica, post);
    await this.attachFiles(this.replica, feed, id, files);
    return id;
  }

  async writeMessage(
    chat,
    content,
    replyTo,
    files,
    quote = '',
    targets = this.mentionTargets(content),
  ) {
    const replica = this.replicaOf(chat);
    if (!replica) throw new Error('This conversation is not available');
    const id = generateUUID();
    const author = this.userId;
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
    const target = await this.createTimelineRecord(replica, message);
    await this.attachFiles(replica, chat, id, files);
    return target;
  }

  attachFiles(replica, chat, message, files) {
    const author = this.userId;
    const created = Date.now();
    if (files.length === 0) return null;
    if (isPair(chat)) {
      if (files.some((file) => !file.fileId)) {
        throw new Error('Attachments must be added to this protected chat');
      }
      return Promise.all(
        files.map((file) => {
          const target = file.fileId;
          const fields = { ...file, chat, message, author, created };
          return this.mutateDirect(chat, 'attachment', target, fields);
        }),
      );
    }
    return Promise.all(
      files.map(async (file) => {
        const id = generateUUID();
        await attachFile(replica, {
          ...file,
          id,
          chat,
          message,
          author,
          created,
        });
        this.prove(replica, 'file', id);
      }),
    );
  }

  addFiles(files, chat = this.chat) {
    const isDirect = isPair(chat);
    if (isDirect && !this.replicaOf(chat)) return;
    const pending = this.pendingOf(chat).slice();
    const limit = isDirect ? MAX_PROTECTED_FILE : MAX_FILE_SIZE;
    for (const file of files) {
      const isAllowed = file.size > 0 && file.size <= limit;
      if (isAllowed) {
        pending.push(file);
        continue;
      }
      const max = isDirect ? formatSize(limit) : `${MAX_FILE_MB} MB`;
      const text = `${file.name}: files from 1 byte to ${max}`;
      this.showNotification(text, 'warning');
    }
    this.pending.set(chat, pending);
    if (chat !== this.chat) return;
    this.renderPending();
    this.composerView.input.focus();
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
    const files = this.pendingOf(this.chat);
    this.composerView.paintPending(
      files.map((file) => ({ file, note: this.noteInfo.get(file) })),
    );
  }

  toggleNoteFormat(index) {
    const file = this.pendingOf(this.chat)[index];
    const note = this.noteInfo.get(file);
    if (note) {
      this.switchNoteFormat(note, note.mode === 'text' ? 'audio' : 'text');
    }
  }

  retryPendingVoice({ file, language }) {
    const note = this.noteInfo.get(file);
    if (!note || !this.prepareTranscription()) return false;
    this.retryVoiceTranscript(file, note, language);
    return true;
  }

  async finishVoiceTranscript(file, note, transcription) {
    Object.assign(note, await transcription);
    note.controller = null;
    this.composerView.paintPendingVoice(file, note);
  }

  retryVoiceTranscript(file, note, language) {
    stopTranscription();
    const controller = new AbortController();
    const { signal } = controller;
    note.controller = controller;
    note.retryLanguage = false;
    note.status = 'Transcribing…';
    this.settings.appearance.set('dictationLanguage', language);
    this.composerView.paintPendingVoice(file, note);
    const transcription = transcribe(file, { language, signal }).then(
      transcriptResult,
      transcriptFailure,
    );
    this.finishVoiceTranscript(file, note, transcription);
  }

  switchNoteFormat(note, mode) {
    if (note.mode === mode || !note.transcript) return;
    const input = this.composerView.input;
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
    const input = this.composerView.input;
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
    const draft = this.composerView.input.value;
    const content = draft.trim();
    const { chat, selection } = this;
    const pending = this.pendingOf(chat);
    const media = pending.filter(
      (file) => this.noteInfo.get(file)?.mode !== 'text',
    );
    const isEmpty = content === '' && media.length === 0;
    if (isEmpty || !this.hasNick() || this.contactState(chat)) return;
    if (this.sending.has(chat)) return;
    this.sending.add(chat);
    let sent = null;
    try {
      sent = await withFileWork(() =>
        this.sendDraft(draft, chat, selection, pending, media),
      );
    } catch (error) {
      if (error?.name === 'AbortError') return;
      this.report(error);
      const text = 'Could not send the message. Your draft is still here.';
      this.showNotification(text, 'error');
    } finally {
      this.sending.delete(chat);
    }
    if (sent !== null) {
      this.reportDelivery(sent, chat).catch((error) => this.report(error));
    }
  }

  async sendDraft(draft, chat, selection, pending, media) {
    if (!this.replicaOf(chat)) {
      this.showNotification('This conversation is not available');
      return null;
    }
    const owner = this.userId;
    if (!owner) throw new Error('Device identity is unavailable');
    const expected = { userId: owner, deviceId: this.deviceId };
    const isPostMode = this.isPostMode();
    const content = draft.trim();
    const replyTo = this.targetId() || this.article;
    const quote = this.fragments.get(chat) ?? '';
    const selected = new Map(this.mentionDrafts.get(chat));
    const targets = this.mentionTargets(content, selected);
    const isInside = this.threads.items(this.view).includes(replyTo);
    const isEnding = selection?.cleared ?? false;
    const files = [];
    const openings = [];
    const privateChat = isPair(chat);
    try {
      for (const file of media) {
        const note = this.noteInfo.get(file)?.data;
        if (isVideoFile(file)) {
          const tracking = beginVideoTask(file);
          const name = (file.name || 'Video').normalize('NFC');
          try {
            if (privateChat) {
              tracking.task.update({ detail: 'Uploading' });
              const mime = typeOf(file.type) || 'application/octet-stream';
              const saved = await addProtectedFile(this.metacom, file, {
                conversation: chat,
                expected,
                name,
                mime,
                task: tracking.task,
                signal: tracking.signal,
              });
              const { fileId, length } = saved;
              files.push({ fileId, name, mime, length, ...note });
            } else {
              const saved = await storeFile(file, undefined, tracking);
              files.push({ ...saved, ...note });
            }
            const label = files[files.length - 1].name;
            tracking.task.update({
              detail: 'Opening the video in the chat',
              progress: UPLOAD_SHARE,
            });
            openings.push({ task: tracking.task, name: label });
          } catch (error) {
            tracking.task.finish();
            throw error;
          }
        } else if (privateChat) {
          const name = (file.name || 'file').normalize('NFC');
          const mime = typeOf(file.type) || 'application/octet-stream';
          const saved = await addProtectedFile(this.metacom, file, {
            conversation: chat,
            expected,
            name,
            mime,
          });
          const { fileId, length } = saved;
          files.push({ fileId, name, mime, length, ...note });
        } else {
          const saved = await storeFile(file);
          files.push({ ...saved, ...note });
        }
      }
    } catch (error) {
      for (const opening of openings) opening.task.finish();
      throw error;
    }
    const closeOpenings = () => {
      for (const opening of openings) opening.task.finish();
      openings.length = 0;
    };
    try {
      if (owner !== this.userId) {
        throw new Error('The account has changed');
      }
      const id = isPostMode
        ? await this.writePost(chat, content, files, targets)
        : await this.writeMessage(
            chat,
            content,
            replyTo,
            files,
            quote,
            targets,
          );
      if (owner !== this.userId) {
        closeOpenings();
        return null;
      }
      const current = this.pending.get(chat);
      const sameFiles = current ? current === pending : pending.length === 0;
      const input = this.composerView.input;
      const sameDraft =
        this.chat === chat && input.value === draft && sameFiles;
      if (sameDraft && this.selection === selection) {
        this.threads.resetReply();
        input.value = '';
        this.pending.delete(chat);
        for (const file of pending) {
          this.noteInfo.get(file)?.controller?.abort();
        }
        this.quotes.delete(chat);
        this.fragments.delete(chat);
        this.saveDraft();
        this.renderPending();
        this.renderComposer();
        if (this.threads.sent(selection, isEnding, isInside, id)) {
          this.closeThread();
        }
        this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
      }
    } catch (error) {
      closeOpenings();
      throw error;
    }
    for (const opening of openings) {
      opening.task.update({ progress: OPEN_PROGRESS });
      await revealVideo(opening.name);
      opening.task.finish();
    }
    const names = files.map((file) => file.name).join(', ');
    return content || names;
  }

  async reportDelivery(content, chat) {
    if (isPair(chat)) {
      this.logger.log('Saved to the direct conversation:', content);
      return;
    }
    const isSaved = await this.replica.flush();
    if (isSaved && this.connected) {
      this.logger.log('Sent message:', content);
    } else {
      this.logger.log('Message queued (offline):', content);
      this.showNotification('Message queued - will send when online');
    }
  }

  recordOf(id) {
    const record = this.replicaOf(this.chat)?.get(id);
    return record ? { id, ...record } : null;
  }

  async toggleReaction(id, reaction) {
    const { chat } = this;
    const replica = this.replicaOf(chat);
    if (!replica?.get(id)) return;
    const author = this.userId;
    const key = `${id}/${author}/${reaction}`;
    const active = replica.get(key)?.active !== true;
    const fields = { chat, message: id, author, reaction, active };
    if (isPair(chat)) {
      try {
        await this.mutateDirect(chat, 'reaction', key, fields);
      } catch (error) {
        this.report(error);
        this.showNotification('Could not save the reaction', 'error');
        return;
      }
    } else {
      setReaction(replica, fields);
    }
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
      (id ? this.messageList.readControl(id) : this.composerView.readButton);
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
    const source = JSON.stringify([
      file.id,
      file.chat,
      file.fileId,
      file.checksum,
      file.manifest,
      file.rev,
      file.mime,
      file.name,
      file.size,
      file.length,
    ]);
    toggle.dataset.transcript = `${source}/toggle`;
    output.dataset.transcript = `${source}/output`;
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
    if (this.composerView.mediaHost.firstElementChild) {
      this.showNotification('Finish or cancel the recording first');
      return false;
    }
    this.cancelDictation();
    return true;
  }

  openComposerMedia(open) {
    const host = this.composerView.mediaHost;
    const active = host.firstElementChild;
    if (active) return void active.focus({ preventScroll: true });
    this.cancelDictation();
    stopTranscription();
    this.media.close();
    this.stopReading();
    this.closeComposerMedia = open(host);
  }

  paintDictation(status = '') {
    this.composerView.paintDictation(Boolean(this.dictation), status);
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
      this.composerView.dictationStatus = 'Finishing dictation…';
      return;
    }
    if (this.contactState(this.chat)) return;
    const recording = this.composerView.mediaHost.firstElementChild;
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
    const input = this.composerView.input;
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

  async attachRecordings(read) {
    const chat = this.chat;
    try {
      const files = await read();
      const protectedChat = isPair(chat);
      if (!protectedChat && files.some(({ size }) => size > MAX_FILE_SIZE)) {
        const size = `This file exceeds ${MAX_FILE_MB} MB.`;
        const tip = 'Use Publish to chat or feed to share the full video.';
        const message = `${size} ${tip}`;
        this.showNotification(message, 'warning');
        return;
      }
      if (chat === this.chat) this.closeRecordings();
      this.afterPop(() => this.addFiles(files, chat));
    } catch (error) {
      this.showNotification(error.message, 'warning');
    }
  }

  async saveIncomingVideo(id) {
    const record = this.recordOf(id);
    if (!record || !isVideoFile(record)) return;
    await this.saveVideo(id, record.chat, async () => {
      const blob = await this.loadFile(record);
      if (!blob) {
        throw new Error('The video is not available yet. Try again shortly.');
      }
      return new File([blob], record.name, { type: record.mime });
    });
  }

  async saveVideo(key, chat, read) {
    this.videoSaves ??= new Set();
    const saving = this.videoSaves;
    if (saving.has(key)) return;
    saving.add(key);
    try {
      const file = await read();
      const signal = new AbortController().signal;
      const chatName = this.chatName(chat);
      const imported = await importVideo(file, signal, { chat, chatName });
      try {
        await this.refreshRecordings();
        this.showNotification('Video saved to Recordings');
      } finally {
        imported.finish();
      }
    } catch (error) {
      this.showNotification(error.message, 'warning');
    } finally {
      saving.delete(key);
    }
  }

  async exportFile(id) {
    const file = this.recordOf(id);
    if (!file) return;
    if (file.fileId) {
      const link = document.createElement('a');
      link.href = `${fileUrlOf(file.fileId, file.name, file.chat)}&download=1`;
      link.download = file.name;
      link.click();
      return;
    }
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

  async loadFile(file, signal) {
    if (file.fileId) {
      const url = fileUrlOf(file.fileId, file.name, file.chat);
      const response = await fetch(url, { signal });
      return response.ok ? response.blob() : null;
    }
    const local = await readFile(file);
    signal?.throwIfAborted();
    if (local) return local;
    const isServed = !isPair(file.chat) && this.connected;
    if (!isServed) return null;
    const peer = await this.mesh.hostedFile(file, signal);
    signal?.throwIfAborted();
    if (peer) return readFile(file);
    const { id, checksum, size, mime } = file;
    const fetchFile = this.api.chatfiles?.fetch;
    if (!fetchFile) return null;
    const fetched = await fetchFile({ id, checksum, size, mime }).catch(
      () => false,
    );
    signal?.throwIfAborted();
    return fetched ? readFile(file) : null;
  }

  videoDestinations() {
    if (!this.hasNick()) return null;
    const destinations = this.switchEntries()
      .filter(({ hidden, peer }) => !hidden && !peer)
      .map((entry) => ({
        id: entry.peer ? pairOf(this.userId, entry.peer) : entry.id,
        label: entry.label,
      }));
    return { destinations, current: this.chat };
  }

  async postVideo(chat, url, title, details) {
    const replica = this.replicaOf(chat);
    if (!replica || this.contactState(chat)) {
      throw new Error('This contact cannot receive video posts.');
    }
    const video = new URL(url).hash.slice(1);
    if (!readShare(`#${video}`)) throw new Error('The video link is invalid.');
    const content = [details.description, `[Watch video](${url})`]
      .filter(Boolean)
      .join('\n\n');
    const record = {
      id: generateUUID(),
      author: this.userId,
      nick: this.username,
      title,
      content,
      timestamp: Date.now(),
      video,
      videoTitle: title,
      videoPoster: Boolean(details.poster),
      videoDuration: details.duration,
    };
    if (this.channelEntity(chat) === 'feed') {
      await this.createTimelineRecord(replica, { ...record, feed: chat });
    } else {
      await this.createTimelineRecord(replica, { ...record, chat });
    }
    if (!isPair(chat)) {
      this.replica.flush().catch((error) => this.report(error));
    }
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
    const input = this.composerView.input;
    input.value = input.value ? `${input.value} ${stamp} ` : `${stamp} `;
    this.saveDraft();
    input.focus();
  }

  openInvite() {
    const url = inviteUrl(this.userId);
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
    if (!isStrongId(peer)) {
      return void this.showNotification(
        'Ask for a new contact link',
        'warning',
      );
    }
    if (peer === this.userId) return;
    const chat = pairOf(this.userId, peer);
    this.selectDirect(peer);
    if (this.contactState(chat) !== 'none') return;
    const nick = this.nickMap().get(peer) ?? shortId(peer);
    openCollection('Request contact', (body, close) => {
      const alias = element('input');
      alias.setAttribute('aria-label', 'Your nickname');
      alias.placeholder = 'Your nickname';
      alias.maxLength = 32;
      body.append(
        element('p', '', `Send a contact request to ${userName(nick)}?`),
      );
      if (!this.username) body.append(alias);
      body.append(
        button('Send request', () => {
          if (!this.username) {
            if (!alias.value.trim()) return void alias.focus();
            this.settingsScreen.pages.profile.nick = alias.value;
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
    if (!peer) return isPair(chat) ? 'none' : '';
    if (isBlocked(peer)) return 'blocked';
    if (needsVerification(this.contactBook, peer)) return 'changed';
    const item = this.directList.get(chat);
    if (item === undefined) return 'none';
    return requestStateOf(item);
  }

  async updateContactRequest(state) {
    const peer = this.peerOf(this.chat);
    if (!peer || !this.hasNick()) return;
    const api = this.api.direct;
    try {
      if (state === 'requested') await api.request({ peer });
      else if (state === 'accepted') await api.accept({ peer });
      else await api.decline({ peer });
      this.directState(await api.state());
    } catch (error) {
      this.report(error);
      this.showNotification('Could not update the contact request', 'error');
    }
  }

  toggleBlock(peer) {
    const blocked = !isBlocked(peer);
    setBlocked(peer, blocked);
    if (blocked && this.peerOf(this.chat) === peer) this.media.close();
    this.scheduleRender();
  }

  paintContactRequest() {
    const state = this.contactState(this.chat);
    this.composerView.unavailable = Boolean(state);
    this.requestBar.paint(this.chat, state);
    const key = `${this.chat}/${state}`;
    if (key !== this.requestPaint && state) this.closeSpeechTools();
    this.requestPaint = key;
  }

  pickMention() {
    const input = this.composerView.input;
    const { selectionStart, selectionEnd } = input;
    const { chat } = this;
    chooseMention(this.listContacts(), (tag, peer) => {
      if (this.chat !== chat) return;
      const selected = new Map(this.mentionDrafts.get(chat));
      selected.set(tag.toLowerCase(), peer);
      this.mentionDrafts.set(chat, [...selected]);
      const previous = input.value[selectionStart - 1] ?? '';
      const prefix = /[\p{L}\p{M}\p{N}_@#-]/u.test(previous) ? ' ' : '';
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
    const trigger = this.composerView.noteButton(kind);
    const combined = kind === 'voice' && canRecognizeTrack();
    const { dictationLanguage } = this.settings.appearance.settings;
    const language = combined ? dictationLanguage : undefined;
    const notice = (message) => this.showNotification(message, 'warning');
    const options = { accept, trigger, language, notice };
    this.openComposerMedia((host) => captureNote(host, kind, options));
  }

  bookmarkMessage(id) {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const files = this.view.attachments.get(id);
    const saved = saveRecord(this.chat, record, files);
    this.showNotification(saved ? 'Message bookmarked' : 'Bookmark removed');
  }

  followMessage(id) {
    const follow = this.collections.follow(this.chat, id);
    this.showNotification(follow ? 'Following thread' : 'Unfollowed thread');
  }

  togglePin(id) {
    const record = this.recordOf(id);
    const replica = this.replicaOf(this.chat);
    if (!record || !replica) return;
    const pinned = record.pinned !== true;
    const { chat } = this;
    if (isPair(chat)) {
      this.api.direct
        .edit({ conversation: chat, id, fields: { pinned } })
        .catch((error) => {
          this.report(error);
          this.showNotification('Could not change the pin', 'error');
        });
      return;
    }
    pin(replica, record, pinned);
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
    this.closeCollections();
    this.closeDashboard();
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
      const isOwn = this.isOwn(record?.author);
      const isMessage = isOwn && !isPost(record) && !isDeleted(record);
      if (isMessage) records.push(record);
    }
    return records;
  }

  async deleteMessages(ids) {
    const records = this.ownRecords(ids);
    if (records.length === 0) return false;
    const count = plural(records.length, 'message', 'messages');
    const question = records.length === 1 ? 'this message' : count;
    const allowed = await askConfirm({
      title: `Delete ${question}?`,
      lines: [],
      action: 'delete',
    });
    if (!allowed) return false;
    const { chat } = this;
    const replica = this.replicaOf(chat);
    if (!replica) return false;
    const deleted = Date.now();
    const target = this.targetId();
    try {
      for (const record of records) {
        const { id } = record;
        if (isPair(chat)) {
          await this.api.direct.remove({ conversation: chat, id, deleted });
        } else {
          deleteMessage(replica, record, deleted);
        }
        if (chat !== this.chat) continue;
        if (id === this.editing) this.dropEdit();
        if (id === target) this.setQuote('');
      }
    } catch (error) {
      this.report(error);
      this.showNotification('Could not delete the selected messages', 'error');
      return false;
    }
    this.logger.log('Deleted:', count);
    return true;
  }

  editableRecord(id) {
    const record = this.recordOf(id);
    if (!this.isOwn(record?.author) || isDeleted(record)) return null;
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
    if (this.editing === id) return void this.messageList.focusEditor();
    this.dropEdit();
    const post = isPost(record);
    const limit = post ? MAX_LENGTH + 1 + TEXT_LENGTH : MAX_LENGTH;
    const value = post ? `${record.title}\n${record.content}` : record.content;
    if (this.messageList.openEditor(this.itemOf(id), value, limit)) {
      this.editing = id;
      const entity = post ? 'post' : 'message';
      this.reserve('edit', entity, id, (lines) => {
        this.messageList.editNote = lines;
      });
    }
  }

  placeEditor() {
    if (!this.messageList.placeEditor(this.itemOf(this.editing))) {
      this.dropEdit();
    }
  }

  cancelEdit() {
    const id = this.editing;
    if (!id) return;
    this.dropEdit();
    this.selectById(id, false);
  }

  dropEdit() {
    if (!this.editing) return;
    this.release('edit');
    this.messageList.closeEditor();
    this.editing = '';
  }

  async saveEdit(content) {
    const { chat } = this;
    const id = this.editing;
    const record = this.editableRecord(id);
    if (!record) return void this.cancelEdit();
    if (isPost(record)) return void this.savePostEdit(record, content);
    const hasFiles = (this.view?.attachments.get(id) ?? []).length > 0;
    if (content === '' && !hasFiles) {
      const text = 'A message needs text or files, use Delete to remove it';
      return void this.showNotification(text, 'warning');
    }
    if (content === record.content) return void this.cancelEdit();
    const replica = this.replicaOf(chat);
    if (!replica) return;
    const mentions = this.mentionTargets(
      content,
      readMentionTargets(record.mentions) ?? undefined,
    );
    const fields = { content, edited: Date.now(), mentions };
    if (isPair(chat)) {
      try {
        await this.api.direct.edit({ conversation: chat, id, fields });
      } catch (error) {
        this.report(error);
        this.showNotification('Could not save the edit', 'error');
        return;
      }
    } else {
      editMessage(replica, id, fields);
    }
    if (this.chat === chat && this.editing === id) this.cancelEdit();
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
      (!entry.peer || !this.contactState(pairOf(this.userId, entry.peer)));
    return this.switchEntries().filter(isTarget);
  }

  async forwardTo(entry) {
    const ids = this.forwarding;
    const source = this.chat;
    const attachments = this.view?.attachments ?? new Map();
    this.closeLayer('switcher');
    const chat = entry.peer ? pairOf(this.userId, entry.peer) : entry.id;
    const replica = this.replicaOf(chat);
    if (!replica) return;
    const from = this.replicaOf(source);
    if (!from) return;
    for (const id of ids) {
      const record = from.get(id);
      if (!record || isDeleted(record)) continue;
      const files = attachments.get(id) ?? [];
      try {
        if (files.length && isPair(source)) {
          throw new Error('Protected attachments cannot be forwarded');
        }
        await this.forwardOne(replica, chat, { id, ...record }, files);
      } catch (error) {
        this.report(error);
        this.showNotification('Could not forward the selected messages');
        return;
      }
    }
    const count = plural(ids.length, 'message', 'messages');
    this.showNotification(`Forwarded ${count} to ${entry.label}`);
    this.logger.log(`Forwarded ${count} to`, entry.label);
  }

  async forwardOne(replica, chat, record, files) {
    const id = generateUUID();
    const forwarded = record.forwarded ?? record.id;
    const original = record.origin ?? '';
    const origin = record.forwarded ? original : record.nick;
    const target = await this.createTimelineRecord(replica, {
      id,
      chat,
      author: this.userId,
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
    await this.attachFiles(replica, chat, id, files);
    return target;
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
    const ids = this.messageList.messageIds();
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
    if (!picked) {
      this.messageList.paintPicked(null);
      this.pickBar.paint(null);
      return;
    }
    const ids = this.pickedIds();
    this.messageList.paintPicked(new Set(ids));
    this.pickBar.paint({
      count: ids.length,
      deletable: this.ownRecords(ids).length === ids.length,
    });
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

  async deletePicked() {
    const isDone = await this.deleteMessages(this.pickedIds());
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
      isCheckingVersion: this.isCheckingVersion,
      canInstall: this.prompt !== null,
      connected: this.connected,
      protection: this.protection.describe('node')?.label ?? '',
      online: this.online,
      leader: this.mesh?.isLeader === true,
      linked: this.mesh?.linked ?? 0,
    };
  }

  updateInterface() {
    const info = this.aboutState();
    const profile = {
      nick: this.username,
      photo: this.avatarPhoto,
      hasPhoto: this.avatar !== '',
      photoReady: this.canSetAvatar(),
      personId: this.userId,
      device: this.deviceId,
      link: linkOf(info),
      isLeader: info.leader,
      text: summaryOf(info),
    };
    this.profileRow.paint(profile);
    this.settingsScreen.pages.profile.paint(profile);
    this.settings?.refresh();
    this.refreshDashboard();
  }

  showStatus(connected) {
    const text = connected ? 'Server connected' : 'Server disconnected';
    const isReconnect = !connected || this.hasConnected;
    const type = connected ? 'info' : 'warning';
    this.hasConnected ||= connected;
    this.logger.log(text);
    if (isReconnect) this.showNotification(text, type);
    this.updateInterface();
    if (connected) this.media.refresh();
    this.mesh.serverChanged();
  }

  report(error) {
    this.logger.log('Request failed:', error.message);
    this.showNotification('Request failed', 'error');
  }

  showVersion({ version, next }) {
    this.settingsNav.updateAvailable = Boolean(next);
    this.profileRow.paintVersion({ version, next });
    this.settings?.refresh();
    if (!next || next === this.notified) return;
    this.notified = next;
    this.showNotification(`Version ${next} is ready · restart`);
  }

  handleVersionClick() {
    const update = this.nextVersion ? this.applyReadyRelease() : null;
    const action = update ?? this.checkNow();
    action.catch((error) => this.report(error));
  }

  async applyReadyRelease() {
    this.setCheckingVersion(true);
    try {
      const installed = await this.restart();
      if (installed === false) {
        this.showNotification('The update could not be installed', 'warning');
      }
    } finally {
      if (!this.isRestarting) this.setCheckingVersion(false);
    }
  }

  setCheckingVersion(isChecking) {
    this.isCheckingVersion = isChecking;
    this.profileRow.setVersionBusy(isChecking);
    this.settings.refresh();
  }

  async checkNow() {
    this.setCheckingVersion(true);
    try {
      const next = await this.checkUpdate(true);
      const text = next
        ? `Version ${next} is ready`
        : 'This is the latest version';
      this.showNotification(text);
    } finally {
      this.setCheckingVersion(false);
    }
  }

  canRestart() {
    const hasFiles = Array.from(this.pending.values()).some(
      (files) => files.length > 0,
    );
    const isBusy = this.lightbox.isOpen || this.menu.isOpen;
    const isFree = !hasFiles && !isBusy && !this.switcher.isOpen;
    const draft = this.composerView.input.value;
    const savedDraft = this.drafts.get(this.chat) ?? '';
    const isEditingNote =
      this.app.viewName === 'collections' &&
      this.collectionsView.querySelector('textarea')?.value;
    return (
      isFree &&
      !hasFileWork() &&
      !this.callOpening &&
      !this.callSession &&
      !this.recordingsView.isOpen &&
      !this.recordings?.importing &&
      !this.recordings?.publishing.size &&
      !this.videoSaves?.size &&
      !this.editing &&
      draft === savedDraft &&
      !this.settingsScreen.pages.streaming.isEditing &&
      !isEditingNote &&
      !this.dictation &&
      !this.composerView.mediaHost.firstElementChild &&
      !document.querySelector('dialog[open]') &&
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

  async clearDevice() {
    this.logger.log('Clearing all data on this device...');
    const failed = await clearSiteData();
    if (failed.length === 0) {
      this.logger.log('All data on this device cleared');
      announceCleared();
      this.isRestarting = true;
      return void location.replace('/');
    }
    for (const { part, error } of failed) {
      this.logger.log(`Could not clear ${part}:`, error.message);
    }
    const parts = failed.map(({ part }) => part).join(', ');
    const text = `Could not clear ${parts}. Close other tabs and try again`;
    this.showNotification(text, 'error');
  }

  async deleteRecordings() {
    try {
      const { removed, failed } = await this.recordings.removeAll();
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

  async resetIdentity() {
    try {
      await this.identity.reset();
      this.logger.log('Device identity reset');
      this.showNotification('Device identity reset');
    } catch (error) {
      this.logger.log('Identity reset failed:', error.message);
      this.showNotification('Could not reset device identity', 'error');
    }
  }

  async resetSettings(scope = 'device') {
    try {
      resetSettings(preferences);
    } catch {
      return void this.showNotification('Could not reset settings', 'error');
    }
    this.iceCache = null;
    this.renderIce();
    this.callStage?.volume?.forget();
    window.dispatchEvent(new window.StorageEvent('storage', { key: null }));
    const failed = await resetPersonal(this.personal, scope);
    this.logger.log('Settings reset');
    if (failed.some(({ code }) => code === 'personal/excluded')) {
      const text = 'Sending settings is turned off on this device';
      return void this.showNotification(text, 'warning');
    }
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
      personal: this.personal,
      preferences: this.preferences,
      settings: () => this.openSettings('media'),
      shortcuts: () => this.openSettings('shortcuts'),
      recordings: () => this.openLibrary(),
      state: () => this.renderRecordingsState(),
      pushLayer: (name) => this.ensureLayer(name),
      popLayer: (name) => this.popLayer(name),
      afterPop: (run) => this.afterPop(run),
      mounted: (mode) => {
        if (mode === 'mini') return;
        this.closeSpeechTools();
        this.closeSettings();
        this.closeRecordings();
        this.closeCollections();
        this.closeDashboard();
      },
      nick: () => this.username,
      hasNick: () => this.username !== '',
      saveNick: (nick) => {
        this.settingsScreen.pages.profile.nick = nick;
        this.syncUsername();
      },
      titleOf: (chat) => this.chatName(chat),
      notificationPrefs: () => this.settings.appearance.settings,
      update: (flags) => this.pushCallState(flags),
      ice: () => this.iceConfiguration(),
      stream: (args) => this.api.stream.whip(args),
      recordStart: (record) => this.recordRecordingStart(record),
      recordStop: (record) => this.recordRecordingStop(record),
      confirm: (title, action = 'ok') =>
        askConfirm({ title, lines: [], action }),
      focusChat: (id) => this.focusCallChat(id),
      unread: (chat) => this.unreadOf(chat),
      changed: () => this.scheduleRender(),
      search: () => this.toggleSearch(),
      closeSearch: () => this.closeSearch(),
      hideChat: () => this.closeSpeechTools(),
      isSearching: () => this.isSearching(),
      fail: (error) => this.report(error),
      notice: (text, region) => this.showNotification(text, 'warning', region),
      admit: (call, endpoint) => this.callApi().admit({ call, endpoint }),
      deny: (call, endpoint) => this.callApi().deny({ call, endpoint }),
      host: (args) => this.callApi().host(args),
      end: (call) => this.callApi().end({ call }),
      copyLink: (call) => this.copyCallLink(call),
      handoff: () => this.handoffCall(),
      ready: () => this.linkReady ?? Promise.resolve(),
      closed: () => {
        this.callSession = null;
        this.renderRecordingsState();
      },
      leave: () => this.closeCall(),
      isText: (element) => isEditable(element),
      before: (node) => this.chatView.before(node),
    };
    this.callStage = new CallStage(this.app, hooks);
    return this.callStage;
  }

  bindCalls() {
    if (this.callBound || !this.connected) return Promise.resolve();
    this.attachCallEvents();
    if (this.callBound) return Promise.resolve();
    if (this.callBinding) return this.callBinding;
    this.callBinding = this.openCallEvents();
    return this.callBinding;
  }

  noteCallDown() {
    if (!this.hasConnected) return;
    const session = this.callSession;
    if (session && session.api !== this.api) return;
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
    const stored = this.replicaOf(session.chat)?.get(session.call);
    const started = stored?.timestamp;
    let host = typeof stored?.host === 'string' ? stored.host : '';
    if (isPair(session.chat)) host = this.callBook?.isHost ? this.userId : '';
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

  mutateDirect(conversation, entity, target, fields) {
    return this.api.direct.mutate({ conversation, entity, target, fields });
  }

  recordCallStart(chat, opened) {
    const state = opened.state;
    const id = opened.id;
    const isDirect = isPair(chat);
    const host = this.userId;
    const nick = this.username;
    const started = state?.started;
    const timestamp = typeof started === 'number' ? started : Date.now();
    const title = this.storedTitle(chat);
    const fields = { chat, host, nick, timestamp, title };
    if (isDirect) {
      this.mutateDirect(chat, 'call', id, fields).catch((error) =>
        this.report(error),
      );
    } else {
      const replica = this.replicaOf(chat);
      if (replica) saveCall(replica, { id, ...fields });
    }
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
    const onRoster = (state) => this.noteRoster(state);
    const onPhase = (phase) => {
      book.phase = phase;
      if (phase === 'joined') book.joined = true;
      if (phase !== 'idle') return;
      session.off('state', onPhase);
      session.off('roster', onRoster);
      this.writeCallEnd(book);
    };
    session.on('state', onPhase);
    session.on('roster', onRoster);
  }

  writeCallEnd(book, hasJoined = book.joined) {
    if (book.closed || !hasJoined || !book.ended) return;
    const { chat, id } = book;
    const replica = this.replicaOf(chat);
    if (!replica) return;
    const current = replica.get(id);
    book.closed = true;
    if (typeof current?.ended === 'number') return;
    const ended = Date.now();
    const peak = book.peak > 0 ? book.peak : 1;
    const names = book.names.join(', ');
    if (isPair(chat)) {
      if (!book.isHost) return;
      const fields = { ended, peak, names: names.slice(0, MAX_LENGTH) };
      this.mutateDirect(chat, 'call', id, fields).catch((error) =>
        this.report(error),
      );
    } else {
      saveCallEnd(replica, id, { ended, peak, names });
    }
  }

  async openCall(chat, endpoint, nick, callApi = this.api.call) {
    try {
      const result = await callApi.start({ chat, endpoint, nick });
      const state = result?.state ?? null;
      const id = state?.call;
      const token = typeof result?.token === 'string' ? result.token : '';
      if (typeof id !== 'string' || id === '') {
        throw new Error('Call did not start');
      }
      return { id, token, state, created: true };
    } catch (error) {
      const id = await existingCall(error, chat, callApi);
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
    const leaving = session
      .leave()
      .finally(() => session.api.close?.())
      .catch((error) => this.report(error));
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
    call.on('ended', (data) => this.onCallEnded(data));
    call.on('ring', (data) => this.onRing(data));
    call.on('ringing', (data) => this.onRinging(data));
    call.on('transferred', ({ call, endpoint }) => {
      const session = this.callSession;
      if (session?.call !== call || session.endpoint !== endpoint) return;
      this.callBook = null;
      this.closeCall().catch((error) => this.report(error));
    });
    call.on('handoff', (offer) => {
      this.receiveHandoff(offer).catch((error) => this.report(error));
    });
    this.loadLiveCalls().catch((error) => this.report(error));
  }

  async handoffCall() {
    const session = this.callSession;
    if (!isInCall(session)) return;
    const { call, endpoint } = session;
    const devices = await session.api.call.handoff({ call, endpoint });
    if (this.callSession !== session) return;
    if (devices.length === 0) {
      return void this.showNotification('Open XXII on another linked device');
    }
    openCollection('Move call', (body, close) => {
      for (const { deviceId, name } of devices) {
        const label = `${name} · ${deviceId.slice(0, 6)}`;
        body.append(
          button(label, () => {
            close();
            if (this.callSession !== session) return;
            session.api.call
              .handoff({ call, endpoint, target: deviceId })
              .then(() =>
                this.showNotification('Continue the call on that device'),
              )
              .catch((error) => this.report(error));
          }),
        );
      }
    });
  }

  async receiveHandoff({ call, chat, host, token, expires }) {
    const owner = this.userId;
    if (!owner || this.callSession || expires < Date.now()) return;
    if (isPair(chat) && this.contactState(chat)) return;
    const confirmed = await askConfirm({
      title: 'Move the call to this device?',
      lines: ['The other device leaves once you join here.'],
      action: 'Continue',
    });
    if (!confirmed || owner !== this.userId || expires < Date.now()) return;
    if (this.callSession) return;
    const left = await this.leaveCapture();
    if (!left) return;
    const session = this.attachSession(
      this.callEndpoint(),
      call,
      chat,
      '',
      false,
    );
    session.handoff = token;
    this.prepareJoinedCall(chat, call);
    this.callBook.isHost = host === owner;
    this.followCall(session);
    session.begin();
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
    if (state === 'accepted') {
      this.ring.stop(call);
      this.dropPrejoin(call);
      return;
    }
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
    this.writeCallEnd(book, true);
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
    session.close();
  }

  async leaveCapture() {
    if (this.panel !== 'capture') return true;
    if (this.capture?.isActive) {
      if (this.captureAsk) return false;
      const { promise, resolve } = Promise.withResolvers();
      this.askStopCapture((allowed) => {
        if (allowed) {
          this.hidePanel(false);
          if (this.layers.includes('panel')) this.popLayer('panel');
        }
        resolve(allowed && this.panel !== 'capture');
      });
      return promise;
    }
    this.closePanel();
    return this.panel !== 'capture';
  }

  callApi() {
    return this.callSession?.api.call ?? this.api.call;
  }

  callEndpoint() {
    return `${this.deviceId}:${tabId()}`;
  }

  attachSession(endpoint, call, chat, token, camera, route = null) {
    const ice = () => this.iceConfiguration();
    const api = route ?? this.api;
    const options = { api, endpoint, call, chat, ice, pagehide: false };
    const session = new CallSession(options);
    this.closeSearch();
    this.ensureCallStage().attach(session, token, camera);
    this.callSession = session;
    this.renderRecordingsState();
    return session;
  }

  presentCallLink(link) {
    this.openPresentedCall(link).catch((error) => this.report(error));
  }

  async openPresentedCall(link) {
    if (this.callSession || this.callOpening) return;
    const left = await this.leaveCapture();
    if (!left) return;
    this.attachCallEvents();
    const { call, token } = link;
    if (token !== '') this.callToken = token;
    const endpoint = this.callEndpoint();
    const session = this.attachSession(endpoint, call, '', token, true);
    session.begin();
    this.linkReady = this.finishCallLink(session);
    this.linkReady.catch((error) => this.report(error));
  }

  refreshCallLink() {
    const { callSession: session, userId: owner } = this;
    if (!this.linkReady || session?.phase !== 'prejoin' || session.chat) return;
    const refresh = async () => {
      if (
        this.connected &&
        this.userId === owner &&
        this.callSession === session &&
        session.phase === 'prejoin' &&
        !session.chat
      ) {
        await this.finishCallLink(session);
      }
    };
    this.linkReady = this.linkReady.then(refresh, refresh);
    this.linkReady.catch((error) => this.report(error));
  }

  async finishCallLink(session) {
    await this.mesh.greet();
    if (this.callSession !== session) return;
    const list = await this.api.call.active({
      call: session.call,
      token: this.callToken,
    });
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
    const result = await this.callApi().link({ call });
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
    if (this.callOpening) return;
    const left = await this.leaveCapture();
    if (!left) return;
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
    const ready = await this.ensureIdentity();
    if (!ready) return;
    await this.closeCall();
    await this.bindCalls();
    this.attachCallEvents();
    const endpoint = this.callEndpoint();
    const nick = this.username;
    const peer = this.peerOf(chat);
    const route = peer ? await this.mesh.callRoute(peer, chat) : null;
    const opened = await this.openCall(chat, endpoint, nick, route?.call).catch(
      async (error) => {
        await route?.close();
        throw error;
      },
    );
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
      route,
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
    await session.api.call.update(args);
  }

  recordRecordingStart({ id, chat, call, timestamp, stopped }) {
    const author = this.userId;
    const nick = this.username;
    const fields = { chat, call, author, nick, timestamp };
    if (typeof stopped === 'number') fields.stopped = stopped;
    if (isPair(chat)) {
      this.mutateDirect(chat, 'recording', id, fields).catch((error) =>
        this.report(error),
      );
    } else {
      const replica = this.replicaOf(chat);
      if (replica) saveRecording(replica, { id, ...fields });
    }
    this.refreshRecordings();
  }

  recordRecordingStop({ id, chat, stopped }) {
    const fields = { stopped };
    if (isPair(chat)) {
      this.mutateDirect(chat, 'recording', id, fields).catch((error) =>
        this.report(error),
      );
    } else {
      const replica = this.replicaOf(chat);
      if (replica) saveRecordingStop(replica, id, fields);
    }
    this.refreshRecordings();
  }

  recordCapture({ id, chat, started }, { stopped }) {
    if (chat) {
      this.recordRecordingStart({
        id,
        chat,
        call: '',
        timestamp: started,
        stopped,
      });
      return;
    }
    this.refreshRecordings();
  }

  noteStale(stale) {
    this.staleAnnouncer ??= createStaleAnnouncer({
      show: (text) => this.toast.pin(text),
      hide: () => this.toast.unpin(),
    });
    this.staleAnnouncer.update(stale);
  }

  conflictsRecovered(count) {
    const noun = count === 1 ? 'conflict needs' : 'conflicts need';
    this.showNotification(`${count} ${noun} review`, 'warning');
  }

  showNotification(message, type = 'info', region = null) {
    this.toast.show(message, type, this.config.notificationTimeout, region);
  }
}

const logger = document.querySelector('xxii-settings-about');
const options = { logger, units: UNITS };
const app = new ChatApplication(options);

export { app };
