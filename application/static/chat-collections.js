import { userName } from './names.js';
import { isDeleted, threadsOf, attachmentsOf } from './chat.js';
import { ChatWindow, watchUrlOf } from './chat-window.js';
import { rootOf, threadOf } from './replies.js';
import { isImage } from './files.js';
import { plainOf } from './markdown.js';
import { markdownLinks } from './markdown.js';
import { t } from './locale.js';
import { formatSize, button, element } from './view.js';
import { filteredCollection } from './collections-screen.js';
import { bindSendKey } from './chat-composer.js';
import { resizeInput } from './view.js';
import { saved, followed } from './collections-store.js';
import {
  readSaved,
  writeSaved,
  readFollowed,
  writeFollowed,
} from './collections-store.js';
import {
  isBlocked,
  setBlocked,
  connectCollections,
} from './collections-store.js';

const rowOf = (primary, ...actions) => {
  const row = element('li', 'collection-row');
  row.append(primary, ...actions);
  return row;
};

const linkOf = (text, href) => {
  const link = element('a', 'link-btn', text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noreferrer';
  return link;
};

const entryOf = (title, details, open) => {
  const entry = button('', open);
  entry.className = 'collection-entry';
  entry.append(element('span', 'collection-entry-title', title));
  entry.append(element('span', 'collection-entry-meta', details));
  return entry;
};

const descriptionOf = (record, files = []) =>
  record.title ||
  plainOf(record.content || '')
    .trim()
    .slice(0, 240) ||
  files.map(({ name }) => name).join(', ') ||
  t('chat.saved.message');

const mediaOf = ({ mime }) => isImage(mime) || /^(video|audio)\//.test(mime);

const MEDIA_PAGES = 3;

const listFiles = async (api, scope) => {
  const items = [];
  let before;
  for (let page = 0; page < MEDIA_PAGES; page++) {
    const found = await api.files({ chat: scope, before, limit: 100 });
    items.push(...found.items);
    if (found.next === 0) break;
    before = found.next;
  }
  return ChatWindow.of(scope, items);
};

const linksOf = (content) => {
  const urls = new Map();
  for (const value of markdownLinks(content ?? '')) {
    try {
      const url = new URL(value);
      if (['http:', 'https:'].includes(url.protocol)) urls.set(url.href, url);
    } catch {
      continue;
    }
  }
  return [...urls.values()];
};

const pagedList = (body, render, list, report) => {
  const more = button(t('chat.saved.more'));
  const update = () => {
    more.hidden = !list.hasMore();
    render();
  };
  more.onclick = () => {
    more.disabled = true;
    list
      .more()
      .catch(report)
      .then(() => {
        more.disabled = false;
        update();
      });
  };
  body.append(more);
  update();
  return list.watch(update);
};

const isSaved = (chat, id) => saved.has(`${chat}/${id}`);

const saveRecord = async (chat, record, files) => {
  const { id, nick } = record;
  const key = `${chat}/${id}`;
  const exists = await saved.find(key);
  const item = exists
    ? null
    : { chat, id, nick, text: descriptionOf(record, files) };
  if (!writeSaved(key, item)) {
    const error = new Error(t('error.chat.saved'));
    error.code = 'error.chat.saved';
    throw error;
  }
  return !exists;
};

class ChatCollections {
  constructor(app) {
    this.app = app;
  }

  openSaved() {
    const { app } = this;
    app.openCollectionView('saved', t('chat.saved.title'), (body, footer) => {
      let render = () => {};
      const editor = element('form', 'composer');
      const note = element('textarea');
      note.placeholder = t('chat.saved.note');
      note.setAttribute('aria-label', note.placeholder);
      note.maxLength = 4096;
      note.rows = 1;
      note.enterKeyHint = 'send';
      note.oninput = () => resizeInput(note);
      let noteKey = '';
      const status = element('p', 'collection-status');
      status.setAttribute('role', 'status');
      const add = element('button', 'send', t('chat.saved.save'));
      add.type = 'submit';
      const cancel = button(t('chat.saved.cancel'));
      const reset = () => {
        noteKey = '';
        note.value = '';
        note.style.height = '';
        add.textContent = t('chat.saved.save');
        cancel.hidden = true;
        status.textContent = '';
      };
      const save = (event) => {
        event.preventDefault();
        const text = note.value.trim();
        if (!text) return void note.focus();
        const key = noteKey || `note-${crypto.randomUUID()}`;
        if (!writeSaved(key, { text })) {
          status.textContent = t('chat.saved.failed');
          return;
        }
        reset();
        render();
        note.focus();
      };
      editor.onsubmit = save;
      bindSendKey(
        note,
        ({ shiftKey }) => !shiftKey,
        () => {
          editor.requestSubmit();
        },
      );
      cancel.onclick = () => {
        reset();
        note.focus();
      };
      cancel.hidden = true;
      const bar = element('div', 'composer-bar');
      const tools = element('div', 'composer-tools');
      tools.append(cancel, status);
      bar.append(tools, add);
      const rows = () =>
        [...readSaved()].map(([key, item]) => {
          const { chat, id, text, nick } = item;
          const details = chat
            ? [userName(nick), app.chatName(chat)].filter(Boolean).join(' · ')
            : t('chat.saved.private');
          const edit = () => {
            note.value = text;
            noteKey = key;
            resizeInput(note);
            note.focus();
            add.textContent = t('chat.saved.update');
            cancel.hidden = false;
          };
          const open = entryOf(text, details, () => {
            if (chat) app.openLink({ chat, message: id });
            else edit();
          });
          const remove = button(t('chat.saved.remove'), () => {
            if (!writeSaved(key, null)) {
              status.textContent = t('chat.saved.removeFailed');
              return;
            }
            if (noteKey === key) reset();
            render();
          });
          return { text: `${text} ${details}`, row: rowOf(open, remove) };
        });
      editor.append(note, bar);
      footer.append(editor);
      render = filteredCollection(
        body,
        { [t('chat.saved.group')]: rows },
        t('chat.saved.empty'),
      );
      const report = (error) => app.report(error);
      return pagedList(body, () => render(), saved, report);
    });
  }

  async openMedia() {
    const { app } = this;
    const { chat } = app;
    const view = app.currentView();
    const scope = app.scopeOf(chat);
    const listed = scope
      ? await listFiles(app.api.chat, scope).catch((error) => {
          app.report(error);
          return null;
        })
      : null;
    if (chat !== app.chat) return;
    const records = listed ?? view.replica;
    const attachments = records ? attachmentsOf(records, chat) : new Map();
    const entries = [...view.records.values()].filter(
      (item) => !isDeleted(item),
    );
    entries.sort((a, b) => b.timestamp - a.timestamp);
    const withFiles = Array.from(attachments.keys(), (id) => ({
      id,
      ...records.get(id),
    }));
    withFiles.sort((a, b) => b.timestamp - a.timestamp);
    app.openCollectionView('media', t('chat.mediaList.title'), (body) => {
      const origin = (id) =>
        button(t('chat.mediaList.go'), () => {
          app.openLink({ chat, message: id });
        });
      const files = (media) =>
        withFiles.flatMap(({ id }) =>
          (attachments.get(id) ?? [])
            .filter((file) => mediaOf(file) === media)
            .map((file) => {
              const text = t('chat.mediaList.file', {
                name: file.name,
                size: formatSize(file.size),
              });
              const href = watchUrlOf(file);
              const open = href
                ? linkOf(text, href)
                : button(text, () => app.saveFile(file));
              return { text, row: rowOf(open, origin(id)) };
            }),
        );
      const sharedLinks = () =>
        entries.flatMap(({ id, content }) => {
          const urls = linksOf(content);
          return urls.map(({ href }) => {
            const link = linkOf(href, href);
            return { text: href, row: rowOf(link, origin(id)) };
          });
        });
      const groups = {
        [t('chat.mediaList.media')]: () => files(true),
        [t('chat.mediaList.files')]: () => files(false),
        [t('chat.mediaList.links')]: sharedLinks,
      };
      filteredCollection(body, groups, t('chat.mediaList.empty'));
    });
  }

  threadRoot(chat, id) {
    const view = threadsOf(this.app.loadedWindow(chat), chat);
    return rootOf(view.records, id);
  }

  isFollowing(chat, id) {
    const root = this.threadRoot(chat, id);
    return followed.has(`${chat}/${root}`);
  }

  async follow(chat, id) {
    const root = this.threadRoot(chat, id);
    const key = `${chat}/${root}`;
    const existed = await followed.find(key);
    if (!writeFollowed(key, existed ? null : Date.now())) {
      const error = new Error(t('error.chat.followed'));
      error.code = 'error.chat.followed';
      throw error;
    }
    return !existed;
  }

  openFollowed() {
    const { app } = this;
    app.openCollectionView('followed', t('chat.followed.title'), (body) => {
      let render = () => {};
      const report = (error) => app.report(error);
      const unfollow = (chat, id) => {
        this.follow(chat, id)
          .then(() => render())
          .catch(report);
      };
      const rows = () => {
        const views = new Map();
        return [...readFollowed()].flatMap(([key, at]) => {
          const [chat, id] = key.split('/');
          if (app.isHiddenChat(chat)) return [];
          const view =
            views.get(chat) ?? threadsOf(app.loadedWindow(chat), chat);
          views.set(chat, view);
          const root = view.records.get(id);
          if (!root) {
            const label = app.chatName(chat);
            const open = entryOf(t('chat.followed.thread'), label, () => {
              app.openLink({ chat, message: id });
            });
            const remove = button(t('chat.followed.unfollow'), () =>
              unfollow(chat, id),
            );
            return [
              {
                text: t('chat.followed.search', { name: label }),
                row: rowOf(open, remove),
              },
            ];
          }
          const unread = threadOf(view.replies, id).filter(
            (reply) => reply.timestamp > at && !isDeleted(reply),
          );
          const text = descriptionOf(root);
          const details = [userName(root.nick), app.chatName(chat)];
          if (unread.length) {
            details.push(t('chat.followed.new', { count: unread.length }));
          }
          const label = details.filter(Boolean).join(' · ');
          const message = unread[0]?.id ?? id;
          const latest = unread.at(-1)?.timestamp ?? at;
          const open = entryOf(text, label, () => {
            writeFollowed(key, latest);
            app.openLink({ chat, message });
          });
          const remove = button(t('chat.followed.unfollow'), () =>
            unfollow(chat, id),
          );
          return [{ text: `${text} ${label}`, row: rowOf(open, remove) }];
        });
      };
      render = filteredCollection(
        body,
        { [t('chat.followed.group')]: rows },
        t('chat.followed.empty'),
      );
      return pagedList(body, () => render(), followed, report);
    });
  }
}

export { ChatCollections, linksOf, isSaved, saveRecord };
export { isBlocked, setBlocked, connectCollections };
