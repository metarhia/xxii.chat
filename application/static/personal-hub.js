import { createPersonalState } from './personal-state.js';
import { entitiesOf } from './personal-merge.js';

const FALLBACK_DEVICE = 'local';

const matches = (backend, key) =>
  key === null ||
  backend.keys.some((name) => key === name || key.startsWith(name));

const createPersonalHub = (options = {}) => {
  const { report = () => {} } = options;
  const { onFail = () => {} } = options;
  const { now = Date.now } = options;
  const backends = new Map();
  const owners = new Map();
  let unit = null;
  let view = null;
  let offs = [];

  const isEnabled = () => unit !== null;
  const scope = () => {
    if (view?.state !== 'ready') return '';
    return view.scope ?? '';
  };

  const local = {
    items: (entity) => owners.get(entity)?.items(entity) ?? [],
    act: (id, action, ops) => backends.get(id)?.act(id, action, ops),
  };

  const api = {
    state: () => unit.state(),
    query: (args) => unit.query(args),
    mutate: (args) => unit.mutate(args),
  };

  const events = {
    on: (name, listener) => {
      const event = name.split('/')[1];
      unit.on(event, listener);
      return () => unit.off(event, listener);
    },
  };

  const personal = createPersonalState({
    api,
    events,
    isEnabled,
    local,
    device: () => view?.deviceId ?? FALLBACK_DEVICE,
    now,
    report,
  });

  const register = (id, backend) => {
    const entities = entitiesOf(id);
    backends.set(id, backend);
    for (const entity of entities) owners.set(entity, backend);
    return () => {
      if (backends.get(id) === backend) backends.delete(id);
      for (const entity of entities) {
        if (owners.get(entity) === backend) owners.delete(entity);
      }
    };
  };

  const onStorage = ({ key }) => {
    for (const [id, backend] of backends) {
      if (matches(backend, key)) personal.refresh(id).catch(report);
    }
  };

  const write = (id, action) => {
    try {
      if (personal.mode() === 'local') {
        personal.actLocal(id, action);
        return true;
      }
      personal.act(id, action).catch((error) => {
        report(error);
        onFail(error);
      });
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };

  const bind = async (target, win = null) => {
    if (unit !== null) return;
    unit = target;
    offs = [
      events.on('personal/state', (next) => {
        view = next;
      }),
    ];
    win?.addEventListener('storage', onStorage);
    if (win !== null) {
      offs.push(() => win.removeEventListener('storage', onStorage));
    }
    const initial = await api.state().catch(() => null);
    view ??= initial;
    await personal.start();
  };

  const dispose = () => {
    for (const off of offs) off();
    offs = [];
    personal.dispose();
  };

  return {
    register,
    bind,
    dispose,
    personal,
    read: (id) => personal.read(id),
    act: (id, action) => personal.act(id, action),
    write,
    enabled: isEnabled,
    subscribe: (id, listener) => personal.subscribe(id, listener),
    refresh: (id) => personal.refresh(id),
    mode: personal.mode,
    scope,
    device: () => view?.deviceId ?? FALLBACK_DEVICE,
  };
};

export { createPersonalHub };
