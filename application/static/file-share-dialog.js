import { openCollection } from './collection-dialog.js';
import { linkMessage } from './file-links.js';
import { createIcon } from './icons.js';
import { pause } from './query-pages.js';
import { button, element } from './view.js';
import { t } from './locale.js';

const copyLink = async (input, status) => {
  try {
    await navigator.clipboard.writeText(input.value);
    status.textContent = t('watch.share.copied');
  } catch {
    input.focus();
    input.select();
    status.textContent = t('watch.share.copyManual');
  }
};

const openShareLinks = (name, links) =>
  openCollection(t('watch.share.title', { name }), (body) => {
    const status = element('p', 'muted');
    status.setAttribute('role', 'status');
    const list = element('ul', 'collection-list');
    const create = button(t('watch.share.make'));
    const active = () =>
      body.closest('dialog')?.open && (links.active?.() ?? true);

    const run = async (control, task) => {
      if (control.disabled) return;
      control.disabled = true;
      try {
        await task();
      } catch (error) {
        status.textContent = linkMessage(error);
      } finally {
        control.disabled = false;
      }
    };

    const rowOf = (link) => {
      const row = element('li', 'collection-row');
      const field = element('span', 'share-url');
      const input = element('input');
      input.type = 'url';
      input.readOnly = true;
      input.value = new URL(link.url, location.origin).href;
      input.setAttribute('aria-label', t('watch.share.linkAria'));
      const copy = button('', () => copyLink(input, status));
      copy.className = 'icon-btn';
      copy.title = t('watch.share.copy');
      copy.setAttribute('aria-label', t('watch.share.copy'));
      copy.append(createIcon('copy'));
      field.append(input, copy);
      const open = element('a', 'link-btn', t('watch.share.open'));
      open.href = input.value;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      const withdraw = async () => {
        if (!active()) return;
        const done = await links.withdraw(link.hash);
        row.remove();
        status.textContent = done
          ? t('watch.share.withdrawn')
          : t('watch.share.withdrawPending');
      };
      const remove = button(t('watch.share.withdraw'));
      remove.onclick = () => run(remove, withdraw);
      row.append(field, open, remove);
      return row;
    };

    const make = async () => {
      let made = null;
      let delay = 250;
      let message = '';
      while (active()) {
        const link = made ? await links.show(made.hash) : await links.make();
        if (!active()) return;
        if (link?.linked) {
          list.prepend(rowOf(link));
          status.textContent = t('watch.share.made');
          return;
        }
        made ??= link;
        const next = made
          ? t('watch.share.waiting')
          : t('watch.share.uploading');
        if (message !== next) status.textContent = next;
        message = next;
        await pause(delay);
        delay = Math.min(delay * 2, 5000);
      }
    };

    const load = async () => {
      const found = await links.list();
      for (const { hash } of found) {
        if (!active()) return;
        const link = await links.show(hash).catch((error) => {
          status.textContent = linkMessage(error);
          return null;
        });
        if (!active()) return;
        if (!link) continue;
        list.append(rowOf(link));
        if (!link.linked && !status.textContent) {
          status.textContent = t('watch.share.waiting');
        }
      }
      if (!list.childElementCount && !status.textContent) {
        status.textContent = t('watch.share.empty');
      }
    };

    const tools = element('div', 'collection-toolbar');
    create.onclick = () => run(create, make);
    tools.append(create);
    body.append(tools, list, status);
    run(create, load);
  });

export { openShareLinks };
