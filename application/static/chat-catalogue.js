import { channelName } from './names.js';
import { t } from './locale.js';
import { button, element } from './view.js';

const PAGE = 32;
const EMPTY = 'chat.catalogue.empty';
const FAILED = 'chat.catalogue.failed';
const ERRORS = {
  'auth/required': 'chat.catalogue.auth',
  'sync/offline': 'chat.catalogue.offline',
};

const nameOf = ({ shown, about }) => {
  const fallback =
    shown === 'feed' ? 'chat.catalogue.feed' : 'chat.catalogue.chat';
  const name = about?.name || t(fallback);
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
  const refresh = button(t('chat.catalogue.refresh'), () => browse(null));
  const more = button(t('chat.catalogue.next'), () => browse(cursor));
  const first = button(t('chat.catalogue.first'), () => found());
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
    const action = on
      ? t('chat.catalogue.unfollow')
      : t('chat.catalogue.follow');
    const toggle = button(action, () => {
      choices.set(chat, !on);
      follow(item, !on);
      render();
    });
    toggle.setAttribute(
      'aria-label',
      t('chat.catalogue.followAria', { action, name }),
    );
    toggle.setAttribute('aria-pressed', String(on));
    row.append(toggle);
    if (isAdmin()) {
      const remove = button(t('chat.catalogue.hide'), () => drop(item));
      remove.setAttribute('aria-label', t('chat.catalogue.hideAria', { name }));
      remove.disabled = busy;
      row.append(remove);
    }
    return row;
  };

  function render() {
    if (!body.contains(status)) return;
    list.replaceChildren(...items.map(rowOf));
    const isEmpty = items.length === 0 && cursor === null && !busy;
    if (isEmpty && !status.textContent) status.textContent = t(EMPTY);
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
      status.textContent = t(ERRORS[error?.code] ?? FAILED);
    } finally {
      busy = false;
      render();
    }
  };

  function browse(after) {
    return run(t('chat.catalogue.loading'), async () => {
      const args = after === null ? { limit: PAGE } : { after, limit: PAGE };
      const page = await load(args);
      items = after === null ? page.items : items.concat(page.items);
      cursor = page.next;
    });
  }

  function drop(item) {
    return run(t('chat.catalogue.hiding'), async () => {
      await hide(item.chat);
      items = items.filter(({ chat }) => chat !== item.chat);
    });
  }

  browse(null);
};

export { renderCatalogue };
