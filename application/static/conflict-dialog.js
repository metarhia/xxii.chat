import { ORIGINS, REASONS, labelOf, pathText } from './conflict-strategies.js';
import { t } from './locale.js';
import { element, emit, optionOf, showHosted } from './view.js';

const TAG = 'xxii-conflict';

const valueText = (value) =>
  JSON.stringify(value, null, 2) ?? t('chat.conflict.none');

const versionOf = (head, index) => {
  const origin = t(ORIGINS[head.origin]);
  const key = head.deleted
    ? 'chat.conflict.versionDeleted'
    : 'chat.conflict.version';
  return t(key, { index: index + 1, origin });
};

const section = (title, text) => {
  const box = element('section', 'conflict-section');
  box.append(element('h3', 'conflict-heading', title));
  if (text !== undefined) box.append(element('pre', 'conflict-value', text));
  return box;
};

const detailsOf = (title, text) => {
  const box = element('details', 'conflict-section');
  box.append(element('summary', 'conflict-heading', title));
  box.append(element('pre', 'conflict-value', text));
  return box;
};

const headline = (conflict) => {
  const lines = [t(REASONS[conflict.reason] ?? REASONS.conflict)];
  if (conflict.stale) lines.push(t('chat.conflict.stale'));
  if (conflict.kept) lines.push(t('chat.conflict.kept'));
  return lines;
};

const preferWanted = (strategy) =>
  strategy === 'prefer-local' ? 'local' : 'remote';

const needsVersion = (conflict, strategy) => {
  if (!['prefer-local', 'prefer-remote'].includes(strategy)) return false;
  const wanted = preferWanted(strategy);
  return conflict.heads.filter((head) => head.origin === wanted).length !== 1;
};

const build = ({ conflict, offered, saved, refused }, note) => {
  const root = element('form', 'conflict');
  root.method = 'dialog';
  root.append(element('h2', 'confirm-title', t('chat.conflict.title')));
  const body = element('div', 'confirm-body');
  root.append(body);
  const about = element(
    'p',
    '',
    t('chat.conflict.record', { entity: conflict.entity, id: conflict.id }),
  );
  body.append(about, ...headline(conflict).map((x) => element('p', '', x)));
  const messages = element('p', 'conflict-error');
  messages.setAttribute('role', 'alert');
  messages.textContent = note ?? '';
  messages.hidden = !note;
  body.append(messages);
  if (refused) {
    const text = t('chat.conflict.refused', { reason: refused.message });
    body.append(element('p', 'conflict-refused', text));
  }
  conflict.heads.forEach((head, index) => {
    const text = head.deleted
      ? t('chat.conflict.deleted')
      : valueText(head.value);
    body.append(section(versionOf(head, index), text));
  });
  if (conflict.base) {
    body.append(
      detailsOf(t('chat.conflict.base'), valueText(conflict.base.value)),
    );
  }
  if (conflict.merged !== null && conflict.merged !== undefined) {
    body.append(section(t('chat.conflict.merged'), valueText(conflict.merged)));
    const paths = conflict.paths.map(pathText).join(', ');
    body.append(
      section(t('chat.conflict.paths'), paths || t('chat.conflict.nothing')),
    );
  } else if (conflict.paths.length > 0) {
    const paths = conflict.paths.map(pathText).join(', ');
    body.append(section(t('chat.conflict.paths'), paths));
  }
  if (offered.length === 0) {
    body.append(
      element('p', 'conflict-authority', t('chat.conflict.authority')),
    );
  }
  const choices = element('fieldset', 'conflict-choices');
  offered.forEach((choice, index) => {
    const label = element('label', 'check');
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'strategy';
    radio.value = `${index}`;
    radio.checked = index === 0;
    label.append(radio, ` ${labelOf(choice)}`);
    choices.append(label);
  });
  const typed = element('textarea', 'conflict-typed');
  typed.name = 'value';
  typed.rows = 8;
  typed.setAttribute('aria-label', t('chat.conflict.json'));
  typed.value = valueText(conflict.merged ?? conflict.heads[0]?.value ?? {});
  const version = element('select', 'confirm-select');
  version.name = 'prefer';
  version.setAttribute('aria-label', t('chat.conflict.keep'));
  version.append(
    ...conflict.heads.map((head, index) =>
      optionOf(head.revision, versionOf(head, index)),
    ),
  );
  const remember = element('label', 'check conflict-remember');
  const box = element('input');
  box.type = 'checkbox';
  box.name = 'remember';
  remember.append(
    box,
    t('chat.conflict.remember', { entity: conflict.entity }),
  );
  if (offered.length > 0) body.append(choices, typed, version, remember);
  const savedText = saved
    ? t('chat.conflict.saved', { choice: labelOf(saved) })
    : '';
  if (savedText) body.append(element('p', 'conflict-saved', savedText));
  const actions = element('div', 'confirm-actions');
  const later = element(
    'button',
    'link-btn conflict-later',
    t('chat.conflict.later'),
  );
  later.type = 'button';
  const apply = element(
    'button',
    'link-btn confirm-action',
    t('chat.conflict.apply'),
  );
  apply.type = 'submit';
  apply.disabled = offered.length === 0;
  actions.append(later, apply);
  root.append(actions);
  return { root, choices, typed, version, remember, messages, apply, later };
};

const conflictDialogType = () => {
  const registry = globalThis.customElements;
  const known = registry.get(TAG);
  if (known) return known;

  class ConflictDialog extends globalThis.HTMLElement {
    #dialog = null;
    #parts = null;
    #offered = [];
    #conflict = null;
    #lifetime = null;

    show(description, note) {
      const first = this.#dialog === null;
      if (first) {
        this.#dialog = element('dialog', 'confirm conflict');
        this.#dialog.setAttribute('aria-label', t('chat.conflict.title'));
        this.append(this.#dialog);
        this.#lifetime = new AbortController();
      }
      this.#conflict = description.conflict;
      this.#offered = description.offered;
      this.#parts = build(description, note);
      this.#dialog.replaceChildren(this.#parts.root);
      this.#bind();
      this.#sync();
      if (first) {
        const { signal } = this.#lifetime;
        this.#dialog.addEventListener('cancel', () => this.#later(), {
          signal,
        });
        showHosted(this, this.#dialog, signal);
      }
      this.#parts.apply.focus();
    }

    #selected() {
      const checked = this.#parts.choices.querySelector(':checked');
      return checked ? this.#offered[Number(checked.value)] : null;
    }

    #sync() {
      const { typed, version, remember } = this.#parts;
      const choice = this.#selected();
      const strategy = choice?.strategy;
      typed.hidden = strategy !== 'manual';
      version.hidden = !needsVersion(this.#conflict, strategy);
      remember.hidden = strategy === undefined || strategy === 'manual';
    }

    #bind() {
      const { root, choices, later } = this.#parts;
      choices.addEventListener('change', () => this.#sync());
      later.addEventListener('click', () => this.#later());
      root.addEventListener('submit', (event) => {
        event.preventDefault();
        this.#submit();
      });
    }

    #later() {
      emit(this, 'xxii-conflict-later', { id: this.#conflict.id });
    }

    #submit() {
      const choice = this.#selected();
      if (!choice) return;
      const { typed, version, remember } = this.#parts;
      const detail = {
        ...choice,
        remember: remember.querySelector('input').checked,
      };
      if (choice.strategy === 'manual') {
        try {
          detail.value = JSON.parse(typed.value);
        } catch {
          this.error = t('error.chat.conflictJson');
          return;
        }
      }
      if (needsVersion(this.#conflict, choice.strategy)) {
        detail.prefer = version.value;
      }
      this.error = '';
      emit(this, 'xxii-conflict-choice', detail);
    }

    set error(text) {
      const { messages } = this.#parts;
      messages.textContent = text;
      messages.hidden = !text;
    }

    set busy(value) {
      this.#parts.apply.disabled = value || this.#offered.length === 0;
    }

    get id() {
      return this.#conflict?.id ?? null;
    }

    close() {
      this.#lifetime?.abort();
      this.#dialog?.close();
      this.remove();
    }

    disconnectedCallback() {
      this.#lifetime?.abort();
    }
  }
  registry.define(TAG, ConflictDialog);
  return ConflictDialog;
};

const createConflictDialog = () => {
  const Dialog = conflictDialogType();
  return new Dialog();
};

export { createConflictDialog };
