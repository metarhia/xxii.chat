import { channelName } from './names.js';
import { button, element } from './view.js';

const PAGE = 32;
const EMPTY = 'No chat is listed on this node yet.';
const FAILED = 'Could not load the catalogue. Try again later.';
const ERRORS = {
  'auth/required': 'Sign in to the node to see its catalogue.',
  'sync/offline': 'Connect to the node to see its catalogue.',
};

const nameOf = ({ shown, about }) => {
  const name = about?.name || (shown === 'feed' ? 'Feed' : 'Chat');
  return channelName({ entity: shown, name });
};

const renderCatalogue = (body, options) => {
  const { load, open, isFollowing, follow, isAdmin, hide, found } = options;
  const choices = new Map();
  let items = [];
  let cursor = null;
  let busy = false;
  const status = element('p', 'collection-status');
  status.setAttribute('role', 'status');
  const list = element('ul', 'collection-list');
  list.dataset.catalogue = '';
  const tools = element('div', 'collection-toolbar');
  const refresh = button('Refresh', () => browse(null));
  const more = button('Next page', () => browse(cursor));
  const first = button('Found the first chat', () => found());
  tools.append(refresh, more, first);
  body.append(tools, status, list);

  const isFollowed = (chat) => choices.get(chat) ?? isFollowing(chat);

  const rowOf = (item) => {
    const { chat } = item;
    const name = nameOf(item);
    const row = element('li', 'collection-row');
    const details = element('div', 'collection-entry');
    details.append(button(name, () => open(chat)));
    const description = item.about?.description ?? '';
    if (description) {
      details.append(element('span', 'collection-entry-meta', description));
    }
    row.append(details);
    const on = isFollowed(chat);
    const toggle = button(on ? 'Stop following' : 'Follow', () => {
      choices.set(chat, !on);
      follow(item, !on);
      render();
    });
    toggle.setAttribute('aria-label', `${toggle.textContent} · ${name}`);
    toggle.setAttribute('aria-pressed', String(on));
    row.append(toggle);
    if (isAdmin()) {
      const remove = button('Hide from the catalogue', () => drop(item));
      remove.setAttribute('aria-label', `Hide ${name} from the catalogue`);
      remove.disabled = busy;
      row.append(remove);
    }
    return row;
  };

  function render() {
    if (!body.contains(status)) return;
    list.replaceChildren(...items.map(rowOf));
    const isEmpty = items.length === 0 && cursor === null && !busy;
    if (isEmpty && !status.textContent) status.textContent = EMPTY;
    first.hidden = !isEmpty || !isAdmin();
    more.hidden = cursor === null;
    more.disabled = busy;
    refresh.disabled = busy;
    list.setAttribute('aria-busy', String(busy));
  }

  const run = async (message, task) => {
    if (busy) return;
    status.textContent = message;
    busy = true;
    render();
    try {
      await task();
      status.textContent = '';
    } catch (error) {
      status.textContent = ERRORS[error?.code] ?? FAILED;
    } finally {
      busy = false;
      render();
    }
  };

  function browse(after) {
    return run('Loading the catalogue', async () => {
      const args = after === null ? { limit: PAGE } : { after, limit: PAGE };
      const page = await load(args);
      items = after === null ? page.items : items.concat(page.items);
      cursor = page.next;
    });
  }

  function drop(item) {
    return run('Hiding', async () => {
      await hide(item.chat);
      items = items.filter(({ chat }) => chat !== item.chat);
    });
  }

  browse(null);
};

export { renderCatalogue };
