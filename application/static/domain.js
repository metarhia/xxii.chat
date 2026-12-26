import { userName, addName, markedName } from './names.js';
import { createStaleAnnouncer } from './stale-notice.js';
import { REACTIONS } from './chat.js';
import { MAX_LENGTH, TEXT_LENGTH, QUOTE_LENGTH } from './chat.js';
import { pairOf, pairFor, otherOf, isPair, isStrongId } from './pair.js';
import { addressesOf, contactsOf } from './contact-identity.js';
import { takeContactFragment } from './contact-invitation.js';
import { isPost, labelOf } from './chat.js';
import { isDeleted, containerOf, byPosition } from './chat.js';
import { attachmentsOf } from './chat.js';
import { threadsOf, reactionsOf } from './chat.js';
import { lineageOf } from './chat.js';
import { rootOf, threadOf, threadRootOf } from './replies.js';
import { threadSize } from './replies.js';
import { bindAttachments, isImage, readFile } from './files.js';
import { imageSize } from './files.js';
import { hasFileWork, withFileWork } from './files.js';
import { isVideoFile, importVideo } from './video-library.js';
import { timeOf, dayKey, dayOf, formatSize } from './view.js';
import { formatList, t } from './locale.js';
import { codedError, shownError as codedText } from './coded-error.js';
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
import { inlineStep, isRtl } from './view.js';
import { parseMarkdown, plainOf } from './markdown.js';
import './chat-composer.js';
import { choicesOf, votesOf } from './voting.js';
import { voteControls } from './voting.js';
import { CallPreferences } from './call-preferences.js';
import { ICE_KEY } from './ice.js';
import { Press } from './overlays.js';
import './overlay-components.js';
import './chat-panel.js';
import './chat-sidebar.js';
import { beginActivity, cancelActivity, watchActivity } from './activity.js';
import './chat-header.js';
import './chat-scroll.js';
import './contact-request.js';
import './access-notice.js';
import './recovery-notice.js';
import { REMINDER_KEY, reminderOf, putOff } from './devices-view.js';
import { needsRecovery } from './devices-view.js';
import { AccessView } from './access.js';
import { NodeHistoryView } from './settings-periods.js';
import { createReactionButtons } from './emoji-palette.js';
import './pick-bar.js';
import './toast.js';
import { ITEMS, toolIcon } from './chat-timeline.js';
import { ChatThreads } from './chat-thread.js';
import { Draft } from './chat-draft.js';
import { LiveCalls } from './live-calls.js';
import { CallBook } from './call-book.js';
import { dismissMenu } from './overlays.js';
import { ChatGroups, isClosed, modeText } from './chat-groups.js';
import { isListed, isRostered } from './chat-entry.js';
import { timelineNote, isEarly } from './chat-groups.js';
import { ChatWindow, scopeOf as listScope } from './chat-window.js';
import { commentsOf, placeOf, watchUrlOf, needsDelete } from './chat-window.js';
import { deliveryOf, Transfers } from './delivery.js';
import { chunksOf, generateUUID } from './metautil.js';
import { Mesh } from './mesh.js';
import { createPairingController } from './pairing-controller.js';
import { createDevicesController } from './devices-controller.js';
import { askConfirm } from './confirm-dialog.js';
import { Application } from './application.js';
import { CallSession } from './call.js';
import { guestApi, guestEvent, crossed } from './call-guest.js';
import { requestCallNotifications } from './notifications.js';
import { CallStage, RingAlert } from './stage.js';
import { Recordings, measureRecordings } from './recordings.js';
import { holdFile } from './file-client.js';
import { fileUrlOf } from './file-playback.js';
import { MAX_LENGTH as MAX_PROTECTED_FILE } from './file-manifest.js';
import { localIdsOf, sameIds } from './recording-links.js';
import { linksOf, callLinkText } from './recording-links.js';
import { onCleared } from './site-data.js';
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
import { isFileItem } from './personal-registry.js';
import { linkOf, summaryOf } from './settings-about.js';
import { estimate } from './storage-usage.js';
import { Hidden, isReturning } from './hidden.js';
import { createIcon } from './icons.js';
import { ChatCollections, saveRecord } from './chat-collections.js';
import { saved, followed } from './collections-store.js';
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
  conversationsOf,
  requestStateOf,
  noteLinks,
  noteDamage,
  verifyContact,
  needsVerification,
} from './domain-logical.js';
import { volumeBackend } from './call-volume.js';
import { createDomainSync } from './domain-sync.js';
import { isDirectScope, personalScope } from './scopes.js';
import { ChatMedia } from './chat-media.js';
import { ChatSpeech } from './chat-speech.js';
import { DeviceActions } from './device-actions.js';
import { OwnProfile } from './own-profile.js';
import { canSpeak } from './speech.js';
import { retainTranscripts, stopTranscription } from './speech-controls.js';
import {
  isContactPeer,
  shareContact,
  contactLink,
  mentionTags,
  resolveMentions,
  chooseMention,
} from './chat-contacts.js';
import { openCollection } from './collection-dialog.js';
import { renderCatalogue } from './chat-catalogue.js';
import { button, element } from './view.js';
import { atTime, renderWatchLibrary } from './watch-library.js';
import { timeText, typeOf, SOLO_NAME } from './recording-files.js';

const CLOSING_REASONS = ['escape', 'tab', 'select'];
const MENU_GLYPHS = {
  bookmark: 'bookmark',
  follow: 'chat',
  'check-history': 'check',
};

const PANELS = {
  pins: 'shell.panel.pins',
  members: 'shell.panel.members',
  capture: 'shell.panel.recording',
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
    label: 'shell.command.playlists',
    run: (app) => app.openWatchCollection('playlists'),
  },
  later: {
    iconName: 'clock',
    label: 'shell.command.later',
    run: (app) => app.openWatchCollection('later'),
  },
  continueWatching: {
    iconName: 'resume',
    label: 'shell.command.continueWatching',
    run: (app) => app.openWatchCollection('continueWatching'),
  },
  saved: {
    iconName: 'bookmark',
    label: 'shell.command.saved',
    run: (app) => app.collections.openSaved(),
  },
  followed: {
    iconName: 'threads',
    label: 'shell.command.followed',
    run: (app) => app.collections.openFollowed(),
  },
  settings: {
    icon: '⚙',
    label: 'shell.command.settings',
    run: (app) => app.openSettings(''),
  },
  shortcuts: {
    icon: '⌨',
    label: 'shell.command.shortcuts',
    run: (app) => app.openSettings('shortcuts'),
  },
  recordings: {
    iconName: 'recordings',
    label: 'shell.command.recordings',
    run: (app) => app.openLibrary(),
  },
  capture: {
    icon: '⏺',
    label: 'shell.command.capture',
    run: (app) => app.openCapture(''),
  },
};

const NAV_ACTIONS = {
  mine: (app, { chat }) => app.jumpToReply(chat),
  more: (app, dataset, button) => app.toggleNavMenu(button),
};

const HIDING = {
  chat: {
    kind: 'chats',
    text: (name) => t('shell.hide.left', { name }),
  },
  feed: {
    kind: 'feeds',
    text: (name) => t('shell.hide.unsubscribed', { name }),
  },
  contact: {
    kind: 'contacts',
    text: (name) => t('shell.hide.removed', { name }),
  },
  group: {
    kind: 'chats',
    text: (name) => t('shell.hide.hidden', { name }),
  },
};

const LEAVE_LABELS = {
  chat: 'shell.nav.leave.chat',
  feed: 'shell.nav.leave.feed',
  contact: 'shell.nav.leave.contact',
  group: 'shell.nav.leave.group',
};

const HIDE_LABELS = {
  chat: 'shell.nav.hide.chat',
  feed: 'shell.nav.hide.feed',
};

const NAV_MENU_ACTIONS = {
  pin: (app, entry, target) => app.setSidebarPin(target, entry.pinned),
  catalogue: (app, entry, { id }) => app.listInCatalogue(id),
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
    const done = () => {
      clearTimeout(timer);
      finish();
    };
    const arm = (video) => {
      if (video.readyState >= 2) return void done();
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

const revealVideos = async (openings) => {
  for (const opening of openings) {
    opening.task.update({ progress: OPEN_PROGRESS });
    await revealVideo(opening.name);
    opening.task.finish();
  }
};

const beginVideoTask = (file) => {
  const control = new AbortController();
  const task = beginActivity({
    title: file.name || t('chat.video'),
    detail: t('chat.activity.preparing'),
    progress: 0,
    cancel: () => control.abort(),
  });
  let uploading = false;
  const update = (patch) => {
    if (patch.detail === t('chat.activity.uploading')) uploading = true;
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

const ERROR_KEYS = {
  'chat/pins': 'error.chat.pins',
  'chat/identity': 'error.chat.identity',
  'chat/account': 'error.chat.accountChanged',
  'chat/video': 'error.chat.videoPending',
  'chat/files': 'error.chat.noFiles',
  'chat/forward': 'error.chat.forwardProtected',
  'chat/missing': 'error.chat.fileMissing',
  'call/start': 'error.call.notStarted',
  'call/forbidden': 'error.call.forbidden',
};

const fail = (code) => codedError(code, t(ERROR_KEYS[code]));

const shownError = (error) => {
  const key = ERROR_KEYS[error?.code];
  return key ? t(key) : codedText(error);
};

const beginCall = (app, options) => {
  requestCallNotifications();
  app.startCall(app.chat, options).catch((error) => app.callFailed(error));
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
      label: t(label),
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
  'check-history': (app, id) => app.checkMessage(id),
  'read-aloud': (app, id) => app.speech.readMessage(id),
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
  'join-call': (app, call) => beginCall(app, { call, camera: false }),
  'join-video': (app, call) => beginCall(app, { call, camera: true }),
  'call-back': (app) => beginCall(app),
  resend: (app, id) => app.resend(id),
  'cancel-send': (app, id) => app.cancelSend(id),
  restore: (app, id) =>
    app.restoreDeleted(id).catch((error) => app.report(error)),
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
    if (!event.repeat) app.speech.readMessage(item.dataset.id);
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
  'settings-section': (app) => app.settings.showList(),
};

const LIGHTBOX_KEYS = { ArrowLeft: -1, ArrowRight: 1 };
const CHAT_KEYS = { ArrowUp: -1, ArrowDown: 1 };

const STATES = {
  linked: 'shell.status.linked',
  online: 'shell.status.online',
  away: 'shell.status.away',
  offline: 'shell.status.offline',
  unknown: 'shell.status.unknown',
};

const STATUS_ORDER = ['linked', 'online', 'away', 'offline', 'unknown'];
const UNITS = [
  'admission',
  'presence',
  'signal',
  'files',
  'ice',
  'call',
  'stream',
];
const PERSON_FLAGS = ['mic', 'camera', 'screen', 'windowShare', 'hand'];
const PROGRAM_FLAGS = ['recording', 'live', 'optOut'];
const CALL_FLAGS = PERSON_FLAGS.concat(PROGRAM_FLAGS);
const TITLE = 'shell.title';
const DIRECT_ENCRYPTION = describeApplication(true);
const NARROW = '(max-width: 900px)';
const COARSE = '(pointer: coarse)';
const FLASH_COLOR = 'rgba(255, 97, 0, 0.25)';
const GROUP_MS = 5 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const UNDO_MS = 5000;
const DELETE_DELAY_MS = UNDO_MS + 2000;
const QUEUED = ['pending', 'failed'];
const COVERS = ['collections', 'dashboard', 'settings'];
const FLASH_MS = 1600;
const MENU_INDENT_PX = 48;
const BOTTOM_PX = 40;
const SEARCH_DELAY_MS = 250;
const SEARCH_LIMIT = 50;
const SEARCH_WINDOW = 500;
const SUMMARY_PAGE = 100;
const SAVED = 'saved-messages';
const FOLLOWED = 'followed-threads';
const RECORDING_CARDS_KEY = 'xxii:recording-cards';
const CHAT_KEY = 'xxii:chat';
const DRAFTS_KEY = 'xxii:drafts:';
const MENTION_DRAFTS_KEY = 'xxii:mention-drafts:';
const SIDEBAR_KEY = 'xxii:sidebar';
const TAB_KEY = 'xxii:tab';

const keyOf = (target) => `${target.kind}:${target.id}`;

const navigationOf = (owner) => {
  try {
    return sessionStorage.getItem(`${CHAT_KEY}:${owner}`) ?? '';
  } catch {
    return '';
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

const roomOf = (chat, read = Infinity) => ({
  chat,
  article: '',
  timelineOffset: 0,
  picked: null,
  pickAnchor: '',
  editing: '',
  linked: '',
  linkTime: null,
  reaching: '',
  divider: read,
  backTo: '',
  lastMine: '',
  found: null,
  pins: null,
  prior: '',
});

const joined = (first, second) => ({
  keys: (entity) => [...first.keys(entity), ...second.keys(entity)].values(),
  get: (id) => first.get(id) ?? second.get(id),
});

const timeOfItem = (item) => item?.body?.timestamp ?? item?.period ?? 0;

const nfc = (text) => text.normalize('NFC');

const mentionList = (targets) => {
  const list = JSON.parse(targets);
  return list.toSorted((a, b) => (a[0] < b[0] ? -1 : 1));
};

const withMentions = (body, targets) => {
  const list = mentionList(targets);
  if (list.length > 0) body.mentions = list;
  return body;
};

const urlOfFile = (file) => {
  const { blob, name, scope, mime, size, message } = file;
  return fileUrlOf(blob, name, scope, mime, size, message);
};

const loadFile = async (file, signal) => {
  if (file.blob) {
    const response = await fetch(urlOfFile(file), { signal });
    return response.ok ? response.blob() : null;
  }
  const local = await readFile(file);
  signal?.throwIfAborted();
  return local;
};

const outgoingFileOf = (saved, note) => {
  const file = {
    local: saved.local,
    name: saved.name,
    mime: saved.mime,
    size: saved.size,
  };
  for (const name of ['width', 'height', 'duration']) {
    if (Number.isFinite(saved[name])) file[name] = Math.round(saved[name]);
  }
  if (note?.presentation) {
    file.presentation = note.presentation;
    file.waveform = note.waveform ?? '';
  }
  return file;
};

const betterStatus = (current, next) => {
  if (!current) return next;
  const order = STATUS_ORDER;
  return order.indexOf(next) < order.indexOf(current) ? next : current;
};

const shortId = (peer) => `peer-${peer.slice(0, 6)}`;

const NO_NAMES = new Map();

const squash = (text) => text.replace(/\s+/g, ' ').trim();

const hasFragment = (record, fragment) => {
  const part = squash(fragment);
  const texts = [record.title, record.content].filter(Boolean);
  return texts.some((text) => squash(plainOf(text)).includes(part));
};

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

const pickLine = (record, name) => `${userName(name)}: ${record.content}`;

const CONTROLS = 'button, a, input, .message-editor, .speech-transcript';
const replyTargetOf = (event) => {
  const item = event.target.closest('.message');
  if (!item?.dataset.id) return null;
  const isControl = event.target.closest(CONTROLS) !== null;
  return isControl ? null : item;
};

const quoteOf = (id, view, nameOf, fragment = '') => {
  const parent = view.records.get(id);
  if (fragment) {
    const label = !parent
      ? t('chat.quote.missing')
      : !hasFragment(parent, fragment) && t('chat.quote.absent');
    if (label) return { id, nick: '', label, text: fragment };
    return { id, nick: nameOf(parent), text: fragment };
  }
  if (!parent) return { id, nick: '', text: t('chat.quote.earlier') };
  const files = view.attachments.get(id) ?? [];
  const names = formatList(files.map((file) => file.name));
  const line = (parent.title ?? plainOf(parent.content)).split('\n')[0];
  const text = line || (names ? t('chat.quote.files', { names }) : '');
  return { id, nick: nameOf(parent), text };
};

const articleInfo = (view) =>
  t('chat.article.info', { count: view.shown.length - 1 });

const pointBelow = (item) => {
  const rect = item.getBoundingClientRect();
  const x = isRtl(item)
    ? rect.right - MENU_INDENT_PX
    : rect.left + MENU_INDENT_PX;
  return { x, y: rect.bottom };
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
  const nick = userName(record.nick) || t('chat.guest');
  if (typeof record.stopped === 'number') {
    const minutes = minutesBetween(record.timestamp, record.stopped);
    const key =
      record.call === '' ? 'call.card.captured' : 'call.card.recordedMin';
    return t(key, { nick, minutes });
  }
  const key = isLive ? 'call.card.recording' : 'call.card.recorded';
  return t(key, { nick });
};

const isInCall = (session) =>
  session?.phase === 'joined' || session?.phase === 'reconnecting';

const isMissed = (record) => record.peak === 1 && isPair(record.chat);

const callLabel = (record, live) => {
  const nick = userName(record.nick) || t('chat.guest');
  if (typeof record.ended === 'number') {
    const missed = isMissed(record);
    if (missed) return t('call.card.missed', { nick });
    const minutes = minutesOf(record);
    const people = (record.names || '').split(', ').map(userName);
    const names = formatList(people);
    return t('call.card.ended', { nick, minutes, names });
  }
  const time = timeOf(record.timestamp);
  if (!live) return t('call.card.started', { nick, time });
  return t('call.card.live', { nick, time, count: live.count });
};

const callAction = (record, live) => {
  if (typeof record.ended !== 'number') {
    if (!live) return null;
    return { action: 'join-call', label: t('call.join.audio') };
  }
  const missed = isMissed(record);
  if (!missed) return null;
  return { action: 'call-back', label: t('call.card.callBack') };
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
    if (placeOf(item.chat)?.chat === chat) return item.call;
  }
  return '';
};

class ChatApplication extends Application {
  constructor(config = {}) {
    super(config);
    this.userId = '';
    this.deviceId = '';
    this.identityReady = null;
    this.directBound = false;
    this.directList = new Map();
    this.directUser = '';
    this.blockBusy = new Set();
    this.contactBook = readBook();
    this.username = '';
    this.room = roomOf('');
    this.panel = '';
    this.threads = new ChatThreads();
    this.forwarding = [];
    this.view = null;
    this.drafts = new Map();
    this.media = new ChatMedia();
    this.speech = new ChatSpeech(this);
    this.deviceActions = new DeviceActions(this);
    this.ownProfile = new OwnProfile(this);
    this.collections = new ChatCollections(this);
    this.requestPaint = '';
    this.menuFragment = '';
    this.menuAsk = null;
    this.unread = new Map();
    this.searchTimer = null;
    this.clockNoted = false;
    this.sync = null;
    this.personalReady = null;
    this.personal = createPersonalHub({
      report: (error) => this.logger.log('Personal state:', error.message),
      onFail: () => this.showNotification(t('error.chat.sync'), 'error'),
    });
    const canUse = () => this.canUsePersonal();
    const onChange = () => this.personalChanged();
    connectCollections(this.personal, canUse, onChange);
    this.personal.subscribe('contacts', onChange);
    this.personal.subscribe('profile', () => this.updateInterface());
    this.personal.register('contact-volume', volumeBackend(preferences));
    this.sync = createDomainSync({
      hub: this.personal,
      localDrafts: () => this.localDrafts(),
      scope: () => this.activePersonalScope(),
      canApply: () => document.activeElement !== this.composerView.input,
      onApply: (stored) => this.applyDrafts(stored),
      onProfile: ({ nick, avatar, operation }) => {
        if (nick && nick !== this.username) this.showUsername(nick);
        this.ownProfile.apply(avatar, operation);
      },
    });
    this.personal.subscribe('sidebar-pins', () => this.scheduleRender());
    this.hidden = new Hidden(this.personal, canUse, onChange);
    this.groups = new ChatGroups(this);
    this.people = null;
    this.undo = null;
    this.undoTimer = null;
    this.cache = new Map();
    this.transfers = new Transfers();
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
    this.callStage = null;
    this.callSession = null;
    this.callToken = '';
    this.callLeaving = null;
    this.callOpening = false;
    this.pairingController = null;
    this.devicesController = null;
    this.capture = null;
    this.captureAsk = null;
    this.callHold = false;
    this.liveCalls = new LiveCalls();
    this.callBook = null;
    this.callBound = false;
    this.callBinding = null;
    this.callLost = false;
    this.linkReady = null;
    this.synced = false;
    this.ring = new RingAlert({
      preferences: () => this.settings.appearance.settings,
      answer: (kind) => {
        this.answerRing(kind).catch((error) => this.callFailed(error));
      },
      decline: () => {
        this.declineRing().catch((error) => this.report(error));
      },
    });
    this.windows = new Map();
    this.votesSent = new Map();
    this.summaries = new Map();
    this.marking = new Map();
    this.commentAsks = new Set();
    this.recordingCards = new Map();
    this.languageHolds = new Set();
    this.cardLocals = {};
    this.cardOwner = null;
    this.chatsBound = false;
    this.notices = new MessageNotices({
      preferences: () => this.settings.appearance.settings,
      me: () => this.userId,
      names: {
        nick: (peer, nick, chat) => this.shownName(peer, nick, chat),
        chat: (chat) => this.chatName(chat),
      },
      isHidden: (chat) =>
        this.isHiddenChat(chat) || this.groups.isRequest(chat),
      isFollowed: (chat, id) => this.isFollowed(chat, id),
      canDirect: (chat) => !this.contactState(chat),
    });
    this.mesh = new Mesh(this);
    this.meshFocus = '';
    this.mesh.on('peers', () => this.forgetPeople());
    this.mesh.on('links', () => {
      this.forgetPeople();
      this.showLinks();
      this.noteContacts();
    });
    this.mesh.on('leader', () => this.logger.log('This tab runs the mesh'));
    this.mesh.on('error', (error) => this.logger.log('Mesh:', error.message));
    const isSidebarHidden = readSetting(SIDEBAR_KEY, '') === 'hidden';
    this.app.setSidebarHidden(isSidebarHidden);
    this.settingsScreen.pages.profile.nick = this.username;
    this.preferences = new CallPreferences(
      this.settingsScreen,
      () => this.callStage,
      (text) => this.showNotification(text, 'warning'),
      this.personal,
    );
    this.nodeHistory = new NodeHistoryView({
      page: this.settingsScreen.pages.periods,
      notify: (text, type) => this.showNotification(text, type),
      report: (error) => this.report(error),
      isAdministrator: () => this.access.isAdministrator,
    });
    this.settings = new SettingsView(
      this.app,
      this.settingsScreen,
      this.settingsNav,
      this.settingsHooks(),
    );
    this.access = new AccessView({
      page: this.settingsScreen.pages.access,
      notice: this.app.access,
      open: () => this.openSettings('access'),
      notify: (text, type) => this.showNotification(text, type),
      report: (error) => this.report(error),
      account: () => this.userId,
      copy: (userId) => this.writeClipboard(userId, t('app.copy.person')),
    });
    const recovery = this.app.recovery;
    recovery.addEventListener('xxii-recovery-later', () => {
      this.saveReminder(putOff(this.reminder(), Date.now()));
    });
    recovery.addEventListener('xxii-recovery-setup', () => this.openRecovery());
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
        attach: (read) => this.attachRecordings(read),
        remote: () => this.syncedRecordings(),
        moreRemote: () => this.personal.more('recordings'),
        hasMoreRemote: () => this.personal.hasMore('recordings'),
        publish: {
          destinations: () => this.videoDestinations(),
          send: (target, file) => this.publishFile(target, file),
        },
      },
    );
    this.personal.subscribe('recordings', () => this.refreshRecordings());
    this.deviceActions.renderIce();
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
      paintReading: (id, control) => this.speech.paint(id, control),
      loadFile: (file, signal) => loadFile(file, signal),
      saveVideo: (id) => this.saveIncomingVideo(id),
      transcriptOf: (file, load) => this.speech.transcriptOf(file, load),
      createNote: (file, load, actions) =>
        this.media.create(file, load, actions),
      imageSource: (file) => urlOfFile(file),
      fileState: (blob) => this.transfers.fetching(blob),
      authorFace: (author, id) => this.authorFace(author, id),
      authorName: (author, nick) => this.shownName(author, nick),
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
    this.lightbox.loadImage = (file) => Promise.resolve(urlOfFile(file));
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
      voice: () => this.speech.openNote('voice'),
      circle: () => this.speech.openNote('circle'),
      mention: () => this.pickMention(),
      dictate: () => this.speech.dictate(),
      read: (text) => this.speech.read(plainOf(text)),
      files: (files) => this.addFiles(files),
      'remove-file': (index) => this.removeFile(index),
      'voice-format': (index) => this.speech.toggleFormat(index),
      'retry-voice': (value) => this.speech.retry(value),
      draft: () => this.saveDraft(),
      focus: () => this.closeSearch(),
      submit: () => this.submit(),
    };
    this.composerView.configurePending({
      forget: (root) => this.media.forget(root),
      transcriptOf: (file, load) =>
        this.speech.transcriptOf(file, load, this.scopeOf(this.chat)),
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
        this.setSidebarPin(target, !this.isSidebarPinned(keyOf(target)));
      },
      'shared-media': () => {
        this.collections.openMedia().catch((error) => this.report(error));
      },
      follow: () => this.toggleFollow(),
      'edit-topic': () => this.editDescription(),
      'save-topic': (text) => this.saveDescription(text),
      'close-topic': () => this.closeDescription(),
      'close-search': () => this.closeSearch(),
      filter: (text) => this.search(text),
    };
    const pick = {
      copy: () => this.copyPicked(),
      forward: () => this.forwardPicked(),
      delete: () => this.deletePicked(),
      close: () => this.closePicking(),
    };
    const scroll = {
      older: () => this.loadOlder(),
      newer: () => this.loadNewer(),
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
    if (isListed(this.chat)) return void this.groups.act(this.chat, action);
    const peer = this.peerOf(this.chat);
    if (action === 'accept') {
      return void this.updateContactRequest('accepted', peer);
    }
    if (action === 'request') {
      return void this.updateContactRequest('requested', peer);
    }
    if (action === 'verify') {
      return void verifyContact(this, peer).catch((error) =>
        this.report(error),
      );
    }
    if (action === 'unblock' || action === 'block') {
      return void this.toggleBlock(peer);
    }
    if (action === 'cancel') {
      return void this.updateContactRequest('cancel', peer);
    }
    this.updateContactRequest('declined', peer);
  }

  setupSettingsEvents() {
    const { profile, network } = this.settingsScreen.pages;
    profile.addEventListener('xxii-settings-nick', ({ detail }) => {
      this.syncUsername(detail);
    });
    profile.savePhoto = (file, signal) => this.ownProfile.set(file, signal);
    network.addEventListener('xxii-network-switch-node', ({ detail }) => {
      this.switchNode(detail).catch((error) =>
        this.showNotification(shownError(error), 'warning'),
      );
    });
    network.addEventListener('xxii-network-flags', ({ detail }) => {
      this.deviceActions.saveIceFlags(detail);
    });
    network.addEventListener('xxii-network-add', (event) => {
      const isAdded = this.deviceActions.addIceServer(event.detail);
      if (!isAdded) event.preventDefault();
    });
    network.addEventListener('xxii-network-remove', ({ detail }) => {
      this.deviceActions.removeIceServer(detail);
    });
  }

  setupEvents() {
    this.setupComposer();
    this.setupChatBars();
    this.profileRow.addEventListener('xxii-profile-version', () =>
      this.deviceActions.versionClick(),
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
    this.sidebar.addEventListener('xxii-sidebar-catalogue', () =>
      this.openCatalogue(),
    );
    this.sidebar.addEventListener('xxii-sidebar-create', ({ detail }) =>
      this.groups.create(detail).catch((error) => this.report(error)),
    );
    const collections = COLLECTION_NAV.map((id) => {
      const { iconName, label } = COMMANDS[id];
      return { id, iconName, label: t(label) };
    });
    this.sidebar.paintCollections(collections);
    watchActivity((items) => this.sidebar.paintActivity(items));
    this.sidebar.addEventListener('xxii-sidebar-cancel', ({ detail }) => {
      cancelActivity(detail);
    });
    this.sidebar.addEventListener('xxii-sidebar-collection', ({ detail }) =>
      COMMANDS[detail].run(this),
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
      if (this.room.picked) return;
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
    this.panelView.addEventListener('xxii-panel-more-pins', () => {
      const next = this.room.pins?.next ?? 0;
      if (next > 0) this.loadPins(next);
    });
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
      this.refreshCallLink();
      this.metacom
        .load('nodehistory')
        .then(() => this.nodeHistory.bind(this.api.nodehistory))
        .catch(() => null);
      this.api.identity.on('changed', ({ reason }) => {
        pendingInvite = null;
        this.identityChanged(reason).catch((error) => this.report(error));
      });
      this.api.identity.on('upstreamReady', () => {
        this.access.refresh().catch((error) => this.report(error));
        this.mesh.attach().catch((error) => this.report(error));
        this.refreshCallLink();
        if (!this.callBound) return;
        this.loadLiveCalls().catch((error) => this.report(error));
      });
      if (this.api.personal?.state) {
        this.personalReady = this.ensureIdentity()
          .then(() => this.personal.bind(this.api.personal))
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
          if (this.readContactLink()) return;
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
    const fileChanged = (event) => {
      this.ownProfile.load();
      this.fileStored(event);
    };
    const fileSending = (progress) => this.paintSending(progress);
    const fileFetching = (progress) => {
      const text = this.transfers.fetched(progress);
      this.messageList.paintFile(progress.blob, text);
    };
    const fileEvents = {
      changed: fileChanged,
      sending: fileSending,
      progress: fileFetching,
    };
    const accountDamaged = ({ userId }) => {
      if (this.userId) this.showContactNotices(noteDamage(this, userId));
    };
    this.on('ready', () => {
      this.api.accounts?.off('damaged', accountDamaged);
      this.api.accounts?.on('damaged', accountDamaged);
      const files = this.api.protectedfiles;
      for (const [name, listener] of Object.entries(fileEvents)) {
        files?.off(name, listener);
        files?.on(name, listener);
      }
      this.restoreTransfers().catch((error) => this.report(error));
    });
    this.on('remote', () => {
      this.access.bind(this.api.admission);
      this.bindCalls().catch((error) => this.report(error));
      openInvite();
      this.ensureIdentity()
        .then(() => this.mesh.attach())
        .catch((error) => this.report(error));
    });
    this.on('status', ({ connected }) => {
      this.deviceActions.forgetIce();
      this.showStatus(connected);
      if (!connected) {
        this.noteCallDown();
        return;
      }
      this.restoreCall();
    });
    this.on('network', () => this.updateInterface());
    this.on('protection', () => this.updateInterface());
    this.on('version', (versions) => this.deviceActions.showVersion(versions));
    this.on('storage', ({ message }) =>
      this.showNotification(message, 'error'),
    );
    this.on('install', () => this.deviceActions.showInstall(true));
    this.on('installed', () => this.deviceActions.showInstall(false));

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.syncUsername();
      else this.scheduleRender();
      this.ring.onVisibility();
    });
    window.addEventListener('resize', () => this.closeMenu());
    window.addEventListener('popstate', () => this.handlePopState());
    window.addEventListener('hashchange', () => this.readContactLink());
    window.addEventListener('storage', (event) => this.handleStorage(event));
    onCleared(() => location.replace('/'));
    navigator.serviceWorker?.addEventListener('message', (event) =>
      this.handleWorkerMessage(event.data),
    );
    window.addEventListener('beforeunload', () => this.syncUsername());
    window.addEventListener('pagehide', () => {
      this.sync?.flushAll();
      this.speech.close();
      const session = this.callSession;
      this.callStage?.pagehide();
      if (session) session.leave().catch((error) => this.report(error));
      if (this.panel === 'capture') this.hidePanel(false);
      this.mesh.stop();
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
    this.deviceActions.forgetIce();
    this.deviceActions.renderIce();
    this.contactBook = readBook(this.userId);
    if (this.userId) this.room = roomOf(navigationOf(this.userId));
    if (found?.enrolled) {
      this.username = '';
      this.ownProfile.reset();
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

  get chat() {
    return this.room.chat;
  }

  bindDirect() {
    if (this.directBound) return;
    this.directBound = true;
    const { direct } = this.api;
    direct.on('state', (view) => this.directState(view));
    direct
      .state()
      .then((view) => this.directState(view))
      .catch((error) => this.report(error));
  }

  async bindChats() {
    await this.metacom.load('chat');
    const api = this.metacom.api.chat;
    api.on('changed', (event) => this.chatChanged(event));
    api.on('summary', ({ items }) => this.noteSummaries(items, true));
    api.on('progress', (state) => this.showHistory(state));
    this.readHistory();
    this.ownProfile.pictures.bind(api);
    this.chatsBound = true;
    const { items } = await api.summary({});
    this.noteSummaries(items, false);
    this.notices.listed();
  }

  readHistory(retry = false) {
    if (!this.api?.chat?.history) return;
    this.api.chat
      .history({ retry })
      .then((state) => this.showHistory(state))
      .catch((error) => this.report(error));
  }

  showHistory(state) {
    this.settings.storage.showHistory(state);
    const { problem } = state;
    if (this.historyProblem === problem) return;
    this.historyProblem = problem;
    if (problem === 'space') {
      this.showNotification(t('shell.history.space'), 'warning');
    } else if (problem === 'rewritten') {
      this.showNotification(t('shell.history.rewritten'), 'warning');
    }
  }

  chatChanged(event) {
    if (event.pending.some(({ code }) => code === 'ECLOCK')) this.noteClock();
    this.groups.changed(event);
    const { pins } = this.room;
    if (event.reset) this.ownProfile.pictures.clear();
    if (
      pins?.scope === event.chat &&
      (event.reset || event.targets.length > 0)
    ) {
      this.room.pins = null;
      if (this.panel === 'pins') this.scheduleRender();
    }
    const opened = this.windows.get(event.chat);
    if (!opened) return;
    opened
      .apply(event)
      .then(() => this.scheduleRender())
      .catch((error) => this.report(error));
  }

  noteClock() {
    if (this.clockNoted) return;
    this.clockNoted = true;
    this.showNotification(t('shell.clock'), 'warning');
  }

  noteSummaries(items, isNews) {
    for (const summary of items) {
      const before = this.summaries.get(summary.chat);
      this.summaries.set(summary.chat, summary);
      this.noteUnread(summary);
      this.retypeWindow(summary.chat);
      if (placeOf(summary.chat)?.kind === 'direct') this.people = null;
      if (isNews) this.notices.update(before, summary);
      this.reviveContact(summary);
    }
    this.groups.settle();
    this.scheduleRender();
  }

  async startSync() {
    const gate = globalThis.__xxiiSyncGate;
    if (gate && typeof gate.then === 'function') await gate;
    await this.ensureIdentity();
    this.bindDirect();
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
      await bindAttachments(this.metacom);
      await this.bindChats();
      this.synced = true;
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
      lines.push(t('shell.node.previous', { key: review.previous }));
      lines.push(t('shell.node.replacement', { key: review.fingerprint }));
      lines.push(t('shell.node.confirm'));
    }
    lines.push(t('shell.node.keeps'));
    const approved = await askConfirm({
      title: review ? t('shell.node.verify') : t('shell.node.switch'),
      lines,
      action: t('shell.node.action'),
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

  directState(view) {
    if (!this.userId || (view.userId && view.userId !== this.userId)) return;
    if (view.deviceId && view.deviceId !== this.deviceId) return;
    const previous = this.directList;
    this.directList = conversationsOf(view);
    for (const [id, item] of this.directList) {
      if (!item.keyChanged || previous.get(id)?.keyChanged) continue;
      const name = this.personName(item.peer);
      this.showNotification(t('account.keyChanged', { name }), 'warning');
    }
    this.directUser = this.userId;
    this.paintRecovery();
    for (const [scope, opened] of this.windows) {
      const place = placeOf(scope);
      if (place?.kind !== 'direct' || this.scopeOf(place.chat)) continue;
      opened.close();
      this.windows.delete(scope);
    }
    this.people = null;
    this.groups.settle();
    this.scheduleRender();
  }

  contactsLoaded() {
    return this.userId !== '' && this.directUser === this.userId;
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
    noteLinks(this, [...this.mesh.links.values()])
      .then((notices) => this.showContactNotices(notices))
      .catch((error) => this.report(error));
  }

  showContactNotices(notices) {
    for (const { userId, nick } of notices) {
      const name = userName(nick) || this.personName(userId);
      this.showNotification(t('account.identityChanged', { name }), 'warning');
    }
    if (notices.length > 0) this.scheduleRender();
  }

  scopeOf(chat) {
    if (isListed(chat)) return chat;
    if (!isPair(chat)) return '';
    const isOpen = this.directList.get(chat)?.state === 'open';
    return this.peerOf(chat) && isOpen ? listScope(chat) : '';
  }

  summaryOf(chat) {
    if (!isListed(chat) && !isPair(chat)) return null;
    return this.summaries.get(listScope(chat)) ?? null;
  }

  homeChat(except = '') {
    const { chat, group, feed } = this.groups.rows();
    const isOther = (row) => row.chat !== except;
    const home = [chat, group, feed].flat().find(isOther);
    return home?.chat ?? '';
  }

  windowOf(chat) {
    const scope = this.chatsBound ? this.scopeOf(chat) : '';
    if (!scope || this.groups.isRequest(chat)) return null;
    return this.windows.get(scope) ?? this.openWindow(scope);
  }

  loadedWindow(chat) {
    return this.windows.get(this.scopeOf(chat)) ?? null;
  }

  articleWindow() {
    const { article } = this.room;
    if (!article || !this.windowOf(this.chat)) return null;
    const scope = commentsOf(this.chat, article);
    return this.windows.get(scope) ?? this.openWindow(scope);
  }

  windowHolding(id) {
    const found = this.room.found?.window;
    if (found?.has(id)) return found;
    for (const opened of this.windows.values()) {
      if (opened.has(id)) return opened;
    }
    return null;
  }

  openWindow(scope) {
    const chat = placeOf(scope)?.chat ?? '';
    const isFeed = this.isFeedChat(chat);
    const opened = new ChatWindow({ api: this.api.chat, scope, isFeed });
    this.windows.set(scope, opened);
    opened
      .newest()
      .then(() => this.windowLoaded(opened))
      .catch((error) => this.report(error));
    return opened;
  }

  retypeWindow(chat) {
    const opened = this.windows.get(chat);
    if (!opened || opened.isFeed === this.isFeedChat(chat)) return;
    opened.close();
    this.windows.delete(chat);
  }

  keepWindows(scopes) {
    for (const [scope, opened] of this.windows) {
      if (scopes.includes(scope)) continue;
      opened.close();
      this.windows.delete(scope);
    }
  }

  personalChanged() {
    this.people = null;
    this.countUnread();
    this.scheduleRender();
  }

  countUnread() {
    this.unread = new Map();
    for (const summary of this.summaries.values()) this.noteUnread(summary);
  }

  noteUnread({ chat: scope, unread }) {
    const place = placeOf(scope);
    if (!place || place.post) return;
    const { chat } = place;
    const isShown = !this.isHiddenChat(chat) && !this.groups.isRequest(chat);
    if (unread > 0 && isShown) this.unread.set(chat, unread);
    else this.unread.delete(chat);
  }

  isHiddenChat(chat) {
    if (isPair(chat)) {
      const peer = this.peerOf(chat);
      return isBlocked(peer) || this.hidden.has('contacts', peer);
    }
    return this.hidden.has('chats', chat) || this.hidden.has('feeds', chat);
  }

  reviveContact(summary) {
    const place = placeOf(summary.chat);
    if (place?.kind !== 'direct') return;
    const peer = this.peerOf(place.chat);
    if (!peer || !this.hidden.has('contacts', peer)) return;
    const at = this.hidden.hiddenAt('contacts', peer);
    if (isReturning(summary, this.userId, at)) {
      this.hidden.restore('contacts', peer);
    }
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

  unreadOf(chat) {
    return this.unread.get(chat) ?? 0;
  }

  repliesCount(chat) {
    return this.summaryOf(chat)?.replies ?? 0;
  }

  mentionsCount(chat) {
    return this.summaryOf(chat)?.mentions ?? 0;
  }

  myReplies() {
    const records = this.view?.records ?? new Map();
    const found = [];
    for (const record of records.values()) {
      const parent = records.get(record.replyTo);
      const isMine = parent?.author === this.userId;
      const isTheirs = !this.isOwn(record.author) && !isDeleted(record);
      if (isMine && isTheirs && record.seq > this.room.divider) {
        found.push(record);
      }
    }
    return found.sort(byPosition).map((record) => record.id);
  }

  async jumpToReply(chat) {
    if (chat !== this.chat) {
      const peer = this.peerOf(chat);
      if (peer) this.selectDirect(peer);
      else this.selectChat(chat);
    }
    await this.windowOf(chat)?.settled();
    if (chat !== this.chat) return;
    this.renderMessages(false);
    const list = this.myReplies();
    if (list.length === 0) return void this.scrollToStart();
    const index = list.indexOf(this.room.lastMine);
    const reply = list[(index + 1) % list.length];
    this.room.lastMine = reply;
    this.jumpToQuoted(reply);
  }

  markRead(isAtBottom) {
    if (this.groups.isRequest(this.chat) || this.isSearching()) return;
    const isSeen = isAtBottom && !document.hidden && !this.app.viewName;
    const opened = this.loadedWindow(this.chat);
    if (!isSeen || !opened?.loaded || opened.more.after) return;
    const { scope, last: seq } = opened;
    const summary = this.summaries.get(scope);
    const read = Math.max(summary?.read.seq ?? 0, opened.head.read);
    if (seq <= read || (this.marking.get(scope) ?? 0) >= seq) return;
    this.marking.set(scope, seq);
    if (summary && (!isPair(this.chat) || seq >= summary.head.seq)) {
      const head = { seq, shown: summary.head.shown };
      const marked = { ...summary, read: head, unread: 0, mentions: 0 };
      this.summaries.set(scope, { ...marked, replies: 0 });
      this.unread.delete(this.chat);
    }
    this.api.chat.mark({ chat: scope, seq }).catch((error) => {
      this.marking.delete(scope);
      this.report(error);
    });
  }

  handleStorage({ key }) {
    if (this.settings?.isOpen) this.settings.sync(key);
    if (key === null || key === RECORDING_CARDS_KEY) this.cardOwner = null;
    if (key === SIDEBAR_KEY || key === null) {
      const hidden = readSetting(SIDEBAR_KEY, '') === 'hidden';
      this.app.setSidebarHidden(hidden);
    }
    if (key === null || key.startsWith(BOOK_KEY)) {
      this.contactBook = readBook(this.userId);
      this.scheduleRender();
    }
    if (key === ICE_KEY || key === null) {
      this.deviceActions.forgetIce();
      this.deviceActions.renderIce();
    }
  }

  openRoom(chat) {
    this.dropPicking();
    this.dropEdit();
    this.dropArticle();
    this.hideBack();
    clearTimeout(this.searchTimer);
    const summary = this.summaryOf(chat);
    const read = summary?.unread > 0 ? summary.read.seq : Infinity;
    this.room = roomOf(chat, read);
    const scope = this.scopeOf(chat);
    this.keepWindows(scope ? [scope] : []);
    saveNavigation(this.userId, chat);
  }

  scheduleRender() {
    this.focusMesh();
    if (this.isRenderScheduled) return;
    this.isRenderScheduled = true;
    requestAnimationFrame(() => {
      this.isRenderScheduled = false;
      this.render();
    });
  }

  render() {
    this.focusMesh();
    const isAtBottom = this.isAtBottom();
    this.reconcileBlocks();
    this.markRead(isAtBottom);
    const contacts = this.renderContacts();
    this.renderChannels();
    this.renderMessages(isAtBottom);
    this.renderPanel(contacts);
    this.renderComposer();
    this.updateTitle();
    this.callStage?.paintCounts();
  }

  focusMesh() {
    if (!this.mesh) return;
    const recent = [...this.directList.keys()]
      .filter((chat) => this.scopeOf(chat))
      .toSorted((a, b) => this.lastTime(b) - this.lastTime(a))
      .map((chat) => this.scopeOf(chat));
    const groups = [...this.summaries.keys()].filter((chat) => {
      const isMember = isRostered(chat) && this.summaryOf(chat)?.role;
      return isMember && !this.groups.isRequest(chat);
    });
    const opened = this.scopeOf(this.chat);
    const isLinked = isPair(this.chat) || isRostered(this.chat);
    const screen = opened && isLinked ? [opened] : [];
    const focus = JSON.stringify([recent, groups, screen]);
    if (focus === this.meshFocus) return;
    this.meshFocus = focus;
    this.mesh.acceptScopes('group', groups);
    this.mesh.focus({ screen, recent });
  }

  updateTitle() {
    let total = 0;
    for (const count of this.unread.values()) total += count;
    const title =
      total > 0 ? t('shell.title.unread', { count: total }) : t(TITLE);
    this.refreshDashboard();
    if (title === document.title) return;
    document.title = title;
    if (!navigator.setAppBadge) return;
    if (total > 0) navigator.setAppBadge(total).catch(() => {});
    else navigator.clearAppBadge().catch(() => {});
  }

  get contactBook() {
    return this.book;
  }

  set contactBook(book) {
    this.book = book;
    this.forgetPeople();
  }

  forgetPeople() {
    this.people = null;
    this.scheduleRender();
  }

  peopleOf() {
    if (this.people) return this.people;
    const given = this.givenNames();
    const contacts = this.collectContacts(given);
    const isReachable = ({ status }) =>
      status !== 'offline' && status !== 'unknown';
    this.people = {
      contacts,
      reachable: contacts.filter(isReachable).length,
      nicks: this.collectNicks(),
      given,
      trusted: this.trustedPeople(given),
      book: NO_NAMES,
    };
    this.people.book = this.bookOf(this.people.trusted);
    return this.people;
  }

  givenNames() {
    const given = new Map();
    if (!this.canUsePersonal()) return given;
    for (const { key, name } of this.personal.read('contacts')) {
      if (isStrongId(key)) given.set(key, name ?? '');
    }
    return given;
  }

  trustedPeople(given) {
    const trusted = new Set(given.keys()).add(this.userId);
    for (const item of this.directList.values()) {
      if (item.state === 'open') trusted.add(item.peer);
    }
    return trusted;
  }

  bookOf(people) {
    const book = new Map();
    for (const id of people) addName(book, this.nameOf(id), id);
    return book;
  }

  nameOf(userId, nick = '') {
    if (userId === this.userId) return this.username || nick || t('chat.you');
    const { given, nicks } = this.peopleOf();
    return given.get(userId) || nicks.get(userId) || nick || shortId(userId);
  }

  membersOf(chat) {
    const { view } = this;
    if (!view || chat !== this.chat) return NO_NAMES;
    if (view.members) return view.members;
    const members = new Map();
    for (const { author, nick } of view.items) {
      if (author) addName(members, this.nameOf(author, nick), author);
    }
    view.members = members;
    return members;
  }

  shownName(userId, nick = '', chat = this.chat) {
    const name = this.nameOf(userId, nick);
    const { trusted, book } = this.peopleOf();
    const books = [book, this.membersOf(chat)];
    return markedName(userId, name, trusted, books);
  }

  authorOf(record) {
    return this.shownName(record.author, record.nick);
  }

  listContacts() {
    return this.peopleOf().contacts;
  }

  nickMap() {
    return this.peopleOf().nicks;
  }

  collectContacts(given) {
    const contacts = new Map();
    const contactOf = (peer) => {
      const contact = contacts.get(peer) ?? createContact(peer);
      contacts.set(peer, contact);
      return contact;
    };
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
    for (const item of this.directList.values()) {
      if (!OPEN.includes(item.state) || !isStrongId(item.peer)) continue;
      const contact = contactOf(item.peer);
      const last = this.lastTime(item.conversation);
      if (last > 0) contact.time = last;
    }
    for (const link of this.mesh.links.values()) {
      const user = this.userOfDevice(link.remote);
      if (link.connected && user !== '') contactOf(user).status = 'linked';
    }
    for (const [userId, name] of given) {
      const isKnown = contacts.has(userId);
      const contact = contactOf(userId);
      if (name) contact.nick = name;
      if (!isKnown) contact.imported = true;
    }
    contacts.delete(this.userId);
    for (const contact of contacts.values()) {
      if (!contact.nick) contact.nick = shortId(contact.peer);
    }
    return Array.from(contacts.values()).toSorted(byStatus);
  }

  userOfDevice(device) {
    const principal = this.mesh.links.get(device)?.principal;
    return principal?.kind === 'full' ? principal.userId : '';
  }

  collectNicks() {
    const nicks = new Map();
    for (const entry of this.mesh.peers.values()) {
      if (isStrongId(entry.userId)) nicks.set(entry.userId, entry.nick);
    }
    nicks.set(this.userId, t('chat.you'));
    return nicks;
  }

  renderContacts() {
    const { contacts, reachable } = this.peopleOf();
    this.profileRow.countPeers(reachable);
    const shown = contacts.filter(({ peer }) => {
      const entry = this.directList.get(pairOf(this.userId, peer));
      return this.hidden.showsContact(peer, entry);
    });
    const faces = new Map();
    const rows = shown.map((contact) => {
      const { peer } = contact;
      const scope = listScope(pairOf(this.userId, peer));
      const face = this.ownProfile.face(peer, scope);
      faces.set(peer, face.checksum);
      return this.contactRow({ ...contact, avatar: face.url });
    });
    this.sidebar.paintContacts(rows);
    const visible = this.sidebar.querySelectorAll('.contact-item[data-peer]');
    for (const row of visible) {
      const checksum = faces.get(row.dataset.peer) ?? '';
      if (checksum) row.dataset.photoChecksum = checksum;
      else delete row.dataset.photoChecksum;
    }
    return contacts;
  }

  navRow(chat, id, kind, name, time) {
    const call = kind === 'feed' ? null : this.liveCalls.inChat(chat);
    return {
      chat,
      id,
      kind,
      name,
      time,
      active: chat === this.chat,
      pinned: this.isSidebarPinned(keyOf({ kind, id })),
      unread: this.unreadOf(chat),
      mentions: this.mentionsCount(chat),
      replies: this.repliesCount(chat),
      call: call?.count ?? null,
    };
  }

  contactRow(contact) {
    const { peer, nick, status, avatar } = contact;
    const pair = pairOf(this.userId, peer);
    const state = this.contactState(pair);
    const time =
      state === 'incoming' ? t('shell.contact.request') : dayOf(contact.time);
    const row = this.navRow(pair, peer, 'contact', nick, time);
    const statusLabel = contact.imported
      ? t('shell.contact.unverified')
      : t(STATES[status]);
    return { ...row, status, avatar, statusLabel };
  }

  lastTime(chat) {
    return timeOfItem(this.summaryOf(chat)?.last);
  }

  isSidebarPinned(key) {
    if (!this.canUsePersonal()) return false;
    return this.personal.read('sidebar-pins').some((pin) => pin.key === key);
  }

  renderChannels() {
    const { feed, chat, group } = this.groups.rows();
    this.sidebar.paintChannels({ feed, chat });
    this.sidebar.paintGroups(group);
  }

  followState() {
    const { chat } = this;
    const isOpen = isListed(chat) && !isRostered(chat);
    if (!isOpen || this.groups.roleOf(chat)) return null;
    return this.groups.isFollowing(chat);
  }

  toggleFollow() {
    const { chat } = this;
    if (this.followState() === null) return;
    if (this.groups.isFollowing(chat)) this.groups.unfollow(chat);
    else this.groups.follow(chat, this.chatName(chat));
  }

  personName(userId) {
    if (userId === this.userId) return t('chat.you');
    return userName(this.shownName(userId));
  }

  currentView() {
    const { chat } = this;
    const opened = this.windowOf(chat);
    const comments = opened ? this.articleWindow() : null;
    const found = this.isSearching() ? this.room.found?.window : null;
    const replica = found ?? (comments ? joined(opened, comments) : opened);
    const isClosedOff = this.contactState(chat) || this.groups.isRequest(chat);
    if (!replica || isClosedOff) {
      return {
        replica,
        window: opened,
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
    const keep = (record) => this.canRestore(record);
    const threads = threadsOf(replica, chat, keep);
    const votes = votesOf(replica, chat, this.userId);
    const view = { replica, window: opened, attachments, reactions };
    return { ...view, votes, nicks, ...threads };
  }

  canRestore(record) {
    const isMine = record.deletedBy === this.userId;
    if (!isDeleted(record) || !isMine || record.unreadable) return false;
    if (this.directList.get(record.chat)?.foreign) return false;
    const isQueued = QUEUED.includes(record.markStatus);
    return isQueued || record.due === 0 || record.due > Date.now();
  }

  isAtBottom() {
    const box = this.chatMessages;
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
    return distance < BOTTOM_PX;
  }

  statusOf(message) {
    const label = deliveryOf(message, this.transfers.sending(message.id));
    const isOwnDirect = isPair(this.chat) && this.isOwn(message.author);
    if (message.kind || !isOwnDirect || !message.seq) return label;
    const peer = this.summaryOf(this.chat)?.peer ?? 0;
    if (message.seq > peer) return label || t('chat.delivery.sent');
    return message.code === 'chat/copy'
      ? t('chat.delivery.readCopyFailed')
      : t('chat.delivery.read');
  }

  deliveryDetails(message) {
    const isSending = this.transfers.sending(message.id) !== null;
    return {
      delivery: this.statusOf(message),
      restorable: this.canRestore(message),
      cancellable: message.status === 'pending' && isSending,
    };
  }

  paintSending(progress) {
    this.transfers.sent(progress);
    const message = this.windowHolding(progress.opId)?.get(progress.opId);
    if (!message) return;
    const details = this.deliveryDetails(message);
    this.messageList.paintSending(message, details);
  }

  async restoreTransfers() {
    const state = await this.api.protectedfiles?.state?.();
    if (!state) return;
    this.transfers.restore(state);
    this.scheduleRender();
  }

  detailsOf(message, view) {
    const { id, replyTo, quote: fragment } = message;
    const { article } = this.room;
    const isArticle = id === article;
    const threadRoot = threadRootOf(view, id, article);
    const hasCounter = threadRoot === id || (isPost(message) && !isArticle);
    const replyCount = hasCounter ? this.replyCount(view, message) : 0;
    const nameOf = (record) => this.authorOf(record);
    const missing = isPair(message.chat) && !view.records.has(replyTo);
    const quote =
      replyTo && (fragment || missing)
        ? quoteOf(replyTo, view, nameOf, fragment)
        : null;
    const isGone = isDeleted(message);
    const attached = view.attachments.get(id) ?? [];
    const files = isGone ? [] : attached;
    const byReaction = isGone ? null : view.reactions.get(id);
    const reactions = this.summarize(byReaction, view.nicks);
    const votes = isGone ? null : view.votes.get(id);
    const isContinued = false;
    const isThreadContinued = false;
    return {
      ...this.deliveryDetails(message),
      deletion: isGone ? this.deletionOf(message) : '',
      deletable: this.canDelete(message),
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

  deletionOf({ author, deletedBy = '' }) {
    if (!deletedBy || deletedBy === author) return '';
    const isOpen = isListed(this.chat) && !isRostered(this.chat);
    if (isOpen) return t('chat.timeline.deletedBy.moderator');
    if (deletedBy === this.userId) return t('chat.timeline.deletedBy.you');
    return t('chat.timeline.deletedBy', { name: this.personName(deletedBy) });
  }

  askComments(opened) {
    if (!opened || !this.isFeedChat()) return;
    const chats = [];
    for (const post of opened.keys('post')) {
      const scope = commentsOf(this.chat, post);
      if (this.summaries.has(scope) || this.commentAsks.has(scope)) continue;
      this.commentAsks.add(scope);
      chats.push(scope);
    }
    for (const part of chunksOf(chats, SUMMARY_PAGE)) {
      this.api.chat
        .summary({ chats: part })
        .then(({ items }) => this.noteSummaries(items, false))
        .catch((error) => this.report(error));
    }
  }

  replyCount(view, message) {
    const isCard = isPost(message) && message.id !== this.room.article;
    if (!isCard) return threadSize(view.replies, message.id);
    const scope = commentsOf(this.chat, message.id);
    return this.summaries.get(scope)?.head.shown ?? 0;
  }

  shownOf(view) {
    const root = view.records.get(this.room.article);
    if (!root || view.replica === this.room.found?.window) return view.items;
    return [root].concat(threadOf(view.replies, root.id));
  }

  renderMessages(isAtBottom = this.isAtBottom()) {
    const box = this.chatMessages;
    const previousEnd = box.scrollHeight - box.clientHeight;
    const view = this.currentView();
    this.askComments(view.window);
    view.shown = this.shownOf(view);
    this.view = view;
    const visible = view.shown;
    const active = document.activeElement;
    const focused = isItem(active) ? active.dataset.id : '';
    const voteFocus = this.messageList.voteFocus(active);
    const editorFocused = this.messageList.editorFocused;
    const cache = new Map();
    const localOf = (id) => this.localOf(id);
    const links = linksOf(view.items, this.localRecordings, localOf);
    const parts = [];
    let nodes = null;
    let previous = null;
    let previousRoot = '';
    let day = '';
    let isMarked = false;
    let wasEarly = false;
    const nameOf = (userId) => this.personName(userId);
    const reader = { me: this.userId, nameOf };
    for (let i = 0; i < visible.length; i++) {
      const message = visible[i];
      const early = isEarly(message);
      if (early && wasEarly) continue;
      wasEarly = early;
      const key = dayKey(message.timestamp);
      if (key !== day) {
        day = key;
        const section = this.messageList.day(key, message.timestamp, parts);
        nodes = [section.firstChild];
        parts.push({ key, section, nodes });
        previous = null;
      }
      const note = timelineNote(message, reader);
      if (note) {
        const view = { label: note };
        const create = () => this.messageList.label('member-note', note);
        nodes.push(this.placeCard(message.id, view, cache, create));
        previous = null;
        continue;
      }
      if (!isMarked && this.isNew(message)) {
        nodes.push(
          this.messageList.label('new-divider', t('chat.timeline.new')),
        );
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
      const count = t('chat.replies', { count: visible.length - 1 });
      nodes.push(this.messageList.label('replies-divider', count));
      previous = null;
    }
    this.forget(cache);
    this.cache = cache;
    const notice = this.timelineNotice(view.window);
    if (notice && parts.length > 0) {
      const label = this.messageList.label('timeline-notice', notice);
      parts.at(-1).nodes.push(label);
    }
    const empty = parts.length === 0 ? notice || this.emptyTimelineText() : '';
    this.messageList.reconcile(parts, empty);
    if (this.room.editing) this.placeEditor();
    if (editorFocused && this.room.editing) this.messageList.focusEditor();
    this.paintPaging(view.window);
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
    const isTimeline = !this.room.article && !this.isSearching();
    const isOthers = !this.isOwn(message.author);
    return isTimeline && isOthers && message.seq > this.room.divider;
  }

  authorFace(author, id) {
    const scope = this.windowHolding(id)?.scope ?? this.scopeOf(this.chat);
    return this.ownProfile.face(author, scope);
  }

  messageElement(message, details, cache) {
    const { url } = this.authorFace(message.author, message.id);
    const key = JSON.stringify([message, details, url]);
    const cached = this.cache.get(message.id);
    const element =
      cached?.key === key
        ? cached.element
        : this.messageList.createRecord(message, details, this.userId);
    if (cached && cached.element !== element) {
      retainTranscripts(cached.element, element);
    }
    cache.set(message.id, { key, element });
    return element;
  }

  forget(cache) {
    for (const [id, { element }] of this.cache) {
      if (cache.get(id)?.element === element) continue;
      this.media.forget(element);
      stopTranscription(element);
    }
  }

  emptyTimelineText() {
    if (this.isSearching() && this.room.found) {
      return t('chat.empty.search');
    }
    if (this.chat === '') return t('chat.empty.none');
    const opened = this.loadedWindow(this.chat);
    if (opened && !opened.loaded) return t('chat.empty.loading');
    const isFeedOpen = this.isFeedChat();
    return isFeedOpen ? t('chat.empty.posts') : t('chat.empty.messages');
  }

  timelineNotice(opened) {
    const summary = opened ? this.summaries.get(opened.scope) : null;
    const isRewritten =
      opened?.problem === 'rewritten' || summary?.problem === 'rewritten';
    if (isRewritten) return t('chat.timeline.rewritten');
    if (opened?.missing.length > 0 && !this.isSearching()) {
      return t('chat.timeline.missing');
    }
    return '';
  }

  paintPaging(opened) {
    const found = this.isSearching() ? this.room.found : null;
    const isArticle = Boolean(this.room.article);
    const before = opened?.more.before === true && !isArticle;
    const after = opened?.more.after === true && !isArticle && !found;
    const label = found?.cursor
      ? t('chat.paging.more')
      : t('chat.paging.local');
    this.chatScroll.paintPaging({
      older: found
        ? Boolean(found.cursor) || (before && !isPair(this.chat))
        : before,
      newer: after,
      label: found ? label : t('chat.paging.older'),
    });
  }

  isFeedChat(chat = this.chat) {
    return this.groups.shownOf(chat) === 'feed';
  }

  chatName(chat = this.chat) {
    if (isListed(chat)) {
      const name = this.groups.nameOf(chat);
      const entity = this.groups.shownOf(chat);
      return entity === 'group' ? name : labelOf({ entity, name });
    }
    if (!isPair(chat)) return '';
    const peer = this.peerOf(chat);
    const nick = peer === this.userId ? '' : this.nickMap().get(peer);
    return userName(nick || shortId(peer));
  }

  chatDescription() {
    if (this.chat === '') return '';
    if (!isPair(this.chat)) {
      const description = this.groups.descriptionOf(this.chat);
      if (description) return description;
      const key = this.isFeedChat()
        ? 'chat.header.posts'
        : 'chat.header.messages';
      const shown = this.summaryOf(this.chat)?.head.shown ?? 0;
      return t(key, { count: shown });
    }
    const peer = this.peerOf(this.chat);
    const linked = this.mesh.reachable().some(({ userId }) => userId === peer);
    return linked ? t('chat.header.direct') : DIRECT_ENCRYPTION.label;
  }

  renderHeader(view) {
    const root = view.records.get(this.room.article);
    const isFeed = this.isFeedChat();
    const live = isFeed ? null : this.liveCalls.inChat(this.chat);
    const isRequested = Boolean(this.contactState(this.chat));
    const canCall = this.mayCall(this.chat, Boolean(live));
    this.header.paint({
      chat: this.chat,
      title: this.chatName(),
      info: root ? articleInfo(view) : this.chatDescription(),
      article: Boolean(root),
      editable: !root && this.canDescribe(),
      pinned: this.isSidebarPinned(keyOf(this.openTarget())),
      follow: this.followState(),
      replies: this.repliesCount(this.chat),
      call: {
        count: live?.count ?? null,
        hidden: isFeed || isRequested || !canCall,
      },
    });
  }

  placeCard(id, view, cache, create) {
    const key = cardKey(view);
    const saved = this.cache.get(id);
    const element = saved?.key === key ? saved.element : create();
    cache.set(id, { key, element });
    return element;
  }

  callCardView(record, recorded = []) {
    const live = this.liveCalls.get(record.call);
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

  localOf(card) {
    return this.recordingCardsOf()[card] ?? '';
  }

  recordingCardsOf() {
    if (this.cardOwner !== this.userId) {
      const storage = preferencesFor(this.userId);
      this.cardLocals = readJson(storage, RECORDING_CARDS_KEY) ?? {};
      this.cardOwner = this.userId;
    }
    return this.cardLocals;
  }

  recordingCardView(record) {
    const local = this.localOf(record.id);
    const watch = this.localRecordings.has(local)
      ? { label: t('call.card.watch'), ids: local }
      : null;
    return {
      id: record.id,
      label: recordingLabel(record, this.liveCalls.has(record.call)),
      watch,
    };
  }

  renderComposer() {
    this.paintContactRequest();
    const isPostMode = this.isPostMode();
    const quote = this.currentQuote();
    const root = this.view?.records.get(this.room.article);
    const recipient = this.view?.records.get(this.targetId());
    const to = recipient?.nick || root?.nick;
    const chat = this.chatName();
    const target = to
      ? t('chat.composer.replyNamed', { name: userName(to) })
      : t(isPostMode ? 'chat.composer.newPost' : 'chat.composer.newMessage', {
          chat,
        });
    const named = Boolean(userName(this.username));
    const nick = userName(this.username);
    const inCall = Boolean(this.callStage?.inCall);
    const stem = named ? 'chat.composer.nick' : 'chat.composer.nickFirst';
    let infoKey = stem;
    if (isPostMode && inCall) infoKey = `${stem}.postCall`;
    else if (isPostMode) infoKey = `${stem}.post`;
    else if (inCall) infoKey = `${stem}.call`;
    const inThread = quote && this.threads.items(this.view).includes(quote.id);
    this.composerView.paint({
      placeholder: target,
      maxLength: isPostMode ? TEXT_LENGTH : MAX_LENGTH,
      info: named ? t(infoKey, { nick }) : t(infoKey),
      reply: quote && {
        prefix: inThread
          ? t('chat.composer.thread')
          : t('chat.composer.replyTo'),
        author: userName(quote.nick),
        text: quote.text,
        hasQuote: this.draft.fragment !== '',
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
    if (this.contactState(chat)) return;
    const holder = this.windowHolding(message);
    const record = holder?.get(message);
    if (!record || isDeleted(record) || containerOf(record) !== chat) return;
    const choices = choicesOf(parseMarkdown(record.content));
    if (![...choices.values()].some(({ key }) => key === choice.key)) return;
    const mine = this.ownChoices(holder, message);
    if (mine.has(choice.key) === active) return;
    if (active) mine.set(choice.key, choice);
    else mine.delete(choice.key);
    const set = Array.from(mine.values(), ({ label, occurrence }) => ({
      label,
      occurrence,
    }));
    const keyOfChoice = ({ label, occurrence }) => `${occurrence}:${label}`;
    set.sort((a, b) => (keyOfChoice(a) < keyOfChoice(b) ? -1 : 1));
    const failure = t('error.chat.vote');
    const body = { choices: set };
    const sent = { opId: '', mine };
    this.votesSent.set(message, sent);
    const scope = holder.scope;
    sent.opId = await this.sendChange(scope, 'vote', message, body, failure);
    if (!sent.opId && this.votesSent.get(message) === sent) {
      this.votesSent.delete(message);
    }
  }

  ownChoices(holder, message) {
    const sent = this.votesSent.get(message);
    if (sent && !holder.itemOf(sent.opId)) return new Map(sent.mine);
    this.votesSent.delete(message);
    const mine = new Map();
    for (const tally of this.view?.votes.get(message) ?? []) {
      if (tally.checked) mine.set(tally.key, tally);
    }
    return mine;
  }

  async sendChange(scope, type, target, body, failure, delay = 0) {
    if (!scope) return '';
    const args = { chat: scope, type, target, body };
    if (delay > 0) args.delay = delay;
    try {
      const { opId } = await this.api.chat.send(args);
      return opId;
    } catch (error) {
      this.report(error);
      this.showNotification(failure, 'error');
      return '';
    }
  }

  summarize(byReaction, nicks) {
    if (!byReaction) return [];
    const summary = [];
    for (const reaction of Object.keys(REACTIONS)) {
      const authors = byReaction.get(reaction);
      if (!authors?.size) continue;
      const mine = authors.has(this.userId);
      const others = Array.from(authors).filter((id) => id !== this.userId);
      const names = others.map((id) => userName(nicks.get(id) ?? shortId(id)));
      const count = authors.size;
      summary.push({ reaction, count, mine, names: names.toSorted() });
    }
    return summary;
  }

  dropPreviews() {
    this.ownProfile.previews.drop();
  }

  fileStored({ blob } = {}) {
    if (!blob) return;
    this.media.fileStored(blob);
    this.messageList.reloadImages(blob);
    const open = this.lightbox?.isOpen ? this.lightbox.file : null;
    if (open?.blob === blob) this.lightbox.present(urlOfFile(open));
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
    if (this.room.picked) {
      if (kind === 'message') this.togglePick(id, event.shiftKey);
      return;
    }
    if (kind === 'post') return void this.openArticle(id);
    const isMessage = kind === 'message';
    if (isMessage && event.detail > 1) return;
    if (isMessage && this.isSearching()) {
      return void this.openFound(id).catch((error) => this.report(error));
    }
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
    if (isVideoFile(file)) {
      entries.push(['save-video', t('chat.menu.save'), 'bookmark']);
    }
    entries.push(['download', t('chat.menu.download'), 'download']);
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
      label: t('chat.menu.attachment'),
      select: (entry, button) => this.chooseMenuItem(button, id, false),
      close: (reason) => this.menuDismissed(reason),
    });
    this.updateBackdrop();
  }

  openMenu(item, place, isLifted, fragment = fragmentOf(item.dataset.id)) {
    const { id } = item.dataset;
    const { chat } = this;
    const root = this.collections.threadRoot(chat, id);
    const marks = [
      this.markOf(SAVED, `${chat}/${id}`, saved),
      this.markOf(FOLLOWED, `${chat}/${root}`, followed),
    ];
    const ask = {};
    this.menuAsk = ask;
    const shown = marks.map((mark) => mark === true);
    this.showMenu(item, place, isLifted, fragment, shown);
    if (!marks.some((mark) => mark instanceof Promise)) return;
    Promise.all(marks)
      .then((found) => {
        const isOpen = this.menuAsk === ask && this.menu.isOpen;
        const isSame = found.every((mark, i) => mark === shown[i]);
        if (isOpen && !isSame) {
          this.showMenu(item, place, isLifted, fragment, found);
        }
      })
      .catch((error) => this.report(error));
  }

  markOf(list, key, paged) {
    const known = this.canUsePersonal()
      ? this.personal.lookup(list, key)
      : null;
    return known === undefined ? paged.find(key) : known?.on === true;
  }

  showMenu(item, place, isLifted, fragment, marks) {
    const { id } = item.dataset;
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    this.menuFragment = fragment;
    const items = this.menuItems(item, marks);
    const mine = this.mineOf(id);
    this.messageList.aim(item);
    const anchor = place.anchor ?? null;
    const point = anchor ? null : place;
    const reactions = createReactionButtons;
    const select = (entry, button) => this.chooseMenuItem(button, id, isLifted);
    const close = (reason) => this.menuDismissed(reason);
    const lifted = isLifted ? item : null;
    const label = t('chat.menu.message');
    const options = { id, mine, items, anchor, point, item: lifted, label };
    this.menu.open({ ...options, reactions, select, close });
    this.updateBackdrop();
  }

  menuItems(item, [isSaved, isFollowed]) {
    const { id } = item.dataset;
    const record = this.recordOf(id);
    const kind = this.messageList.kind(item);
    const items = [];
    if (kind === 'post') {
      items.push({ action: 'article', label: t('chat.menu.openPost') });
    } else {
      items.push({ action: 'reply', label: t('chat.menu.reply') });
      items.push({ action: 'reply-quote', label: t('chat.menu.quote') });
    }
    if (kind === 'message') {
      items.push({ action: 'selection', label: t('chat.menu.thread') });
      items.push({ action: 'share', label: t('chat.menu.share') });
      items.push({ action: 'forward', label: t('chat.menu.forward') });
    }
    if (this.isOwn(record?.author)) {
      items.push({ action: 'edit', label: t('chat.menu.edit') });
    }
    if (this.canDelete(record)) {
      items.push({ action: 'delete', label: t('chat.menu.delete') });
    }
    if (kind === 'message') {
      items.push({ action: 'pick', label: t('chat.menu.select') });
    }
    const studio = kind === 'message' && this.commentStudio(record);
    if (studio) {
      const label = studio.isCommentShown(id)
        ? t('chat.menu.hideScreen')
        : t('chat.menu.showScreen');
      items.push({ action: 'screen-comment', label });
    }
    const pinLabel = record?.pinned ? t('chat.menu.unpin') : t('chat.menu.pin');
    items.push({ action: 'pin', label: pinLabel });
    items.push({
      action: 'bookmark',
      label: isSaved ? t('chat.menu.unbookmark') : t('chat.menu.bookmark'),
    });
    items.push({
      action: 'follow',
      label: isFollowed ? t('chat.menu.unfollow') : t('chat.menu.follow'),
    });
    const hasText = Boolean(record?.content || record?.title);
    if (hasText) items.push({ action: 'copy', label: t('chat.menu.copy') });
    if (record?.seq > 0) {
      items.push({ action: 'check-history', label: t('chat.menu.check') });
    }
    const spoken = record && (record.title || record.content?.trim());
    if (canSpeak() && spoken) {
      const label = this.speech.isReading(id)
        ? t('chat.menu.stopReading')
        : t('chat.menu.readAloud');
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
    const actions = this.deviceActions;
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
      copy: (text, notice = t('app.copy.copied')) =>
        this.writeClipboard(text, notice),
      library: () => this.openLibrary(),
      about: () => this.aboutState(),
      versionAction: () => actions.versionClick(),
      install: () => this.install(),
      delete: () => actions.deleteRecordings(),
      reset: () => actions.resetSettings(),
      wipe: () => actions.clearDevice(),
      session: () => this.session,
      notify: (text) => this.showNotification(text),
      personal: this.personal,
      measureRecordings,
      history: (retry) => this.readHistory(retry),
      storageDetails: (signal) => this.measureStorage(signal),
      isRecording: () => this.isRecording(),
      holdsLanguage: () => this.holdsLanguage(),
      report: (error) => this.report(error),
      isOffline: () => !navigator.onLine || !this.connected,
      periods: (isShown) => this.nodeHistory.toggle(isShown),
    };
    const identity = () => actions.resetIdentity();
    const synced = () => actions.resetSettings('all');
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
      resetIdentity: () => this.deviceActions.resetIdentity(),
      changed: () => this.paintRecovery(),
    });
    return this.devicesController;
  }

  reminder() {
    if (!this.userId) return reminderOf(null);
    return reminderOf(readJson(preferencesFor(this.userId), REMINDER_KEY));
  }

  saveReminder(change) {
    if (!this.userId) return;
    const reminder = { ...this.reminder(), ...change };
    writeJson(preferencesFor(this.userId), REMINDER_KEY, reminder);
    this.paintRecovery();
  }

  paintRecovery() {
    const reminder = this.reminder();
    const isOpen = (item) => item.state === 'open';
    const hasContact = [...this.directList.values()].some(isOpen);
    const started = { ...reminder, started: reminder.started || hasContact };
    if (started.started !== reminder.started && this.userId) {
      writeJson(preferencesFor(this.userId), REMINDER_KEY, started);
    }
    const model = this.devicesController?.model() ?? null;
    const isNeeded = needsRecovery(model, started, Date.now());
    const state = isNeeded ? 'recovery' : '';
    this.app.recovery.paint(model?.status === 'revoked' ? 'removed' : state);
  }

  openRecovery() {
    this.openSettings('profile');
    this.afterPop(() => {
      const devices = this.settingsScreen.pages.profile;
      const start = devices.querySelector('[data-act="recovery-start"]');
      start?.scrollIntoView({ block: 'center' });
      start?.focus();
    });
  }

  openPairing(mode = 'link', text = '') {
    return this.startPairing().open(mode, text);
  }

  presentPair(fragment) {
    if (this.link) return void this.openPairing('join', fragment);
    this.showNotification(t('account.linked.unavailable'), 'warning');
  }

  async identityChanged(reason) {
    if (this.collectionsView.querySelector('[data-catalogue]')) {
      this.closeCollections();
    }
    this.access.reset();
    await this.refreshIdentity();
    if (reason === 'enroll' || reason === 'recover') {
      this.showNotification(t('account.linked.enrolled'));
    }
    await this.identity.sync();
  }

  async refreshIdentity() {
    this.mesh.stop();
    this.closeCall().catch((error) => this.report(error));
    this.ring.stop(this.ring.call);
    this.liveCalls.clear();
    this.callBook = null;
    this.callToken = '';
    this.media.close();
    this.speech.close();
    for (const draft of this.drafts.values()) {
      for (const file of draft.files) this.speech.stopNote(file);
    }
    this.drafts = new Map();
    this.dropEdit();
    this.settings.appearance.resetIdentity();
    this.preferences.resetIdentity();
    this.userId = '';
    this.deviceId = '';
    this.identityReady = null;
    this.keepWindows([]);
    this.summaries.clear();
    this.unread.clear();
    this.people = null;
    this.marking.clear();
    this.commentAsks.clear();
    this.directList.clear();
    this.directUser = '';
    this.username = '';
    this.settingsScreen.pages.profile.nick = '';
    this.ownProfile.reset();
    this.updateInterface();
    this.restoreDraft();
    this.openRoom(isRostered(this.chat) || isPair(this.chat) ? '' : this.chat);
    try {
      await this.ensureIdentity();
      this.directState(await this.api.direct.state());
      if (this.chatsBound) {
        const { items } = await this.api.chat.summary({});
        this.noteSummaries(items, false);
      }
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

  enterScreen(name) {
    this.closeMenu();
    this.speech.close();
    this.viewScroll = this.chatMessages.scrollTop;
    this.app.setView(name);
    this.pushLayer(name);
  }

  returnToChat() {
    this.chatMessages.scrollTop = this.viewScroll;
    this.scheduleRender();
    if (!matchMedia(COARSE).matches) this.composerView.input.focus();
  }

  openSettings(section = '') {
    this.enterView('settings');
    this.afterPop(() => this.showSettings(section));
  }

  showSettings(section) {
    if (!this.settings.isOpen) this.enterScreen('settings');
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
    const context =
      this.app.viewName === 'dashboard' ? t('shell.dashboard') : '';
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
      this.enterScreen('recordings');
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
    const label = t(COMMANDS[id].label);
    const details = (page) => this.api.protectedfiles.details(page);
    this.openCollectionView(id, label, (body) =>
      renderWatchLibrary(this.personal, body, id, { details }),
    );
  }

  openCatalogue() {
    const { groups } = this;
    this.openCollectionView('catalogue', t('shell.catalogue'), (body) =>
      renderCatalogue(body, {
        load: (args) => this.api.chat.catalogue(args),
        open: (chat) => {
          this.closeCollections();
          this.selectChat(chat);
        },
        isFollowing: (chat) => groups.isFollowing(chat),
        follow: ({ chat, about }, on) => {
          if (on) groups.follow(chat, about?.name ?? '');
          else groups.unfollow(chat);
        },
        isAdmin: () => this.access.isAdministrator,
        hide: (chat) => this.api.chat.list({ chat, shown: false }),
        found: () => this.foundFirst(),
      }),
    );
  }

  async foundFirst() {
    const chat = await this.groups.create('chat');
    if (!isListed(chat) || isRostered(chat)) return;
    await this.listInCatalogue(chat);
  }

  async listInCatalogue(chat) {
    try {
      await this.api.chat.list({ chat, shown: true });
      this.showNotification(t('shell.catalogue.shown'));
    } catch (error) {
      this.report(error);
    }
  }

  openCollectionView(id, title, build) {
    this.enterView('collections');
    this.afterPop(() => {
      if (this.settings.isOpen || this.recordingsView.isOpen) return;
      this.closeMenu();
      if (this.app.viewName !== 'collections') {
        this.media.close();
        this.speech.stop();
        this.enterScreen('collections');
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
      this.media.close();
      this.speech.stop();
      this.enterScreen('dashboard');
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
    return {
      status: statusWord({ link: linkOf(info), isLeader: info.leader }),
      peers: this.peopleOf().reachable,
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

  get isCalling() {
    return Boolean(this.callOpening || this.callSession);
  }

  holdsLanguage() {
    const isBusy = this.isCalling;
    return isBusy || this.isRecording() || this.languageHolds.size > 0;
  }

  holdLanguage(pending) {
    if (!pending) return;
    const release = () => {
      this.languageHolds.delete(pending);
      this.settings?.releaseLanguage();
    };
    this.languageHolds.add(pending);
    pending.finally(release);
  }

  renderRecordingsState() {
    const isOpen = this.recordingsView.isOpen;
    const isBusy = this.isCalling;
    const isRecording = this.isRecording();
    this.recordingsView.captureBusy = isBusy;
    this.sidebar.paintRecordings(isOpen, isRecording);
    this.settings?.refresh();
    this.settings?.releaseLanguage();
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
    const entries = [];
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
    return entries.concat(this.groups.entries());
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
    if (isUnpin) {
      const scope = this.room.pins?.scope ?? '';
      const failure = t('error.chat.pin');
      const body = { at: Date.now() };
      return void this.sendChange(scope, 'unpin', id, body, failure);
    }
    if (isNarrow()) this.closePanel();
    this.revealMessage(id);
  }

  renderPanel(contacts) {
    this.app.setPanel(this.panel);
    this.header.panel = this.panel;
    this.renderCaptureButtons();
    if (!this.panel) return;
    this.panelView.heading = t(PANELS[this.panel]);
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
    const scope = this.scopeOf(this.chat);
    if (this.room.pins?.scope !== scope) this.loadPins(0);
    const { messages, next } = this.room.pins;
    this.panelView.paintPins(messages, next > 0);
  }

  loadPins(after) {
    const { room } = this;
    const scope = this.scopeOf(room.chat);
    const kept = after > 0 ? room.pins.messages : [];
    const pins = { scope, messages: kept, next: 0 };
    room.pins = pins;
    if (!scope) return;
    this.api.chat
      .pins({ chat: scope, after })
      .then(({ items, next }) => {
        if (room.pins !== pins) return;
        const found = ChatWindow.of(scope, items);
        const ids = items.map(({ opId }) => opId).filter((id) => found.has(id));
        const page = ids.map((id) => ({ id, ...found.get(id) }));
        room.pins = { scope, messages: kept.concat(page), next };
        if (room === this.room && this.panel === 'pins') this.renderPins();
      })
      .catch((error) => this.report(error));
  }

  renderMembers(contacts = this.listContacts()) {
    const { chat } = this;
    const writers = this.groups.writersOf(chat);
    this.panelView.mode = modeText(listScope(chat), writers);
    this.panelView.group = isListed(chat);
    if (isListed(chat)) {
      return void this.groups.paint(this.panelView.groupView, chat, contacts);
    }
    const self = createContact('');
    self.nick = this.username;
    self.avatar = this.ownProfile.photo;
    self.status = this.connected || this.mesh.linked > 0 ? 'online' : 'offline';
    const role = this.mesh.isLeader
      ? t('shell.member.mesh')
      : t('shell.member.follower');
    const members = [{ ...self, state: t('shell.member.you', { role }) }];
    for (const contact of contacts) {
      const status = t(STATES[contact.status]);
      const state = contact.time
        ? t('shell.member.seen', { status, day: dayOf(contact.time) })
        : status;
      members.push({ ...contact, state });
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
    if (name === 'members') this.groups.reset();
    this.closeSearch();
    const isOpen = this.panel !== '';
    this.panel = name;
    this.renderPanel();
    if (!isOpen && isNarrow()) this.pushLayer('panel');
  }

  hidePanel(confirm = true) {
    if (confirm && this.capture?.isActive) {
      this.askLeaveCapture();
      return false;
    }
    if (this.capture) this.stopCaptureNow();
    this.panel = '';
    this.renderPanel();
    return true;
  }

  renderCaptureButtons() {
    const supported = typeof MediaRecorder === 'function';
    const inCall = this.isCalling;
    const direct = isPair(this.chat);
    const title = inCall ? t('shell.capture.busy') : '';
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
    const isBusy = this.isCalling;
    const isShared = Boolean(chat && !isPair(chat));
    if (!canRecord || isBusy || isShared) return;
    if (COVERS.includes(this.app.viewName)) {
      this.closeViews('recordings');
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
      chatName: chat ? this.chatName(chat) : SOLO_NAME,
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
      this.askLeaveCapture((allowed) => {
        if (allowed) open();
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
    const ending = Promise.withResolvers();
    this.holdLanguage(ending.promise);
    this.renderRecordingsState();
    capture
      .dispose()
      .catch((error) => this.report(error))
      .finally(ending.resolve);
  }

  askLeaveCapture(next = () => {}) {
    this.askStopCapture((allowed) => {
      if (allowed) {
        this.hidePanel(false);
        this.popLayer('panel');
      }
      next(allowed);
    });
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
            title: t('shell.capture.stop'),
            lines: [t('shell.capture.recording')],
            action: t('shell.capture.stop.action'),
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

  syncedRecordings() {
    if (!this.userId || !this.personal.enabled('recordings')) return [];
    const scope = personalScope(this.userId);
    const items = [];
    for (const item of this.personal.read('recordings')) {
      if (!isFileItem(item.file)) continue;
      const { blob, name, mime, size } = item.file;
      const url = fileUrlOf(blob, name, scope, mime, size, item.operation);
      items.push({ ...item, url });
    }
    return items;
  }

  refreshRecordings() {
    const request = ++this.localRevision;
    if (this.recordingsView.isOpen) {
      return this.recordings.refresh().catch((error) => this.report(error));
    }
    return localIdsOf()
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

  openArticle(id, keepSelectionLayer = false) {
    const root = this.recordOf(id);
    if (!root || !isPost(root)) return;
    this.dropThread(keepSelectionLayer);
    if (!this.room.article) {
      const box = this.chatMessages;
      this.room.timelineOffset = box.scrollHeight - box.scrollTop;
      this.pushLayer('article');
    }
    this.room.article = id;
    this.keepWindows([this.scopeOf(this.chat), commentsOf(this.chat, id)]);
    this.closeSearch();
    this.render();
    this.chatMessages.scrollTop = 0;
    this.updateJump();
  }

  leaveArticle() {
    if (!this.room.article) return;
    this.dropThread();
    this.room.article = '';
    this.keepWindows([this.scopeOf(this.chat)]);
    this.render();
    const box = this.chatMessages;
    box.scrollTop = box.scrollHeight - this.room.timelineOffset;
    this.updateJump();
  }

  closeArticle() {
    this.closeThread();
    if (this.room.article) this.closeLayer('article');
  }

  dropArticle() {
    this.dropThread();
    if (!this.room.article) return;
    this.room.article = '';
    this.popLayer('article');
  }

  get selection() {
    return this.threads.selection;
  }

  selectThread(id, scroll = true) {
    if (this.itemOf(id)?.matches('.chosen')) return void this.closeThread();
    const message = this.view?.records.get(id);
    const isMessage = message && !isPost(message);
    const { article } = this.room;
    const root = isMessage ? threadRootOf(this.view, id, article) : '';
    if (!root) {
      return void this.showNotification(t('chat.notice.noReplies'), 'warning');
    }
    this.enterThread(root, id);
    if (scroll && this.isFar(id)) this.scrollToSelection(this.itemOf(id));
  }

  jumpToQuoted(id, from = '') {
    const { records } = this.view;
    if (!records.has(id)) {
      const retry = (found) => found && this.jumpToQuoted(id, from);
      this.reach(id).then(retry, (error) => this.report(error));
      return;
    }
    const root = rootOf(records, id);
    const record = records.get(root);
    const isCard = record && isPost(record) && this.room.article !== root;
    const top = isCard ? root : this.room.article;
    const threadRoot = threadRootOf(this.view, id, top);
    if (isCard) {
      const inArticle = this.room.article !== '';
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
    this.renderSelection();
    this.setQuote('');
    const shift = box.getBoundingClientRect().top - top;
    if (shift) {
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
    const root = id ? threadRootOf(this.view, id, this.room.article) : '';
    if (!root) return void this.closeThread();
    if (root !== this.selection?.root) return void this.enterThread(root, id);
    if (this.itemOf(id)?.matches('.chosen')) return void this.closeThread();
    this.threads.choose(id);
    this.draft.quoteTo('', '');
    this.renderSelection();
    this.renderComposer();
  }

  targetId() {
    return this.threads.replyTarget(this.draft.quote, this.view);
  }

  currentQuote() {
    const { quote, fragment } = this.draft;
    if (!quote || !this.view) return null;
    return quoteOf(
      quote,
      this.view,
      (record) => this.authorOf(record),
      fragment,
    );
  }

  setQuote(id, fragment = '') {
    this.threads.resetReply(id);
    this.draft.quoteTo(id, fragment);
    this.renderComposer();
  }

  cancelReply() {
    this.threads.cancelReply();
    this.setQuote('');
  }

  startReply(id, fragment = '') {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const isCard = isPost(record) && id !== this.room.article;
    if (isCard) return void this.openArticle(id);
    const isPlain = id === this.room.article && !this.selection && !fragment;
    this.setQuote(isPlain ? '' : id, fragment);
    this.composerView.input.focus();
  }

  startQuotedReply(id) {
    const text = plainOf(this.recordOf(id)?.content ?? '');
    const prefix = squash(text).slice(0, QUOTE_LENGTH).trim();
    this.startReply(id, this.menuFragment || prefix);
  }

  goBack() {
    const id = this.room.backTo;
    this.hideBack();
    if (!id) return;
    if (this.itemOf(id)) return void this.flash(id);
    const flash = (found) => found && this.flash(id);
    this.reach(id).then(flash, (error) => this.report(error));
  }

  async reach(id) {
    const { room } = this;
    const opened =
      this.windowHolding(id) ??
      this.articleWindow() ??
      this.windowOf(this.chat);
    if (!opened || room.reaching === id) return false;
    room.reaching = id;
    const found = await opened.around(id);
    if (room.reaching === id) room.reaching = '';
    if (room !== this.room) return false;
    if (!found) {
      if (room.linked === id) room.linked = '';
      this.showNotification(t('chat.notice.unavailable'), 'warning');
      return false;
    }
    this.renderMessages(false);
    return true;
  }

  hideBack() {
    this.room.backTo = '';
    this.chatScroll.hasBack = false;
  }

  showBack(id) {
    this.room.backTo = id;
    this.chatScroll.hasBack = true;
  }

  revealMessage(id) {
    const { records } = this.view;
    const lineage = lineageOf(records, id);
    if (lineage.length === 0) {
      const retry = (found) => found && this.revealMessage(id);
      this.reach(id).then(retry, (error) => this.report(error));
      return;
    }
    const root = records.get(lineage.at(-1));
    const { article } = this.room;
    const isInArticle = article !== '' && lineage.includes(article);
    if (!isInArticle && isPost(root)) this.openArticle(root.id);
    else if (!isInArticle) this.showInTimeline();
    this.flash(id);
  }

  showInTimeline() {
    this.closeArticle();
    this.closeSearch();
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
    const isEnd = next === 'composer' && !this.chatScroll.hasNewer;
    if (isEnd) return void this.composerView.input.focus();
    const isEdge = next === 'older' || next === 'composer';
    if (!isEdge) return void this.messageList.focusEntry(next);
    if (next === 'older' && !this.chatScroll.hasOlder) return;
    const { id } = item.dataset;
    const load = next === 'older' ? this.loadOlder() : this.loadNewer();
    load
      .then((loaded) => {
        const current = this.itemOf(id);
        if (loaded && current) this.moveSelection(current, step);
      })
      .catch((error) => this.report(error));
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
      const step = inlineStep(event.target, LIGHTBOX_KEYS[event.key]);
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
    if (this.room.editing) return void this.cancelEdit();
    if (this.room.picked) return void this.closePicking();
    if (this.speech.closeMedia(true)) return;
    if (this.speech.cancel()) return;
    if (this.speech.stop()) return;
    if (this.draft.quote) return void this.setQuote('');
    if (this.selection) return void this.closeThread();
    if (this.room.backTo) return void this.goBack();
    if (isItem(document.activeElement)) {
      return void this.composerView.input.focus();
    }
    if (this.room.article) return void this.closeArticle();
    if (this.panel && isNarrow()) return void this.closePanel();
    this.toggleSidebar();
  }

  selectChat(id) {
    if (this.chat !== id) {
      this.sync?.flushAll();
      this.speech.close();
      this.media.close();
      this.speech.stop();
    }
    this.revealChat(id);
    this.closeSearch();
    this.messageList.clearFound();
    this.closeViews();
    const stage = this.callStage;
    const other = stage?.mode === 'call' && id !== stage.chat;
    if (other && !this.callHold) stage.collapse();
    this.closeSidebar();
    this.closeMenu();
    this.closeDescription();
    this.openRoom(id);
    this.restoreDraft();
    this.render();
    this.scrollToStart();
    if (!matchMedia(COARSE).matches) this.composerView.input.focus();
  }

  windowLoaded(opened) {
    if (this.windows.get(opened.scope) !== opened) return;
    this.groups.loaded(opened);
    if (opened.scope !== this.scopeOf(this.chat)) {
      return void this.scheduleRender();
    }
    this.render();
    this.scrollToStart();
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
    if (pair) this.selectChat(pair);
  }

  handleScroll() {
    this.updateJump();
    const isRead = this.unreadOf(this.chat) === 0;
    if (this.isAtBottom() && !isRead) this.scheduleRender();
  }

  updateJump() {
    const isLatest = !this.loadedWindow(this.chat)?.more.after;
    const isAway = !this.isAtBottom() || !isLatest;
    const count = this.unreadOf(this.chat);
    this.chatScroll.paintJump(isAway, count);
  }

  jumpToLatest() {
    const box = this.chatMessages;
    const opened = this.loadedWindow(this.chat);
    if (!opened?.more.after) {
      box.scrollTo({ top: box.scrollHeight, behavior: scrollBehavior() });
      return;
    }
    opened
      .newest()
      .then(() => {
        if (opened !== this.loadedWindow(this.chat)) return;
        this.renderMessages(false);
        box.scrollTop = box.scrollHeight;
        this.updateJump();
      })
      .catch((error) => this.report(error));
  }

  async loadOlder() {
    if (this.isSearching() && this.room.found) return this.searchOlder();
    const opened = this.loadedWindow(this.chat);
    if (!opened?.more.before) return false;
    const anchor = this.anchorId();
    const loaded = await opened.older();
    if (!loaded || opened !== this.loadedWindow(this.chat)) return false;
    this.keepPlace(anchor, () => this.renderMessages(false));
    return true;
  }

  async loadNewer() {
    const opened = this.loadedWindow(this.chat);
    if (!opened?.more.after) return false;
    const anchor = this.anchorId();
    const loaded = await opened.newer();
    if (!loaded || opened !== this.loadedWindow(this.chat)) return false;
    this.keepPlace(anchor, () => this.renderMessages(false));
    return true;
  }

  anchorId() {
    const top = this.chatMessages.getBoundingClientRect().top;
    for (const item of this.messageList.querySelectorAll(ITEMS)) {
      if (item.getBoundingClientRect().bottom > top) return item.dataset.id;
    }
    return '';
  }

  keepPlace(id, draw) {
    const before = id ? this.itemOf(id)?.getBoundingClientRect().top : null;
    draw();
    const after = id ? this.itemOf(id)?.getBoundingClientRect().top : null;
    if (typeof before !== 'number' || typeof after !== 'number') return;
    this.chatMessages.scrollTop += after - before;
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
    clearTimeout(this.searchTimer);
    if (!this.isSearching()) return;
    this.header.searching = false;
    this.callStage?.paintTabs();
    this.room.found = null;
    this.renderMessages();
  }

  search(text) {
    clearTimeout(this.searchTimer);
    const query = text.trim();
    const scope = this.scopeOf(this.chat);
    if (!query || !scope) {
      this.room.found = null;
      return void this.renderMessages();
    }
    const run = () => {
      this.runSearch(scope, query, null).catch((error) => this.report(error));
    };
    this.searchTimer = setTimeout(run, SEARCH_DELAY_MS);
  }

  async runSearch(scope, text, cursor) {
    const { room } = this;
    const args = { chat: scope, text, limit: SEARCH_LIMIT };
    if (cursor) args.cursor = cursor;
    const direct = isDirectScope(scope);
    const search = this.searchTimer;
    let result;
    do {
      result = await this.api.chat.search(args);
      if (room !== this.room || !this.isSearching()) return;
      if (search !== this.searchTimer) return;
      args.cursor = result.cursor;
      if (!direct) break;
    } while (result.cursor && result.items.length === 0);
    const earlier = cursor && room.found ? room.found.items : [];
    const all = earlier.concat(result.items);
    const items = direct ? all.slice(-SEARCH_WINDOW) : all;
    const found = ChatWindow.of(scope, items);
    room.found = { text, items, cursor: result.cursor, window: found };
    this.renderMessages();
  }

  async searchOlder() {
    const { found } = this.room;
    const scope = this.scopeOf(this.chat);
    if (found.cursor) {
      await this.runSearch(scope, found.text, found.cursor);
      return true;
    }
    const opened = this.loadedWindow(this.chat);
    if (isPair(this.chat)) return false;
    const loaded = await opened?.older();
    if (loaded !== true) return false;
    await this.runSearch(scope, found.text, null);
    return true;
  }

  async openFound(id) {
    this.closeSearch();
    const isShown = await (this.view.records.has(id) || this.reach(id));
    if (!isShown) return;
    const root = threadRootOf(this.view, id, this.room.article);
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

  openTarget() {
    const chat = this.chat;
    if (isPair(chat)) return { kind: 'contact', id: this.peerOf(chat) };
    return { kind: this.groups.shownOf(chat), id: chat };
  }

  navTargetOf(item) {
    const { id, peer } = item.dataset;
    if (peer) return { kind: 'contact', id: peer };
    if (!isListed(id)) return null;
    return { kind: this.groups.shownOf(id), id };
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
      label: t('shell.menu.actions'),
      select: (entry) => this.chooseNavItem(entry, target),
    });
  }

  navMenuItems(target) {
    const pinned = this.isSidebarPinned(keyOf(target));
    const items = [
      {
        action: 'pin',
        label: pinned ? t('shell.nav.unpin') : t('shell.nav.pin'),
        pinned: !pinned,
      },
    ];
    if (target.kind === 'contact') {
      const blocked = isBlocked(target.id);
      if (!blocked) {
        items.push({
          action: 'contact-request',
          label: t('shell.nav.requestContact'),
        });
      }
      items.push({
        action: 'contact-block',
        label: blocked ? t('shell.nav.unblock') : t('shell.nav.block'),
      });
    }
    const isOpen = isListed(target.id) && !isRostered(target.id);
    if (isOpen && this.access.isAdministrator) {
      items.push({
        action: 'catalogue',
        label: t('shell.nav.catalogue'),
      });
    }
    const isKept = target.kind === 'contact' || target.kind === 'group';
    const isFollowed = this.groups.isOnlyFollowed(target.id);
    const leave = isKept || isFollowed;
    const label = leave
      ? t(LEAVE_LABELS[target.kind])
      : t(HIDE_LABELS[target.kind]);
    items.push({ action: 'leave', label });
    return items;
  }

  async setSidebarPin(target, pinned) {
    try {
      const key = keyOf(target);
      const userId = this.userId;
      await this.personalReady;
      if (!userId || userId !== this.userId) return;
      if (!this.canUsePersonal()) {
        throw fail('chat/pins');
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

  async hideTarget(target) {
    const rule = HIDING[target.kind];
    if (!rule) return;
    const chat =
      target.kind === 'contact' ? pairOf(this.userId, target.id) : target.id;
    const name = this.chatName(chat);
    const remove =
      target.kind === 'contact' && this.directList.get(chat)?.state === 'open';
    if (remove) {
      if (this.contactState(chat) === 'blocked') {
        this.showNotification(t('chat.notice.unblockRemove'));
        return;
      }
      const expected = { userId: this.userId, deviceId: this.deviceId };
      const confirmed = await askConfirm({
        title: t('chat.remove.title'),
        lines: [name, t('chat.remove.history'), t('account.restore')],
        action: t('chat.remove.action'),
      });
      if (!confirmed) return;
      try {
        await this.api.direct.remove({ peer: target.id, expected });
      } catch (error) {
        this.report(error);
        return;
      }
    }
    const isFollowed = this.groups.isOnlyFollowed(chat);
    if (isFollowed) this.groups.unfollow(chat);
    else if (!this.hidden.hide(rule.kind, target.id)) return;
    const isKept = target.kind === 'contact' || target.kind === 'group';
    const message =
      isKept || isFollowed ? rule.text(name) : t('shell.hide.hidden', { name });
    this.logger.log(message);
    if (this.chat === chat) this.selectChat(this.homeChat(chat));
    else this.render();
    if (remove) return;
    this.showUndo(message, () => {
      if (isFollowed) this.groups.follow(chat, name);
      else this.hidden.restore(rule.kind, target.id);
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
    return isListed(this.chat) && this.groups.mayDescribe(this.chat);
  }

  editDescription() {
    if (this.room.article || !this.canDescribe()) return;
    this.room.prior = this.groups.priorOf(this.chat);
    this.header.topic = this.groups.descriptionOf(this.chat);
  }

  saveDescription(description) {
    if (this.canDescribe()) {
      const { prior } = this.room;
      this.groups.describe(this.chat, description.trim(), prior);
    }
    this.closeDescription();
  }

  closeDescription() {
    this.header.topic = null;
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
      .catch((error) => this.logger.log('Announce failed:', error.message));
  }

  promptNick() {
    const isNamed = this.username || globalThis.__xxiiTestNick;
    if (isNamed || this.callStage?.inCall) return;
    this.nickPrompt = true;
    this.openSettings('profile');
    this.afterPop(() => this.settingsScreen.pages.profile.focusNick());
  }

  hasNick() {
    this.syncUsername();
    if (!this.userId) {
      this.showNotification(t('chat.notice.identity'), 'warning');
      return false;
    }
    if (this.username) return true;
    this.showNotification(t('chat.notice.nick'), 'warning');
    this.openSettings('profile');
    this.afterPop(() => this.settingsScreen.pages.profile.focusNick());
    return false;
  }

  isPostMode() {
    return !this.room.article && this.isFeedChat();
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

  get draft() {
    return this.draftOf(this.chat);
  }

  draftOf(chat) {
    const known = this.drafts.get(chat);
    if (known) return known;
    const draft = new Draft();
    this.drafts.set(chat, draft);
    return draft;
  }

  applyDrafts({ drafts, mentions }) {
    for (const chat of drafts.keys()) this.draftOf(chat);
    for (const chat of this.drafts.keys()) {
      const draft = this.drafts.get(chat);
      draft.text = drafts.get(chat) ?? '';
      draft.mentions = mentions.get(chat) ?? [];
    }
    this.restoreDraft();
  }

  saveDraft() {
    const text = this.composerView.input.value;
    this.speech.track(text);
    this.draft.write(text, mentionTags(text));
    this.storeDraft(this.chat);
    this.composerView.resize();
  }

  storeDraft(chat) {
    const { text, mentions } = this.draftOf(chat);
    if (!chat.includes('/')) {
      this.sync?.editDraft(chat, text, mentions);
      return;
    }
    if (!this.userId) return;
    const storage = preferencesFor(this.userId);
    try {
      if (text) storage.setItem(DRAFTS_KEY + chat, text);
      else storage.removeItem(DRAFTS_KEY + chat);
      if (mentions.length > 0) {
        writeJson(storage, MENTION_DRAFTS_KEY + chat, mentions);
      } else {
        storage.removeItem(MENTION_DRAFTS_KEY + chat);
      }
    } catch (error) {
      this.report(error);
    }
  }

  restoreDraft() {
    this.composerView.input.value = this.draft.text;
    this.composerView.resize();
    this.renderPending();
  }

  pendingOf(chat) {
    return this.draftOf(chat).files;
  }

  mentionTargets(text, selected) {
    if (!text.includes('@') && !selected?.size) return '[]';
    return resolveMentions(text, this.listContacts(), selected);
  }

  postBodyOf(text, files, targets) {
    const lines = text.split('\n');
    const title = nfc(lines[0].trim() || files[0]?.name || '');
    const content = nfc(lines.slice(1).join('\n').trim());
    const nick = nfc(this.username);
    const body = { title, content, nick, timestamp: Date.now() };
    return withMentions(body, targets);
  }

  messageBodyOf({ content, replyTo, parent, quote, targets }) {
    const nick = nfc(this.username);
    const body = { content: nfc(content), nick, timestamp: Date.now() };
    if (parent) body.replyTo = parent;
    if (replyTo && quote) body.quote = nfc(quote);
    return withMentions(body, targets);
  }

  addFiles(files, chat = this.chat) {
    if (!this.scopeOf(chat)) return;
    const draft = this.draftOf(chat);
    const pending = draft.files.slice();
    for (const file of files) {
      const isAllowed = file.size > 0 && file.size <= MAX_PROTECTED_FILE;
      if (isAllowed) {
        pending.push(file);
        continue;
      }
      const max = formatSize(MAX_PROTECTED_FILE);
      this.showNotification(
        t('chat.notice.fileSize', { name: file.name, max }),
        'warning',
      );
    }
    draft.files = pending;
    if (chat !== this.chat) return;
    this.renderPending();
    this.composerView.input.focus();
  }

  removeFile(index) {
    const { draft } = this;
    const file = draft.files[index];
    if (!file) return;
    this.speech.dropNote(file);
    draft.files = draft.files.toSpliced(index, 1);
    this.renderPending();
  }

  renderPending() {
    const files = this.pendingOf(this.chat);
    this.composerView.paintPending(
      files.map((file) => ({ file, note: this.speech.notes.get(file) })),
    );
  }

  submit() {
    this.sendMessage().catch((error) => this.report(error));
  }

  async sendMessage() {
    const { chat, draft } = this;
    if (this.composerView.input.value !== draft.text) this.saveDraft();
    const content = draft.text.trim();
    const media = draft.files.filter(
      (file) => this.speech.notes.get(file)?.mode !== 'text',
    );
    const isEmpty = content === '' && media.length === 0;
    if (isEmpty || !this.hasNick() || this.contactState(chat)) return;
    if (!this.windowOf(chat)) {
      return void this.showNotification(t('chat.notice.conversation'));
    }
    const outgoing = this.outgoingOf(content);
    const taken = this.takeDraft();
    let sent;
    try {
      sent = await withFileWork(() => this.sendDraft(outgoing, media));
    } catch (error) {
      this.returnDraft(chat, draft, taken);
      if (error?.name === 'AbortError') return;
      this.report(error);
      return void this.showNotification(t('error.chat.send'), 'error');
    }
    if (this.drafts.get(chat) === draft) this.storeDraft(chat);
    if (!sent) return;
    if (!this.reminder().started) this.saveReminder({ started: true });
    for (const file of taken.files) this.speech.stopNote(file);
    this.showSent(outgoing, sent.opId);
    this.logger.log('Stored to send:', sent.opId);
    await revealVideos(sent.openings);
  }

  outgoingOf(content) {
    const { chat, draft, selection } = this;
    const { article } = this.room;
    const replyTo = this.targetId() || article;
    const selected = new Map(draft.mentions);
    const scope = article ? commentsOf(chat, article) : this.scopeOf(chat);
    return {
      chat,
      scope,
      content,
      isPost: this.isPostMode(),
      replyTo,
      parent: replyTo === article ? '' : replyTo,
      quote: draft.fragment,
      targets: this.mentionTargets(content, selected),
      selection,
      isInside: this.threads.items(this.view).includes(replyTo),
      isEnding: selection?.cleared ?? false,
    };
  }

  takeDraft() {
    const taken = this.draft.take();
    this.threads.resetReply();
    this.restoreDraft();
    this.renderComposer();
    return taken;
  }

  returnDraft(chat, draft, taken) {
    if (this.drafts.get(chat) !== draft) return;
    draft.restore(taken);
    this.storeDraft(chat);
    if (chat !== this.chat) return;
    this.restoreDraft();
    this.renderComposer();
  }

  showSent({ chat, selection, isEnding, isInside }, id) {
    if (this.threads.sent(selection, isEnding, isInside, id)) {
      this.closeThread();
    }
    const isSame = chat === this.chat && selection === this.selection;
    if (isSame) this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
  }

  async holdOne(file, scope, tracking) {
    const fallback = isVideoFile(file) ? t('chat.video') : t('chat.file');
    const name = nfc(file.name || fallback);
    const mime = typeOf(file.type) || 'application/octet-stream';
    const task = tracking?.task ?? null;
    const signal = tracking?.signal ?? null;
    task?.update({ detail: t('chat.activity.uploading') });
    const meta = { chat: scope, name, mime, task, signal };
    const held = await holdFile(this.metacom, file, meta);
    const dimensions = await imageSize(file);
    return { ...held, ...dimensions };
  }

  async sendDraft(outgoing, media) {
    const { content, targets } = outgoing;
    const owner = this.userId;
    if (!owner) throw fail('chat/identity');
    const files = [];
    const openings = [];
    const closeOpenings = () => {
      for (const opening of openings) opening.task.finish();
    };
    try {
      for (const file of media) {
        const note = this.speech.notes.get(file)?.data;
        const tracking = isVideoFile(file) ? beginVideoTask(file) : undefined;
        const task = tracking?.task;
        try {
          const held = await this.holdOne(file, outgoing.scope, tracking);
          const sent = outgoingFileOf(held, note);
          if (file.details) sent.details = file.details;
          files.push(sent);
          if (!task) continue;
          const detail = t('chat.activity.opening');
          task.update({ detail, progress: UPLOAD_SHARE });
          openings.push({ task, name: held.name });
        } catch (error) {
          task?.finish();
          throw error;
        }
      }
      if (owner !== this.userId) {
        throw fail('chat/account');
      }
      const body = outgoing.isPost
        ? this.postBodyOf(content, files, targets)
        : this.messageBodyOf(outgoing);
      const args = { chat: outgoing.scope, type: 'message', body };
      if (files.length > 0) args.files = files;
      const { opId } = await this.api.chat.send(args);
      if (owner === this.userId) return { opId, openings };
    } catch (error) {
      closeOpenings();
      throw error;
    }
    closeOpenings();
    return null;
  }

  recordOf(id) {
    const record = this.windowHolding(id)?.get(id);
    return record ? { id, ...record } : null;
  }

  async toggleReaction(id, reaction) {
    const holder = this.windowHolding(id);
    if (!holder?.get(id)) return;
    const mine = this.mineOf(id);
    const active = !mine.has(reaction);
    if (active) mine.add(reaction);
    else mine.delete(reaction);
    const reactions = [...mine].sort();
    const failure = t('error.chat.reaction');
    const body = { reactions };
    const { scope } = holder;
    const sent = await this.sendChange(scope, 'react', id, body, failure);
    if (!sent) return;
    const verb = active ? 'Added' : 'Removed';
    this.logger.log(`${verb} reaction:`, reaction, 'to message:', id);
  }

  async resend(id) {
    const holder = this.windowHolding(id);
    const record = holder?.get(id);
    if (record?.status !== 'failed') return;
    try {
      await this.api.chat.retry({ chat: holder.scope, opId: id });
    } catch (error) {
      this.report(error);
      this.showNotification(t('error.chat.resend'), 'error');
    }
  }

  async cancelSend(id) {
    const holder = this.windowHolding(id);
    const record = holder?.get(id);
    if (!record || record.status === 'confirmed') return;
    try {
      await this.api.chat.cancel({ chat: holder.scope, opId: id });
      this.transfers.forget(id);
    } catch (error) {
      this.report(error);
      this.showNotification(t('error.chat.cancelSend'), 'error');
    }
  }

  copyText(id) {
    const record = this.recordOf(id);
    const parts = [record?.title, record?.content].filter(Boolean);
    this.writeClipboard(parts.join('\n'), t('app.copy.clipboard'));
  }

  checkMessage(id) {
    const holder = this.windowHolding(id);
    const seq = holder?.get(id)?.seq ?? 0;
    const checked = this.nodeHistory.check(holder?.scope ?? '', seq);
    checked.catch((error) => this.report(error));
  }

  downloadFile(id) {
    this.saveFile(this.recordOf(id));
  }

  async attachRecordings(read) {
    const chat = this.chat;
    try {
      const files = await read();
      if (chat === this.chat) this.closeRecordings();
      this.afterPop(() => this.addFiles(files, chat));
    } catch (error) {
      this.showNotification(shownError(error), 'warning');
    }
  }

  async saveIncomingVideo(id) {
    const record = this.recordOf(id);
    if (!record || !isVideoFile(record)) return;
    await this.saveVideo(id, record.chat, async () => {
      const blob = await loadFile(record);
      if (!blob) {
        throw fail('chat/video');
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
        this.showNotification(t('chat.notice.videoSaved'));
      } finally {
        imported.finish();
      }
    } catch (error) {
      this.showNotification(shownError(error), 'warning');
    } finally {
      saving.delete(key);
    }
  }

  saveFile(file) {
    if (!file?.blob) return;
    const link = document.createElement('a');
    link.href = `${urlOfFile(file)}&download=1`;
    link.target = '_blank';
    link.click();
    this.logger.log('Saved file:', file.id);
  }

  videoDestinations() {
    if (!this.hasNick()) return null;
    const destinations = this.switchEntries()
      .filter(({ hidden, peer, locked }) => !hidden && !peer && !locked)
      .map(({ id, label }) => ({ id, label }));
    return { destinations, current: this.chat };
  }

  publishFile(chat, file) {
    if (!this.scopeOf(chat) || this.contactState(chat)) {
      throw fail('chat/files');
    }
    this.selectChat(chat);
    this.addFiles([file], chat);
  }

  replyAtTime(id, at) {
    const record = this.recordOf(id);
    const isTime = Number.isFinite(at) && at >= 0;
    if (!record || isDeleted(record) || !isTime) return;
    const files = this.view?.attachments.get(id) ?? [];
    const watched = files.map(watchUrlOf).find(Boolean);
    if (!watched) return;
    const url = atTime(watched, at);
    if (isPost(record) && this.room.article !== id) this.openArticle(id);
    if (!isPost(record)) this.startReply(id);
    const stamp = `[${timeText(at * 1000)}](${url})`;
    const input = this.composerView.input;
    input.value = input.value ? `${input.value} ${stamp} ` : `${stamp} `;
    this.saveDraft();
    input.focus();
  }

  openInvite() {
    const expected = { userId: this.userId, deviceId: this.deviceId };
    shareContact({
      api: this.api.direct,
      expected,
      copy: (link) => this.writeClipboard(link, t('app.copy.contact')),
      open: (link) => this.openContactLink(link, expected),
    });
  }

  readContactLink() {
    this.contactText = takeContactFragment() || this.contactText;
    if (this.contactText === '' || !this.userId) return false;
    const link = this.contactText;
    this.contactText = '';
    this.openContactLink(link);
    return true;
  }

  async openContactLink(link, expected) {
    expected ??= { userId: this.userId, deviceId: this.deviceId };
    try {
      const api = this.api.direct;
      const result = await api.inspect({ link, expected });
      const view = await api.state();
      if (
        expected.userId !== this.userId ||
        expected.deviceId !== this.deviceId
      ) {
        return;
      }
      this.directState(view);
      this.offerContact(result.peer, link, result.endpoint);
    } catch {
      this.showNotification(t('account.link.renew'), 'warning');
    }
  }

  offerContact(peer, link, endpoint) {
    if (!isStrongId(peer)) {
      return void this.showNotification(t('account.link.renew'), 'warning');
    }
    if (peer === this.userId) return;
    const chat = pairOf(this.userId, peer);
    this.selectDirect(peer);
    const state = this.contactState(chat);
    const canAsk =
      link && ['', 'incoming', 'removed', 'unconfirmed'].includes(state);
    if (state !== 'none' && !canAsk) return;
    const expected = { userId: this.userId, deviceId: this.deviceId };
    const nick = this.nickMap().get(peer) ?? shortId(peer);
    const ask = (body, close) => {
      const alias = element('input');
      alias.setAttribute('aria-label', t('account.request.nick'));
      alias.placeholder = t('account.request.nick');
      alias.maxLength = 32;
      body.append(
        element('p', '', t('account.request.ask', { name: userName(nick) })),
      );
      if (endpoint) body.append(element('p', 'pairing-rows', endpoint));
      if (!this.username) body.append(alias);
      body.append(
        button(t('account.request.send'), () => {
          if (!this.username) {
            if (!alias.value.trim()) return void alias.focus();
            this.settingsScreen.pages.profile.nick = alias.value;
            this.syncUsername();
          }
          this.updateContactRequest('requested', peer, { link, expected });
          close();
        }),
      );
    };
    this.afterPop(() => openCollection(t('account.request.title'), ask));
  }

  contactState(chat) {
    const peer = this.peerOf(chat);
    if (!peer) return isPair(chat) ? 'none' : '';
    if (isBlocked(peer)) return 'blocked';
    if (needsVerification(this.contactBook, peer)) return 'changed';
    const item = this.directList.get(chat);
    if (item === undefined) return 'none';
    if (item.state === 'removed') return 'removed';
    if (item.blocked) return 'blocked';
    return requestStateOf(item);
  }

  async updateContactRequest(state, peer, options = {}) {
    if (!peer || !this.hasNick()) return;
    const api = this.api.direct;
    try {
      if (state === 'requested') await api.request({ peer, ...options });
      else if (state === 'accepted') await api.accept({ peer });
      else if (state === 'cancel') await api.cancel({ peer });
      else await api.decline({ peer });
      this.directState(await api.state());
    } catch (error) {
      this.report(error);
      this.showNotification(t('error.chat.contactRequest'), 'error');
    }
  }

  toggleBlock(peer) {
    const blocked = !isBlocked(peer);
    setBlocked(peer, blocked);
    if (blocked && this.peerOf(this.chat) === peer) this.media.close();
    this.scheduleRender();
  }

  paintContactRequest() {
    const { chat } = this;
    const item = this.directList.get(chat);
    let state = this.contactState(chat) || this.groups.stateOf(chat);
    if (item?.pending && state === 'removed') state = 'outgoing';
    this.composerView.unavailable = Boolean(state) || chat === '';
    const waiting = item?.pending && !state;
    const note = waiting
      ? t('account.request.waiting')
      : this.groups.detailOf(chat);
    const detail = item?.keyChanged ? t('account.request.keyChanged') : note;
    this.requestBar.paint(chat, state, detail);
    if (isPair(chat) && state === 'removed') {
      this.requestBar.replaceChildren(element('p', '', t('account.restore')));
    }
    if (
      (waiting || state === 'outgoing') &&
      !this.requestBar.querySelector('button')
    ) {
      const cancel = element('button', 'link-btn', t('account.request.cancel'));
      cancel.dataset.action = 'cancel';
      this.requestBar.append(cancel);
    }
    const key = `${this.chat}/${state}`;
    if (key !== this.requestPaint && state) this.speech.close();
    this.requestPaint = key;
  }

  pickMention() {
    const input = this.composerView.input;
    const { selectionStart, selectionEnd } = input;
    const { chat } = this;
    chooseMention(this.listContacts(), (tag, peer) => {
      if (this.chat !== chat) return;
      this.draft.choose(tag, peer);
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

  bookmarkMessage(id) {
    const record = this.recordOf(id);
    if (!record || isDeleted(record)) return;
    const files = this.view.attachments.get(id);
    saveRecord(this.chat, record, files)
      .then((isSaved) => {
        const text = isSaved
          ? t('chat.notice.bookmarked')
          : t('chat.notice.unbookmarked');
        this.showNotification(text);
      })
      .catch((error) => this.report(error));
  }

  isFollowed(chat, id) {
    const key = `${chat}/${this.collections.threadRoot(chat, id)}`;
    return this.markOf(FOLLOWED, key, followed);
  }

  followMessage(id) {
    this.collections
      .follow(this.chat, id)
      .then((isFollowed) => {
        const text = isFollowed
          ? t('chat.notice.following')
          : t('chat.notice.unfollowed');
        this.showNotification(text);
      })
      .catch((error) => this.report(error));
  }

  togglePin(id) {
    const holder = this.windowHolding(id);
    const record = holder?.get(id);
    if (!record) return;
    const type = record.pinned === true ? 'unpin' : 'pin';
    const failure = t('error.chat.pin');
    const body = { at: Date.now() };
    this.sendChange(holder.scope, type, id, body, failure);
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
    this.writeClipboard(url, t('app.copy.link'));
  }

  openOrigin(id) {
    const record = this.recordOf(id);
    const chat = record?.source ? placeOf(record.source)?.chat : '';
    if (!chat) {
      return void this.showNotification(t('chat.notice.origin'), 'warning');
    }
    this.openLink({ chat, message: record.forwarded });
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
      return void this.showNotification(t('chat.notice.linkDirect'), 'warning');
    }
    const isKnown = this.summaries.has(chat) && !this.groups.isConcealed(chat);
    if (isRostered(chat) && !isKnown) {
      return void this.showNotification(t('chat.notice.linkGroup'), 'warning');
    }
    this.closeCollections();
    this.closeDashboard();
    if (peer && chat !== this.chat) this.selectDirect(peer);
    else if (chat !== this.chat) this.selectChat(chat);
    this.room.linked = message;
    this.room.linkTime = at;
    this.revealLinked();
  }

  revealLinked() {
    const id = this.room.linked;
    if (!id || !this.view) return;
    if (!this.view.records.has(id)) {
      if (!this.view.window?.loaded) return;
      this.reach(id).catch((error) => this.report(error));
      return;
    }
    const at = this.room.linkTime;
    this.room.linked = '';
    this.room.linkTime = null;
    queueMicrotask(() => {
      this.revealMessage(id);
      if (at !== null) this.replyAtTime(id, at);
    });
  }

  canDelete(record) {
    if (!record || isDeleted(record)) return false;
    if (isPost(record)) {
      return !this.access.isUnserved && this.groups.mayModerate(record.feed);
    }
    if (this.isOwn(record.author)) return true;
    const { chat } = this;
    if (!isListed(chat)) return false;
    const isOpen = !isRostered(chat) && this.access.isAdministrator;
    return isOpen || this.groups.mayModerate(chat);
  }

  deletableRecords(ids) {
    const records = ids.map((id) => this.recordOf(id));
    return records.filter((record) => this.canDelete(record));
  }

  async deleteMessages(ids) {
    const { chat, userId } = this;
    const records = this.deletableRecords(ids);
    if (records.length === 0) return false;
    const title =
      records.length === 1
        ? t('chat.delete.one')
        : t('chat.delete.many', { count: records.length });
    const scope = this.windowHolding(records[0].id)?.scope ?? '';
    const isOthers = records.some((record) => !this.isOwn(record.author));
    const allowed = await askConfirm({
      title,
      lines: isOthers ? [t('chat.delete.others')] : [],
      action: t('chat.delete.action'),
    });
    if (!allowed || !scope) return false;
    const at = Date.now();
    const target = this.targetId();
    const failure = t('error.chat.delete');
    const deleted = [];
    for (const { id } of records) {
      if (userId !== this.userId || chat !== this.chat) return false;
      const record = this.recordOf(id);
      if (!this.canDelete(record)) return false;
      const check = needsDelete(this.api.chat, scope, record);
      const needed = await check.catch((error) => this.report(error));
      if (needed === undefined) return false;
      if (!needed) continue;
      if (userId !== this.userId || chat !== this.chat) return false;
      if (!this.canDelete(this.recordOf(id))) return false;
      const mark = await this.sendChange(
        scope,
        'delete',
        id,
        { at },
        failure,
        DELETE_DELAY_MS,
      );
      if (!mark) return false;
      deleted.push({ id, mark });
      if (chat !== this.chat) continue;
      if (id === this.room.editing) this.dropEdit();
      if (id === target) this.setQuote('');
    }
    this.logger.log('Deleted:', deleted.length);
    if (deleted.length > 0) {
      this.showUndo(t('chat.delete.undo', { count: deleted.length }), () => {
        for (const { id, mark } of deleted) {
          this.restoreMessage(scope, id, mark).catch((error) => {
            this.report(error);
          });
        }
      });
    }
    return true;
  }

  async restoreDeleted(id) {
    const holder = this.windowHolding(id);
    const record = holder?.get(id);
    if (!record || !this.canRestore(record)) return;
    const isQueued = QUEUED.includes(record.markStatus);
    await this.restoreMessage(holder.scope, id, isQueued ? record.mark : '');
  }

  async restoreMessage(scope, id, mark) {
    const cancel = mark && this.api.chat.cancel({ chat: scope, opId: mark });
    if (await cancel) return;
    if (this.directList.get(placeOf(scope)?.chat)?.foreign) return;
    const failure = t('error.chat.restore');
    await this.sendChange(scope, 'restore', id, { at: Date.now() }, failure);
  }

  editableRecord(id) {
    const record = this.recordOf(id);
    if (!this.isOwn(record?.author) || isDeleted(record)) return null;
    return record.unreadable ? null : record;
  }

  startEdit(id) {
    const record = this.editableRecord(id);
    if (!record || !this.itemOf(id)) return;
    if (isPost(record) && this.room.article !== id) {
      this.afterPop(() => {
        this.openArticle(id);
        this.startEdit(id);
      });
      return;
    }
    if (this.room.editing === id) return void this.messageList.focusEditor();
    this.dropEdit();
    const post = isPost(record);
    const limit = post ? MAX_LENGTH + 1 + TEXT_LENGTH : MAX_LENGTH;
    const value = post ? `${record.title}\n${record.content}` : record.content;
    if (this.messageList.openEditor(this.itemOf(id), value, limit)) {
      this.room.editing = id;
    }
  }

  placeEditor() {
    if (!this.messageList.placeEditor(this.itemOf(this.room.editing))) {
      this.dropEdit();
    }
  }

  cancelEdit() {
    const id = this.room.editing;
    if (!id) return;
    this.dropEdit();
    this.selectById(id, false);
  }

  dropEdit() {
    if (!this.room.editing) return;
    this.messageList.closeEditor();
    this.room.editing = '';
  }

  async saveEdit(content) {
    const { chat } = this;
    const id = this.room.editing;
    const record = this.editableRecord(id);
    if (!record) return void this.cancelEdit();
    if (isPost(record)) return void this.savePostEdit(record, content);
    const hasFiles = (this.view?.attachments.get(id) ?? []).length > 0;
    if (content === '' && !hasFiles) {
      return void this.showNotification(t('chat.notice.emptyEdit'), 'warning');
    }
    if (content === record.content) return void this.cancelEdit();
    const holder = this.windowHolding(id);
    if (!holder) return;
    const targets = this.mentionTargets(
      content,
      readMentionTargets(record.mentions) ?? undefined,
    );
    const edited = Date.now();
    const body = withMentions({ content: nfc(content), edited }, targets);
    const failure = t('error.chat.edit');
    const sent = await this.sendChange(holder.scope, 'edit', id, body, failure);
    if (!sent) return;
    if (this.chat === chat && this.room.editing === id) this.cancelEdit();
    this.logger.log('Edited message:', id);
  }

  savePostEdit(record, text) {
    const lines = text.split('\n');
    const title = lines[0].trim();
    const content = lines.slice(1).join('\n').trim();
    if (!title || title.length > MAX_LENGTH || content.length > TEXT_LENGTH) {
      return void this.showNotification(t('chat.notice.postLimit'), 'warning');
    }
    this.cancelEdit();
    if (title === record.title && content === record.content) return;
    const targets = this.mentionTargets(
      text,
      readMentionTargets(record.mentions) ?? undefined,
    );
    const edited = Date.now();
    const fields = { content: nfc(content), edited, title: nfc(title) };
    const body = withMentions(fields, targets);
    const scope = this.windowHolding(record.id)?.scope ?? '';
    const failure = t('error.chat.edit');
    this.sendChange(scope, 'edit', record.id, body, failure);
  }

  forwardMessages(ids) {
    const records = ids
      .map((id) => this.recordOf(id))
      .filter((record) => record && !isPost(record) && !isDeleted(record));
    if (records.length === 0) return;
    this.forwarding = records.map((record) => record.id);
    const prompt = t('chat.forward.prompt', { count: records.length });
    this.switcher.open(this.forwardEntries(), prompt);
    this.updateBackdrop();
    this.pushLayer('switcher');
  }

  forwardEntries() {
    const isTarget = (entry) =>
      entry.kind !== 'feed' &&
      entry.id !== this.chat &&
      !entry.hidden &&
      !entry.locked &&
      (!entry.peer || !this.contactState(pairOf(this.userId, entry.peer)));
    return this.switchEntries().filter(isTarget);
  }

  async forwardTo(entry) {
    const ids = this.forwarding;
    const attachments = this.view?.attachments ?? new Map();
    this.closeLayer('switcher');
    const chat = entry.peer ? pairOf(this.userId, entry.peer) : entry.id;
    const scope = this.scopeOf(chat);
    if (!scope) return;
    for (const id of ids) {
      const holder = this.windowHolding(id);
      const record = holder?.get(id);
      if (!record || isDeleted(record)) continue;
      const files = attachments.get(id) ?? [];
      try {
        if (files.length && isClosed(holder.scope)) {
          throw fail('chat/forward');
        }
        const original = { id, ...record };
        await this.forwardOne(scope, holder.scope, original, files);
      } catch (error) {
        this.report(error);
        this.showNotification(t('error.chat.forward'));
        return;
      }
    }
    this.showNotification(
      t('chat.forward.done', { count: ids.length, name: entry.label }),
    );
    this.logger.log('Forwarded', ids.length, entry.label);
  }

  async forwardOne(scope, source, record, files) {
    const isForward = Boolean(record.forwarded);
    const forwarded = {
      chat: isForward ? record.source : source,
      op: record.forwarded ?? record.id,
      nick: isForward ? record.origin : this.authorOf(record),
    };
    const nick = nfc(this.username);
    const timestamp = Date.now();
    const fields = { content: record.content, nick, timestamp, forwarded };
    const body = withMentions(fields, record.mentions);
    if (record.video) {
      body.video = {
        id: record.video,
        title: record.videoTitle,
        poster: record.videoPoster,
        duration: record.videoDuration,
      };
    }
    const args = { chat: scope, type: 'message', body };
    if (files.length > 0) args.files = await this.holdCopies(files, scope);
    const { opId } = await this.api.chat.send(args);
    return opId;
  }

  async holdCopies(files, scope) {
    const copies = [];
    for (const file of files) {
      const blob = await loadFile(file);
      if (!blob) throw fail('chat/missing');
      const { name, mime } = file;
      const meta = { chat: scope, name, mime };
      const held = await holdFile(this.metacom, blob, meta);
      copies.push(outgoingFileOf({ ...file, ...held }, file));
    }
    return copies;
  }

  startPicking(id) {
    if (this.room.picked) return void this.togglePick(id);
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
    this.room.picked = new Set([id]);
    this.room.pickAnchor = id;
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
    if (!this.room.picked || !record || isDeleted(record)) return;
    if (isRange && this.room.pickAnchor) {
      for (const each of this.pickRange(this.room.pickAnchor, id)) {
        this.room.picked.add(each);
      }
    } else if (this.room.picked.has(id)) {
      this.room.picked.delete(id);
    } else {
      this.room.picked.add(id);
    }
    this.room.pickAnchor = id;
    if (this.room.picked.size === 0) return void this.closePicking();
    this.renderPicked();
  }

  pickedIds() {
    const picked = this.room.picked;
    if (!picked || !this.view) return [];
    const isPicked = (record) => picked.has(record.id) && !isDeleted(record);
    return this.view.shown.filter(isPicked).map((record) => record.id);
  }

  renderPicked() {
    const { picked } = this.room;
    if (!picked) {
      this.messageList.paintPicked(null);
      this.pickBar.paint(null);
      return;
    }
    const ids = this.pickedIds();
    this.messageList.paintPicked(new Set(ids));
    this.pickBar.paint({
      count: ids.length,
      deletable: this.deletableRecords(ids).length === ids.length,
    });
  }

  leavePicking() {
    if (!this.room.picked) return;
    this.room.picked = null;
    this.room.pickAnchor = '';
    this.renderPicked();
  }

  closePicking() {
    if (this.room.picked) this.closeLayer('picking');
  }

  dropPicking() {
    if (!this.room.picked) return;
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
    const lineOf = (record) => pickLine(record, this.authorOf(record));
    const lines = this.pickedIds().map((id) => lineOf(this.recordOf(id)));
    this.closePicking();
    this.writeClipboard(
      lines.join('\n'),
      t('app.copy.count', { count: lines.length }),
    );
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
      isCheckingVersion: this.deviceActions.isChecking,
      canInstall: this.prompt !== null,
      connected: this.connected,
      protection: this.protection.describe('node')?.label ?? '',
      online: this.online,
      leader: this.mesh?.isLeader === true,
      linked: this.mesh?.linked ?? 0,
    };
  }

  updateInterface() {
    if (!this.ownProfile) return;
    const info = this.aboutState();
    const profile = {
      nick: this.username,
      photo: this.ownProfile.photo,
      hasPhoto: this.ownProfile.avatar !== null,
      photoReady: this.ownProfile.canSet(),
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
    const text = connected
      ? t('shell.server.connected')
      : t('shell.server.disconnected');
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
    this.showNotification(t('error.app.request'), 'error');
  }

  canRestart() {
    const hasFiles = Array.from(this.drafts.values()).some(
      (draft) => draft.files.length > 0,
    );
    const isBusy = this.lightbox.isOpen || this.menu.isOpen;
    const isFree = !hasFiles && !isBusy && !this.switcher.isOpen;
    const draft = this.composerView.input.value;
    const savedDraft = this.draft.text;
    const isEditingNote =
      this.app.viewName === 'collections' &&
      this.collectionsView.querySelector('textarea')?.value;
    return (
      isFree &&
      !hasFileWork() &&
      !this.isCalling &&
      !this.recordingsView.isOpen &&
      !this.recordings?.importing &&
      !this.recordings?.publishing.size &&
      !this.videoSaves?.size &&
      !this.room.editing &&
      draft === savedDraft &&
      !this.settingsScreen.pages.streaming.isEditing &&
      !isEditingNote &&
      !this.speech.dictating &&
      !this.composerView.mediaHost.firstElementChild &&
      !document.querySelector('dialog[open]') &&
      !this.recordings?.editor &&
      !this.capture?.isActive &&
      super.canRestart()
    );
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
        this.speech.close();
        this.closeViews();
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
      ice: () => this.deviceActions.iceConfiguration(),
      stream: (args) => this.api.stream.whip(args),
      recordStart: (record) => this.recordRecordingStart(record),
      recordStop: (record) => this.recordRecordingStop(record),
      confirm: (title, action) => askConfirm({ title, lines: [], action }),
      focusChat: (id) => this.focusCallChat(id),
      unread: (chat) => this.unreadOf(chat),
      changed: () => this.scheduleRender(),
      search: () => this.toggleSearch(),
      closeSearch: () => this.closeSearch(),
      hideChat: () => this.speech.close(),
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
      closed: (ending) => {
        this.callSession = null;
        this.holdLanguage(ending);
        this.renderRecordingsState();
        this.settings.releaseLanguage();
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
    if (session?.betweenNodes) {
      this.endLive(session.call);
      session.close();
      return;
    }
    if (!isInCall(session)) return;
    this.callLost = true;
    session.hold();
  }

  restoreCall() {
    const run = async () => {
      const isBound = this.callBound;
      await this.bindCalls();
      const isReady = await (isBound && this.ensureIdentity());
      if (isReady) await this.loadLiveCalls();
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
    const stored = this.loadedWindow(session.chat)?.get(session.call);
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

  onCallActive(data, guest = false) {
    if (!data || typeof data.call !== 'string') return;
    if (data.ended === true) {
      this.endLive(data.call);
    } else {
      const { call, count } = this.liveCalls.update(data, guest);
      this.callBook?.raise(call, count);
      if (count >= 2) this.ring.stop(call);
    }
    this.scheduleRender();
  }

  endLive(call) {
    this.liveCalls.end(call);
    const book = this.callBook;
    if (book?.end(call)) this.writeCallEnd(book);
    this.ring.stop(call);
  }

  onCallEnded(data) {
    const call = data?.call;
    if (typeof call !== 'string') return;
    const stage = this.callStage;
    if (stage?.session?.call === call && data.by) {
      const text = t('call.ended', { name: stage.nickOf(data.by) });
      this.showNotification(text, 'info', stage.announcements);
    }
    this.endLive(call);
    this.dropPrejoin(call);
    this.scheduleRender();
  }

  async loadLiveCalls() {
    const load = () => this.api.call.active();
    const changes = await this.liveCalls.reload(load);
    if (!changes) return;
    for (const item of changes.fresh) this.onCallActive(item);
    for (const call of changes.gone) this.endLive(call);
    this.scheduleRender();
  }

  storedTitle(chat) {
    return this.groups.summaryOf(chat)?.about?.name ?? '';
  }

  sendCard(chat, type, body, target = '') {
    const scope = this.scopeOf(chat);
    if (!scope) return Promise.resolve('');
    const args = { chat: scope, type, body };
    if (target) args.target = target;
    return this.api.chat
      .send(args)
      .then(({ opId }) => opId)
      .catch((error) => {
        this.report(error);
        return '';
      });
  }

  recordCallStart(chat, opened) {
    const state = opened.state;
    const id = opened.id;
    const nick = this.username;
    const started = state?.started;
    const isStarted = Number.isFinite(started) && started > 0;
    const timestamp = isStarted ? Math.round(started) : Date.now();
    const title = this.storedTitle(chat);
    const body = { call: id, title, nick: nfc(nick), timestamp };
    this.sendCard(chat, 'call', body);
    this.callBook = new CallBook(id, chat, true, nick);
    this.callBook.noteRoster(state);
  }

  prepareJoinedCall(chat, id) {
    const book = new CallBook(id, chat, false, this.username);
    const live = this.liveCalls.get(id);
    if (live?.chat === chat) book.raise(id, live.count);
    this.callBook = book;
  }

  followCall(session) {
    const book = this.callBook;
    if (!book || book.id !== session.call) return;
    book.follow(session.phase);
    const onRoster = (state) => book.noteRoster(state);
    const onPhase = (phase) => {
      book.follow(phase);
      if (phase !== 'idle') return;
      session.off('state', onPhase);
      session.off('roster', onRoster);
      this.writeCallEnd(book);
    };
    session.on('state', onPhase);
    session.on('roster', onRoster);
  }

  writeCallEnd(book, hasJoined = book.joined) {
    const summary = book.close(hasJoined);
    if (!summary || !book.isHost) return;
    const names = nfc(summary.names.slice(0, MAX_LENGTH));
    const body = { at: summary.ended, peak: summary.peak, names };
    this.sendCard(book.chat, 'end', body, book.id);
  }

  async openCall(chat, endpoint, nick, api = this.api) {
    try {
      const scope = listScope(chat);
      const result = await api.call.start({ chat: scope, endpoint, nick });
      const state = result?.state ?? null;
      const id = state?.call;
      const token = typeof result?.token === 'string' ? result.token : '';
      if (typeof id !== 'string' || id === '') {
        throw fail('call/start');
      }
      return { id, token, state, created: true };
    } catch (error) {
      if (api !== this.api) throw error;
      const id = await existingCall(error, chat, api.call);
      if (!id) throw error;
      return { id, token: '', state: null, created: false };
    }
  }

  async closeCall() {
    this.linkReady = null;
    if (this.callLeaving) await this.callLeaving;
    const session = this.callStage?.session;
    if (!session) return;
    const closing = Promise.withResolvers();
    this.holdLanguage(closing.promise);
    let leaving = null;
    try {
      this.callStage.detach();
      leaving = session.leave().catch((error) => this.report(error));
      this.callLeaving = leaving;
      await leaving;
    } finally {
      if (this.callLeaving === leaving) this.callLeaving = null;
      closing.resolve();
    }
  }

  attachCallEvents() {
    if (this.callBound) return;
    const call = this.api?.call;
    if (!call?.on) return;
    this.callBound = true;
    this.api.direct.on('call', (event) => guestEvent(this, event));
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
      return void this.showNotification(t('call.move.none'));
    }
    openCollection(t('call.move.title'), (body, close) => {
      for (const { deviceId, name } of devices) {
        const label = t('call.move.device', {
          name,
          id: deviceId.slice(0, 6),
        });
        body.append(
          button(label, () => {
            close();
            if (this.callSession !== session) return;
            session.api.call
              .handoff({ call, endpoint, target: deviceId })
              .then(() => this.showNotification(t('call.move.continue')))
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
      title: t('call.move.ask'),
      lines: [t('call.move.leaves')],
      action: t('call.move.action'),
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
    const chat = placeOf(data.chat)?.chat ?? '';
    if (this.isHiddenChat(chat) || this.contactState(chat)) return;
    if (this.groups.isRequest(chat)) return;
    const tab = tabId();
    if (this.callSession?.chat === chat && this.callSession.api !== this.api) {
      crossed(this, chat, data.call).catch((error) => this.callFailed(error));
      return;
    }
    if (this.callOpening?.chat === chat) this.callOpening.incoming = data.call;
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
    if (!book || !isPair(book.chat) || !book.miss(call)) return;
    this.writeCallEnd(book, true);
    this.scheduleRender();
  }

  async answerRing(kind) {
    const { call, chat } = this.ring;
    if (!call || !chat) return;
    requestCallNotifications();
    const camera = kind === 'video';
    await this.startCall(chat, { call, camera });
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
      this.askLeaveCapture((allowed) => {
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

  attachSession(endpoint, call, chat, token, camera, api = this.api) {
    const ice = () => this.deviceActions.iceConfiguration();
    const options = { api, endpoint, call, chat, ice };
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
    if (this.isCalling) return;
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
    const list = await this.api.call.active({ call: session.call });
    if (this.callSession !== session || !Array.isArray(list)) return;
    const found = list.find((item) => item.call === session.call) ?? null;
    const place = placeOf(found?.chat);
    const chat = place?.chat ?? '';
    if (chat) {
      session.chat = chat;
      this.prepareJoinedCall(chat, session.call);
      this.followCall(session);
    }
    const preview = found && { ...found, chat, kind: place?.kind ?? '' };
    this.callStage?.applyPreview(preview);
  }

  async copyCallLink(call) {
    const result = await this.callApi().link({ call });
    const token = typeof result?.token === 'string' ? result.token : '';
    const url = callUrl(call, token);
    await this.writeClipboard(url, t('app.copy.link'));
    return url;
  }

  canJoinCall(chat, call, owner) {
    if (!this.connected || this.userId !== owner) return false;
    if (this.ring.call === call) return this.ring.chat === chat;
    return this.liveCalls.get(call)?.chat === chat;
  }

  mayCall(chat, isLive) {
    if (!this.groups.canCall(chat, isLive)) return false;
    const isOpen = isListed(chat) && !isRostered(chat);
    return isLive || !isOpen || !this.access.isUnserved;
  }

  callFailed(error) {
    if (error?.code !== 'call/forbidden') return void this.report(error);
    this.showNotification(shownError(error), 'warning');
  }

  async startCall(chat, options = {}) {
    if (this.callOpening) return;
    const isLive = Boolean(options.call || this.liveCalls.inChat(chat));
    if (!this.mayCall(chat, isLive)) return;
    if (options.call && options.call === this.callSession?.call) {
      this.callStage.expand();
      return;
    }
    const owner = this.userId;
    this.callOpening = { chat, incoming: '' };
    this.renderCaptureButtons();
    try {
      const left = await this.leaveCapture();
      if (!left) return;
      await this.enterCall(chat, options, owner);
    } finally {
      this.callOpening = false;
      this.renderCaptureButtons();
    }
  }

  async enterCall(chat, options, owner) {
    const { call } = options;
    const ready = await this.ensureIdentity();
    if (!ready) return;
    if (call && !this.canJoinCall(chat, call, owner)) return;
    await this.closeCall();
    await this.bindCalls();
    this.attachCallEvents();
    const endpoint = this.callEndpoint();
    const nick = this.username;
    const remote = isPair(chat)
      ? await this.api.direct.remote({ conversation: chat })
      : false;
    if (this.userId !== owner || !this.connected) return;
    const api = remote && !call ? guestApi(this.api.direct, chat) : this.api;
    let opened;
    if (call) {
      if (!this.canJoinCall(chat, call, owner)) return;
      opened = { id: call, token: '', created: false };
    } else {
      if (remote) this.callOpening.api = api;
      opened = await this.openCall(chat, endpoint, nick, api);
      if (this.userId !== owner || !this.connected) return;
    }
    const given = options.token;
    const hasToken = typeof given === 'string' && given !== '';
    const token = hasToken ? given : opened.token;
    const camera = options.camera !== false;
    this.ring.stop(opened.id);
    this.callToken = token;
    if (opened.created) this.recordCallStart(chat, opened);
    else this.prepareJoinedCall(chat, opened.id);
    const session = this.attachSession(
      endpoint,
      opened.id,
      chat,
      token,
      camera,
      api,
    );
    session.betweenNodes = remote;
    this.followCall(session);
    session.begin();
    if (api !== this.api) {
      guestEvent(this, { name: 'state', data: api.state ?? opened.state });
      if (api.ended) {
        guestEvent(this, { name: 'ended', data: api.ended });
        return;
      }
      const incoming =
        this.callOpening.incoming ||
        (this.ring.chat === chat ? this.ring.call : '');
      if (incoming) await crossed(this, chat, incoming);
    } else if (opened.state) {
      this.callStage.onCallState(opened.state);
    }
    if (call && nick) await this.callStage.join();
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
    const nick = nfc(this.username);
    const body = { call, nick, timestamp: Math.round(timestamp) };
    const card = this.sendCard(chat, 'recording', body).then((opId) => {
      if (opId) this.rememberRecordingCard(opId, id);
      return opId;
    });
    this.recordingCards.set(id, card);
    this.holdLanguage(card);
    if (typeof stopped === 'number') this.endRecordingCard(id, chat, stopped);
    this.refreshRecordings();
  }

  rememberRecordingCard(card, local) {
    if (!this.userId) return;
    const cards = this.recordingCardsOf();
    cards[card] = local;
    writeJson(preferencesFor(this.userId), RECORDING_CARDS_KEY, cards);
  }

  endRecordingCard(id, chat, stopped) {
    const cards = this.recordingCardsOf();
    const stored = Object.keys(cards).find((card) => cards[card] === id);
    const card = this.recordingCards.get(id) ?? Promise.resolve(stored);
    this.recordingCards.delete(id);
    const body = { at: Math.round(stopped) };
    const ended = card
      .then((opId) => opId && this.sendCard(chat, 'end', body, opId))
      .catch((error) => this.report(error));
    this.holdLanguage(ended);
  }

  recordRecordingStop({ id, chat, stopped }) {
    this.endRecordingCard(id, chat, stopped);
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
    this.showNotification(t('shell.conflicts', { count }), 'warning');
  }

  showNotification(message, type = 'info', region = null) {
    this.toast.show(message, type, this.config.notificationTimeout, region);
  }
}

const logger = document.querySelector('xxii-settings-about');
const options = { logger, units: UNITS };
const app = new ChatApplication(options);

export { app };
