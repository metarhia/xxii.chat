const isPortableDraft = (key) =>
  typeof key === 'string' && key !== '' && !key.includes('/');

const draftAction = (key, text, mentions) =>
  text === ''
    ? { type: 'clear', key }
    : { type: 'edit', key, input: { text, mentions } };

const createDomainSync = (options) => {
  const { hub, localDrafts, scope, onApply = () => {} } = options;
  const { canApply = () => true } = options;
  const { onProfile = () => {} } = options;
  const edits = new Map();
  const offs = [];
  let stopped = false;

  const canSyncDrafts = () =>
    hub.mode() === 'replica' && hub.scope() === scope();

  const reconcile = () => {
    if (stopped || edits.size > 0) return;
    if (!canSyncDrafts() || !canApply()) return;
    const { drafts, mentions } = localDrafts();
    for (const [chat, { current }] of hub.read('drafts')) {
      if (current.text !== '') drafts.set(chat, current.text);
      if (current.mentions.length > 0) mentions.set(chat, current.mentions);
    }
    onApply({ drafts, mentions });
  };

  const flushAll = () => {
    const currentScope = scope();
    for (const [chat, { expectedScope }] of edits) {
      if (expectedScope !== currentScope) edits.delete(chat);
    }
    if (!canSyncDrafts()) return;
    const pending = [...edits.values()];
    edits.clear();
    for (const { action } of pending) {
      hub.write('drafts', action);
    }
    reconcile();
  };

  const editDraft = (chat, text, mentions = []) => {
    const expectedScope = scope();
    if (stopped || !isPortableDraft(chat) || expectedScope === '') return false;
    const action = draftAction(chat, text, mentions);
    edits.set(chat, { action, expectedScope });
    return true;
  };

  offs.push(
    hub.subscribe('profile', (view) => {
      if (canSyncDrafts()) onProfile(view);
    }),
    hub.subscribe('drafts', () => reconcile()),
  );

  const stop = () => {
    stopped = true;
    edits.clear();
    for (const off of offs.splice(0)) off();
  };

  return { editDraft, flushAll, reconcile, stop };
};

export { createDomainSync };
