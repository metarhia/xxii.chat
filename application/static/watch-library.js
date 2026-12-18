import { button, element } from './view.js';
import { timeText } from './recording-files.js';
import { openCollection } from './collection-dialog.js';
import { filteredCollection } from './collections-screen.js';
import { createIcon } from './icons.js';
import { LATER_NAME as LATER, listIdOf } from './personal-merge.js';
import { askConfirm } from './confirm-dialog.js';
import { parseLink, parseChatUrl } from './file-links.js';
import { posterOf } from './file-viewer.js';

const HISTORY = 'video-history';
const PLAYLISTS = 'video-playlists';
const ITEMS = 'playlist-items';
const MAX_LISTS = 30;
const MAX_ENTRIES = 100;
const MAX_POSTERS = 4;

const WATCH_HREF = /^\/watch\.html[?#][\x21-\x7e]{1,1000}$/;

const videoOf = (vid, href, name, duration) => {
  const item = { vid, href, name };
  if (Number.isFinite(duration) && duration > 0) item.duration = duration;
  return item;
};

const hrefOf = ({ pathname, search, hash }) => {
  const query = new URLSearchParams(search);
  query.delete('t');
  const text = query.toString();
  return `${pathname}${text ? `?${text}` : ''}${hash}`;
};

const atTime = (href, time) => {
  const url = new URL(href, location.origin);
  if (time > 0) url.searchParams.set('t', String(time));
  else url.searchParams.delete('t');
  return url.href;
};

const playlists = (hub) =>
  new Map(hub.read(PLAYLISTS).map((list) => [list.name, list]));

const entriesOf = (hub, name) => playlists(hub).get(name)?.entries ?? [];

const write = (hub, category, action) => {
  if (hub.mode() !== 'replica') {
    throw new Error('Your watch library is unavailable.');
  }
  return hub.act(category, action);
};

const historyOf = async (hub, vid) => {
  const value = await hub.find(HISTORY, vid);
  return value?.p?.gone === false ? value.p : null;
};

const rememberPosition = async (hub, video, time, duration) => {
  const position = Math.max(0, time);
  const margin = Math.min(2, duration * 0.02);
  const done = Number.isFinite(duration) && position >= duration - margin;
  if (position < 1 && !done) return;
  if (done) {
    const watched = await historyOf(hub, video.vid);
    if (watched === null) return;
  }
  const item = { ...video, time: position };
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
  const entry = entries.find(({ vid }) => item.vid === vid);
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

const addToPlaylist = (hub, item, saved) => {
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
        if (lists.has(label) && inList(hub, label, item.vid)) {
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

const pendingPosters = [];
let loading = 0;

const queuePoster = async (show) => {
  pendingPosters.push(show);
  if (loading >= MAX_POSTERS) return;
  loading++;
  while (pendingPosters.length) {
    const next = pendingPosters.shift();
    await next().catch(() => {});
  }
  loading--;
};

const showPoster = async (thumbnail, item, files, current) => {
  const active = () => thumbnail.isConnected && current();
  if (!active()) return;
  const { hash, search } = new URL(item.href, location.origin);
  const page = parseLink(hash) ?? parseChatUrl(search);
  if (!page?.details || page.blob !== item.vid) return;
  const bytes = await posterOf(page, files);
  if (!bytes || !active()) return;
  const image = element('img');
  image.alt = '';
  image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  try {
    await image.decode();
    if (active()) thumbnail.replaceChildren(image);
  } finally {
    URL.revokeObjectURL(image.src);
  }
};

const renderWatchLibrary = (hub, body, mode, files) => {
  const status = element('p', 'collection-status');
  status.setAttribute('role', 'status');
  const actions = element('div', 'collection-toolbar collections-playlists');
  const playlist = element('select');
  playlist.setAttribute('aria-label', 'Playlist');
  let current = LATER;
  let paint = () => {};
  const scope = hub.scope();
  const posters = new WeakMap();
  const visible = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      visible.unobserve(target);
      queuePoster(posters.get(target));
    }
  });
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
    visible.disconnect();
    const account = hub.scope();
    const currentScope = () => hub.scope() === account;
    const history = hub.read(HISTORY);
    const watched = new Map(history.map((item) => [item.vid, item]));
    const items =
      mode === 'Continue Watching'
        ? history
        : entriesOf(hub, current).map(({ video }) => video);
    return items.flatMap((item, index) => {
      const { vid, href, name } = item;
      if (!WATCH_HREF.test(href ?? '')) return [];
      const { time, duration = item.duration } = watched.get(vid) ?? item;
      const resume = Number.isFinite(time) ? timeText(time * 1000) : '';
      const text = resume ? `${name} · Resume at ${resume}` : name;
      const row = element('li', 'collection-video');
      const link = element('a', 'collection-video-link');
      link.href = atTime(href, time);
      const thumbnail = element('span', 'collection-video-thumbnail');
      thumbnail.setAttribute('aria-hidden', 'true');
      thumbnail.append(createIcon('play'));
      posters.set(thumbnail, () =>
        showPoster(thumbnail, item, files, currentScope),
      );
      visible.observe(thumbnail);
      const caption = element('span', 'collection-video-caption');
      const title = element('span', 'collection-entry-title', name);
      title.title = name;
      caption.append(title);
      if (resume) {
        const position = `Resume at ${resume}`;
        caption.append(element('span', 'collection-entry-meta', position));
        if (duration > 0) {
          const progress = element('progress');
          progress.max = duration * 1000;
          progress.value = time * 1000;
          progress.setAttribute('aria-label', 'Watch progress');
          caption.append(progress);
        }
      }
      link.append(thumbnail, caption);
      const move = (offset) =>
        safely(async () => {
          const list = playlists(hub).get(current);
          if (!list) return;
          const from = list.entries.findIndex((entry) => entry.vid === vid);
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
  const stop = hub.subscribe(HISTORY, refresh);
  const lists = mode === 'Playlists' ? hub.subscribe(PLAYLISTS, refresh) : null;
  return () => {
    visible.disconnect();
    stop();
    lists?.();
  };
};

export {
  LATER,
  videoOf,
  hrefOf,
  atTime,
  historyOf,
  rememberPosition,
  inList,
  toggleVideo,
  addToPlaylist,
  renderWatchLibrary,
};
