import { button, element } from './view.js';
import { readShare, shareUrlOf, cachedVideoDetails } from './video-pieces.js';
import './video-preview.js';
import { timeText } from './recording-files.js';
import { openCollection } from './collection-dialog.js';
import { filteredCollection } from './collections-screen.js';
import { createIcon } from './icons.js';
import { LATER_NAME as LATER, listIdOf } from './personal-merge.js';
import { askConfirm } from './confirm-dialog.js';

const HISTORY = 'video-history';
const PLAYLISTS = 'video-playlists';
const ITEMS = 'playlist-items';
const MAX_LISTS = 30;
const MAX_ENTRIES = 100;

const videoOf = (share, name) => ({
  room: share.room,
  id: share.id,
  name,
});

const playlists = (hub) =>
  new Map(hub.read(PLAYLISTS).map((list) => [list.name, list]));

const entriesOf = (hub, name) => playlists(hub).get(name)?.entries ?? [];

const write = (hub, category, action) => {
  if (hub.mode() !== 'replica') {
    throw new Error('Your watch library is unavailable.');
  }
  return hub.act(category, action);
};

const historyOf = (hub, share) =>
  hub.read(HISTORY).find(({ id }) => id === share.id);

const rememberPosition = async (hub, share, name, time, duration) => {
  const position = Math.max(0, time);
  const margin = Math.min(2, duration * 0.02);
  const done = Number.isFinite(duration) && position >= duration - margin;
  if (position < 1 && !done) return;
  if (done && !historyOf(hub, share)) return;
  const item = { ...videoOf(share, name), time: position };
  await write(hub, HISTORY, { type: done ? 'forget' : 'progress', item });
};

const namedList = (name, lists) => {
  const label = name.trim().slice(0, 70);
  if (!label) throw new Error('Enter a playlist name.');
  if (lists.has(label)) throw new Error('This playlist already exists.');
  if (lists.size >= MAX_LISTS) {
    throw new Error('You can have up to 30 playlists.');
  }
  return label;
};

const inList = (hub, name, id) =>
  entriesOf(hub, name).some(({ vid }) => vid === id);

const toggleVideo = async (hub, name, item) => {
  const list = playlists(hub).get(name);
  const id = list?.id ?? listIdOf(name);
  const entries = list?.entries ?? [];
  const entry = entries.find(({ vid }) => item.id === vid);
  if (entry) {
    await write(hub, ITEMS, { type: 'remove', list: id, id: entry.id });
    return false;
  }
  if (entries.length >= MAX_ENTRIES) throw new Error('This playlist is full.');
  if (!list && name !== LATER) {
    const scope = hub.scope();
    await write(hub, PLAYLISTS, { type: 'create', name, id });
    if (hub.scope() !== scope) throw new Error('Your account changed.');
  }
  await write(hub, ITEMS, { type: 'add', list: id, video: item });
  return true;
};

const addToPlaylist = (hub, share, name, saved) => {
  const item = videoOf(share, name);
  const scope = hub.scope();
  openCollection('Add to playlist', (body, close) => {
    const select = element('select');
    select.setAttribute('aria-label', 'Playlist');
    for (const name of playlists(hub).keys()) {
      select.append(element('option', '', name));
    }
    const input = element('input');
    input.placeholder = 'New playlist name';
    input.setAttribute('aria-label', input.placeholder);
    input.maxLength = 70;
    const status = element('p', 'muted');
    status.setAttribute('role', 'status');
    const add = button('Save to playlist', async () => {
      add.disabled = true;
      try {
        if (hub.scope() !== scope) throw new Error('Your account changed.');
        const lists = playlists(hub);
        const label = input.value.trim()
          ? namedList(input.value, lists)
          : select.value;
        if (lists.has(label) && inList(hub, label, item.id)) {
          throw new Error('This video is already in that playlist.');
        }
        await toggleVideo(hub, label, item);
        close();
        saved(label);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        add.disabled = false;
      }
    });
    body.append(select, input, status, add);
  });
};

const renderWatchLibrary = (hub, body, mode) => {
  const status = element('p', 'collection-status');
  status.setAttribute('role', 'status');
  const actions = element('div', 'collection-toolbar collections-playlists');
  const playlist = element('select');
  playlist.setAttribute('aria-label', 'Playlist');
  let current = LATER;
  let paint = () => {};
  const scope = hub.scope();
  const details = new Map();
  const refresh = () => {
    if (mode === 'Playlists') {
      playlist.replaceChildren(
        ...[...playlists(hub).keys()].map((name) =>
          element('option', '', name),
        ),
      );
      playlist.value = current;
    }
    paint();
  };
  const safely = async (run) => {
    try {
      if (scope && hub.scope() !== scope) {
        throw new Error('Your account changed.');
      }
      await run();
      status.textContent = '';
      refresh();
    } catch (error) {
      status.textContent = error.message;
    }
  };
  const rows = () => {
    const items =
      mode === 'Continue Watching'
        ? hub.read(HISTORY)
        : entriesOf(hub, current).map(({ video }) => video);
    return items.flatMap((item, index) => {
      const { room, id, name, time } = item;
      const share = `${room}.${id}`;
      if (!readShare(`#${share}`)) return [];
      const resume = Number.isFinite(time) ? timeText(time * 1000) : '';
      const text = resume ? `${name} · Resume at ${resume}` : name;
      const row = element('li', 'collection-video');
      const link = element('a', 'collection-video-link');
      link.href = shareUrlOf(room, id, { time });
      const thumbnail = element('span', 'collection-video-thumbnail');
      thumbnail.setAttribute('aria-hidden', 'true');
      thumbnail.append(createIcon('play'));
      const caption = element('span', 'collection-video-caption');
      const title = element('span', 'collection-entry-title', name);
      title.title = name;
      caption.append(title);
      if (resume) {
        const position = `Resume at ${resume}`;
        caption.append(element('span', 'collection-entry-meta', position));
      }
      link.append(thumbnail, caption);
      if (!details.has(share)) {
        details.set(
          share,
          cachedVideoDetails(id, room).catch(() => null),
        );
      }
      details.get(share).then((details) => {
        if (!thumbnail.isConnected || (scope && hub.scope() !== scope)) return;
        if (details?.poster) {
          const preview = element('xxii-video-preview');
          preview.dataset.share = share;
          preview.dataset.offline = '';
          preview.append(...thumbnail.childNodes);
          thumbnail.replaceChildren(preview);
        }
        if (resume && details?.duration > 0) {
          const progress = element('progress');
          progress.max = details.duration;
          progress.value = time * 1000;
          progress.setAttribute('aria-label', 'Watch progress');
          caption.append(progress);
        }
      });
      const move = (offset) =>
        safely(async () => {
          const list = playlists(hub).get(current);
          if (!list) return;
          const from = list.entries.findIndex(({ vid }) => vid === id);
          const to = from + offset;
          if (from < 0 || to < 0 || to >= list.entries.length) return;
          await write(hub, ITEMS, {
            type: 'move',
            list: list.id,
            id: list.entries[from].id,
            index: to,
          });
        });
      const remove = button('Remove', () =>
        safely(async () => {
          if (mode !== 'Continue Watching') {
            await toggleVideo(hub, current, item);
          } else {
            await write(hub, HISTORY, { type: 'forget', item });
          }
        }),
      );
      const tools = element('div', 'collection-video-actions');
      row.append(link, tools);
      if (mode === 'Playlists') {
        const up = button('↑', () => move(-1));
        const down = button('↓', () => move(1));
        up.setAttribute('aria-label', 'Move video up');
        down.setAttribute('aria-label', 'Move video down');
        up.disabled = index === 0;
        down.disabled = index === items.length - 1;
        tools.append(up, down);
      }
      tools.append(remove);
      return [{ text, row }];
    });
  };
  if (mode === 'Playlists') body.append(actions);
  body.append(status);
  const empty =
    mode === 'Continue Watching'
      ? 'No videos in progress.'
      : 'No videos in this playlist.';
  paint = filteredCollection(body, { Videos: rows }, empty, true);
  if (mode === 'Playlists') {
    const input = element('input');
    input.placeholder = 'New playlist name';
    input.setAttribute('aria-label', input.placeholder);
    input.maxLength = 70;
    const remove = button('Delete playlist', async () => {
      if (current === LATER) return;
      const allowed = await askConfirm({
        title: `Delete the playlist “${current}”?`,
        lines: [],
        action: 'delete',
      });
      if (!allowed) return;
      await safely(async () => {
        const list = playlists(hub).get(current);
        if (!list) return;
        await write(hub, PLAYLISTS, { type: 'delete', id: list.id });
        current = LATER;
        remove.disabled = true;
      });
    });
    playlist.onchange = () => {
      current = playlist.value;
      remove.disabled = current === LATER;
      paint();
    };
    remove.disabled = true;
    const create = button('Create', () =>
      safely(async () => {
        const label = namedList(input.value, playlists(hub));
        await write(hub, PLAYLISTS, { type: 'create', name: label });
        current = label;
        input.value = '';
        remove.disabled = false;
      }),
    );
    actions.append(playlist, remove, input, create);
  }
  refresh();
  const category = mode === 'Continue Watching' ? HISTORY : PLAYLISTS;
  return hub.subscribe(category, refresh);
};

export {
  LATER,
  videoOf,
  historyOf,
  rememberPosition,
  inList,
  toggleVideo,
  addToPlaylist,
  renderWatchLibrary,
};
