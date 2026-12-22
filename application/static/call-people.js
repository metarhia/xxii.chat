import { t } from './locale.js';
import { userName } from './names.js';
import { createButton } from './record-panel.js';
import { createSideBar, createSideBody } from './call-side.js';
import { rosterOf } from './call-hands.js';
import { createStageLists } from './studio-view.js';
import { labeled, optionOf } from './view.js';

const TAG = 'xxii-call-people';
const POLICIES = ['open', 'link', 'approval'];

const field = (doc) => {
  const select = doc.createElement('select');
  select.id = 'call-policy';
  for (const value of POLICIES) {
    select.append(optionOf(value, t(`call.people.policy.${value}`)));
  }
  return labeled(select, t('call.people.policy'));
};

const register = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(TAG)) return;

  class CallPeople extends globalThis.HTMLElement {
    #lobby = null;
    #roster = null;
    #host = null;
    #lock = null;
    #policy = null;
    #copy = null;
    #optOut = null;

    connectedCallback() {
      this.#mount();
    }

    paint(view) {
      this.#mount();
      this.#paintLobby(view);
      this.#paintRoster(view);
      this.#paintHost(view);
      const showCopy = view.showCopy === true;
      this.#copy.classList.toggle('hidden', !showCopy);
      const opted = view.optedOut === true;
      this.#optOut.textContent = opted
        ? t('call.people.optOut.undo')
        : t('call.people.optOut');
      this.#optOut.setAttribute('aria-pressed', `${opted}`);
    }

    #mount() {
      if (this.#roster) return;
      const doc = this.ownerDocument;
      const lobby = doc.createElement('div');
      lobby.className = 'call-lobby hidden';
      const roster = doc.createElement('div');
      roster.className = 'call-people-roster';
      const host = doc.createElement('div');
      host.className = 'call-host hidden';
      const policy = field(doc);
      const muteAll = createButton('mute-all', t('call.people.muteAll'));
      const lock = createButton('lock', t('call.people.lock'));
      const lower = createButton('lower-hands', t('call.people.lowerHands'));
      host.append(muteAll, lower, lock, policy);
      const copy = createButton('copy-link', t('call.people.copy'));
      copy.classList.add('hidden');
      const optOut = createButton('opt-out', t('call.people.optOut'));
      optOut.classList.add('people-opt-out');
      optOut.setAttribute('aria-pressed', 'false');
      const body = createSideBody(lobby, roster, host);
      this.append(body, createSideBar(copy, optOut));
      this.#lobby = lobby;
      this.#roster = roster;
      this.#host = host;
      this.#lock = lock;
      this.#policy = policy.querySelector('select');
      this.#copy = copy;
      this.#optOut = optOut;
    }

    #paintHost(view) {
      this.#host.classList.toggle('hidden', !view.isAdmin);
      if (!view.isAdmin) return;
      this.#lock.textContent = view.locked
        ? t('call.people.unlock')
        : t('call.people.lock');
      const select = this.#policy;
      const current = POLICIES.includes(view.policy) ? view.policy : 'link';
      const active = this.ownerDocument.activeElement;
      if (select && active !== select) select.value = current;
    }

    #paintLobby(view) {
      const box = this.#lobby;
      box.replaceChildren();
      const show = view.isAdmin && view.lobby.length > 0;
      box.classList.toggle('hidden', !show);
      if (!show) return;
      box.append(createButton('admit-all', t('call.people.admitAll')));
      for (const item of view.lobby) {
        const row = this.ownerDocument.createElement('div');
        row.className = 'lobby-row';
        row.dataset.endpoint = item.endpoint;
        const name = this.ownerDocument.createElement('span');
        name.textContent = userName(item.nick) || t('call.someone.low');
        row.append(
          name,
          createButton('admit', t('call.people.admit')),
          createButton('deny', t('call.people.deny')),
        );
        box.append(row);
      }
    }

    #paintRoster(view) {
      const people = rosterOf(view.people);
      const group =
        view.joinBackstage || people.some(({ stage }) => stage === false);
      const key = JSON.stringify([
        view.isAdmin,
        group,
        people.map((person) => ({
          endpoint: person.endpoint,
          nick: person.nick,
          stage: person.stage,
          optOut: person.optOut,
          order: view.hands.get(person.endpoint),
        })),
      ]);
      if (this.#roster.dataset.key === key) return;
      this.#roster.dataset.key = key;
      const row = (person) => this.#row(person, view);
      if (group) {
        this.#roster.replaceChildren(...createStageLists(people, row));
        return;
      }
      const list = this.ownerDocument.createElement('ul');
      list.className = 'call-roster';
      list.append(...people.map(row));
      this.#roster.replaceChildren(list);
    }

    #row(person, view) {
      const doc = this.ownerDocument;
      const item = doc.createElement('li');
      item.dataset.endpoint = person.endpoint;
      const name = doc.createElement('span');
      name.textContent = userName(person.nick) || person.endpoint;
      item.append(name);
      const order = view.hands.get(person.endpoint);
      if (order) {
        const hand = doc.createElement('span');
        hand.className = 'roster-hand';
        hand.textContent = `✋ ${order}`;
        hand.setAttribute('aria-label', t('call.tile.handRaised', { order }));
        item.append(hand);
        if (view.isAdmin) {
          item.append(createButton('lower-hand', t('call.people.lower')));
        }
      }
      if (person.optOut) {
        const opted = doc.createElement('span');
        opted.className = 'roster-opted';
        opted.textContent = t('call.people.optedOut');
        item.append(opted);
      }
      const menu = createButton('roster-menu', '⋯');
      menu.classList.add('roster-menu');
      menu.setAttribute(
        'aria-label',
        t('call.people.options', { name: name.textContent }),
      );
      menu.setAttribute('aria-haspopup', 'menu');
      menu.setAttribute('aria-expanded', 'false');
      item.append(menu);
      return item;
    }
  }

  registry.define(TAG, CallPeople);
};

const createPeople = () => {
  register();
  const aside = document.createElement(TAG);
  aside.className = 'call-people';
  return aside;
};

export { createPeople };
