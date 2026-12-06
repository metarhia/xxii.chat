import { channelName } from './names.js';
import { scopeOf } from './hosted-service.js';
import { button, element } from './view.js';

const LABELS = {
  available: 'Available on this node',
  selected: 'Selected on this device',
  unavailable: 'Unavailable on this node',
  pending: 'Waiting for node confirmation',
  cached: 'Cached on this device',
};

const ERRORS = {
  'auth/required': 'Sign in to the node to browse its catalogue.',
  'hosting/changed':
    'The connection or account changed. Refresh and try again.',
  'hosting/busy': 'The node is updating the catalogue. Try again.',
  'hosting/limit': 'This device has reached its selection limit.',
  'hosting/offline': 'Connect to this device’s node to view its catalogue.',
  'hosting/pending':
    'Sync the pending edits first, then stop syncing this resource.',
  'hosting/preferences': 'Could not read this device’s saved selections.',
  'hosting/response': 'The node returned an invalid response.',
  'hosting/unavailable':
    'The node does not host this resource or your account cannot access it.',
  'hosting/unsupported': 'This node does not provide a hosted catalogue.',
};

const codeOf = (error) =>
  typeof error?.code === 'string' ? error.code : error?.message;

const renderHostedCatalogue = (body, entity, options) => {
  const { load, cached, open, copy, focusId } = options;
  const status = element('p', 'collection-status');
  status.setAttribute('role', 'status');
  const list = element('ul', 'collection-list');
  list.dataset.hostedCatalogue = '';
  const tools = element('div', 'collection-toolbar');
  let cursor = null;
  const refresh = button('Refresh', () => browse(null));
  const more = button('Next page', () => browse(cursor));
  tools.append(refresh, more);
  body.append(tools, status, list);

  let api = null;
  let state = null;
  let entries = [];
  let busy = false;
  const unavailable = new Set();

  const isOpen = () => body.contains(status);

  const copyRequest = ({ id }) =>
    copy(
      `Please host ${entity} ${id} on this node if its policy allows it.`,
      'Hosting request copied',
    );

  const render = () => {
    if (!isOpen()) return;
    const local = new Map(cached().map((resource) => [resource.id, resource]));
    const resources = new Map(entries.map((entry) => [entry.scope, entry]));
    const preferences = state?.resources ?? [];
    for (const preference of preferences) {
      if (preference.entity !== entity) continue;
      const entry = resources.get(preference.scope);
      resources.set(preference.scope, { ...entry, ...preference, saved: true });
    }
    const localPage = Array.from(local.values()).slice(0, 32);
    if (local.has(focusId) && !localPage.some(({ id }) => id === focusId)) {
      localPage.unshift(local.get(focusId));
    }
    for (const entry of localPage) {
      const scope = scopeOf(entity, entry.id);
      if (scope && !resources.has(scope)) {
        resources.set(scope, { ...entry, scope, state: 'cached' });
      }
    }
    const focus = body.ownerDocument.activeElement?.dataset?.hosted;
    const rows = Array.from(resources.values(), (resource) => {
      const { id, scope } = resource;
      const cached = local.get(id);
      const kind = unavailable.has(scope) ? 'unavailable' : resource.state;
      const row = element('li', 'collection-row');
      const details = element('div', 'collection-entry');
      const name = channelName({
        entity,
        name: resource.name || cached?.name || id,
      });
      const title = cached
        ? button(name, () => open(id))
        : element('span', 'collection-entry-title', name);
      const ready = state?.connection === 'ready';
      const subtitle =
        kind === 'cached' && ready
          ? 'Cached on this device · sync is off'
          : LABELS[kind];
      const label = element('span', 'collection-entry-meta', subtitle);
      details.append(title, label);
      if (resource.description) {
        details.append(
          element('span', 'collection-entry-meta', resource.description),
        );
      }
      row.append(details);
      const addAction = (text, action, suffix) => {
        const control = button(text, action);
        control.dataset.hosted = `${scope}/${suffix}`;
        control.setAttribute('aria-label', `${text} · ${name}`);
        control.disabled = busy;
        row.append(control);
      };
      if (resource.saved) {
        const text = kind === 'selected' ? 'Stop syncing' : 'Remove selection';
        addAction(text, () => select(scope, false), 'stop');
      } else if (
        api &&
        state?.connection === 'ready' &&
        (kind === 'available' || kind === 'cached')
      ) {
        addAction(
          kind === 'cached' ? 'Sync if hosted' : 'Sync on this device',
          () => select(scope, true),
          'sync',
        );
      }
      if (kind === 'unavailable') {
        addAction('Copy hosting request', () => copyRequest(resource), 'copy');
      }
      return row;
    });
    list.replaceChildren(...rows);
    if (focus) {
      const next = Array.from(list.querySelectorAll('[data-hosted]')).find(
        (node) => node.dataset.hosted === focus && !node.disabled,
      );
      next?.focus();
    }
    if (rows.length === 0 && !status.textContent) {
      status.textContent =
        entity === 'chat' ? 'No available chats.' : 'No available feeds.';
    }
    more.hidden = cursor === null;
    more.disabled = busy;
    refresh.disabled = busy;
    list.setAttribute('aria-busy', String(busy));
  };

  const run = async (message, task) => {
    if (busy) return;
    status.textContent = message;
    busy = true;
    render();
    try {
      await task();
    } catch (error) {
      status.textContent =
        ERRORS[codeOf(error)] ??
        'Could not complete the hosted content request.';
    } finally {
      busy = false;
      render();
    }
  };

  function browse(after) {
    return run('Loading catalogue…', async () => {
      if (after === null) {
        entries = [];
        cursor = null;
        unavailable.clear();
      }
      api = await load();
      if (!api) {
        state = null;
        status.textContent = 'Hosted browsing is unavailable on this device.';
        return;
      }
      const previous = state?.key;
      state = await api.state();
      if (previous && previous !== state.key) {
        entries = [];
        cursor = null;
        unavailable.clear();
        after = null;
      }
      if (state.connection !== 'ready') {
        entries = [];
        cursor = null;
        status.textContent =
          state.connection === 'auth'
            ? ERRORS['auth/required']
            : ERRORS['hosting/offline'];
        return;
      }
      const page = await api.catalogue({ expected: state.key, entity, after });
      state = page;
      entries = page.entries;
      cursor = page.cursor;
      status.textContent = '';
    });
  }

  function select(scope, selected) {
    return run(selected ? 'Selecting…' : 'Stopping sync…', async () => {
      const expected = state.key;
      const wasActive = state.resources.some(
        (choice) => choice.scope === scope && choice.state === 'selected',
      );
      try {
        state = await api.select({ expected, scope, selected });
      } catch (error) {
        if (codeOf(error) === 'hosting/unavailable') unavailable.add(scope);
        throw error;
      }
      if (state.key !== expected) {
        entries = [];
        cursor = null;
        unavailable.clear();
        status.textContent = ERRORS['hosting/changed'];
        return;
      }
      entries = entries.map((entry) =>
        entry.scope === scope
          ? { ...entry, state: selected ? 'selected' : 'available' }
          : entry,
      );
      unavailable.delete(scope);
      if (selected) {
        status.textContent = 'Selected. Sync is scheduled on this device.';
      } else {
        const result = wasActive ? 'Sync stopped.' : 'Selection removed.';
        status.textContent = `${result} Cached data stays on this device.`;
      }
    });
  }

  browse(null);
};

export { renderHostedCatalogue };
