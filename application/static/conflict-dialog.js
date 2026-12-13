import { ORIGINS, REASONS, LABELS, pathText } from './conflict-strategies.js';
import { element, emit, showHosted } from './view.js';

const TAG = 'xxii-conflict';

const valueText = (value) => JSON.stringify(value, null, 2) ?? 'none';

const labelOf = ({ strategy, resolver }) =>
  strategy === 'custom' ? `Use the ${resolver} rule` : LABELS[strategy];

const versionOf = (head, index) => {
  const origin = ORIGINS[head.origin];
  return `Version ${index + 1}: ${origin}${head.deleted ? ', deleted' : ''}`;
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
  const lines = [REASONS[conflict.reason] ?? REASONS.conflict];
  if (conflict.stale) lines.push('Found after this device was away');
  if (conflict.kept) lines.push('Both versions are kept for now');
  return lines;
};

const optionOf = (head, index) => {
  const option = element('option', '', versionOf(head, index));
  option.value = head.revision;
  return option;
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
  root.append(element('h2', 'confirm-title', 'Resolve a conflict'));
  const body = element('div', 'confirm-body');
  root.append(body);
  const about = element('p', '', `${conflict.entity} record ${conflict.id}`);
  body.append(about, ...headline(conflict).map((x) => element('p', '', x)));
  const messages = element('p', 'conflict-error');
  messages.setAttribute('role', 'alert');
  messages.textContent = note ?? '';
  messages.hidden = !note;
  body.append(messages);
  if (refused) {
    const text = `Your saved choice could not be applied: ${refused.message}`;
    body.append(element('p', 'conflict-refused', text));
  }
  conflict.heads.forEach((head, index) => {
    const text = head.deleted ? 'Deleted' : valueText(head.value);
    body.append(section(versionOf(head, index), text));
  });
  if (conflict.base) {
    body.append(
      detailsOf('Common starting version', valueText(conflict.base.value)),
    );
  }
  if (conflict.merged !== null && conflict.merged !== undefined) {
    body.append(section('Merged automatically', valueText(conflict.merged)));
    const paths = conflict.paths.map(pathText).join(', ');
    body.append(section('Still in conflict', paths || 'nothing'));
  } else if (conflict.paths.length > 0) {
    const paths = conflict.paths.map(pathText).join(', ');
    body.append(section('Still in conflict', paths));
  }
  if (offered.length === 0) {
    const text = 'Only the authority of this collection can resolve it';
    body.append(element('p', 'conflict-authority', text));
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
  typed.setAttribute('aria-label', 'Result as JSON');
  typed.value = valueText(conflict.merged ?? conflict.heads[0]?.value ?? {});
  const version = element('select', 'confirm-select');
  version.name = 'prefer';
  version.setAttribute('aria-label', 'Version to keep');
  version.append(...conflict.heads.map(optionOf));
  const remember = element('label', 'check conflict-remember');
  const box = element('input');
  box.type = 'checkbox';
  box.name = 'remember';
  remember.append(box, ` Remember this choice for ${conflict.entity} records`);
  if (offered.length > 0) body.append(choices, typed, version, remember);
  const savedText = saved ? `Saved choice: ${labelOf(saved)}` : '';
  if (savedText) body.append(element('p', 'conflict-saved', savedText));
  const actions = element('div', 'confirm-actions');
  const later = element('button', 'link-btn conflict-later', 'Decide later');
  later.type = 'button';
  const apply = element('button', 'link-btn confirm-action', 'Apply');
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
        this.#dialog.setAttribute('aria-label', 'Resolve a conflict');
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
          this.error = 'The result is not valid JSON';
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

export { createConflictDialog, valueText, labelOf, needsVersion };
