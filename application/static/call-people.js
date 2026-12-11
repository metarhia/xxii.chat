import { userName } from './names.js';
import { createButton } from './record-panel.js';
import { createSideBar, createSideBody } from './call-side.js';
import { rosterOf } from './call-hands.js';
import { createStageLists } from './studio-view.js';
import { optionOf } from './view.js';

const TAG = 'xxii-call-people';
const POLICIES = ['open', 'link', 'approval'];

const field = (doc) => {
  const select = doc.createElement('select');
  select.id = 'call-policy';
  for (const value of POLICIES) select.append(optionOf(value, value));
  const box = doc.createElement('label');
  box.className = 'call-field';
  const caption = doc.createElement('span');
  caption.textContent = 'policy';
  box.append(caption, select);
  return box;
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
        ? 'opted out of recordings · undo'
        : 'opt out of recordings';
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
      const muteAll = createButton('mute-all', 'Mute all');
      const lock = createButton('lock', 'Lock');
      const lower = createButton('lower-hands', 'Lower all hands');
      host.append(muteAll, lower, lock, policy);
      const copy = createButton('copy-link', 'copy link');
      copy.classList.add('hidden');
      const optOut = createButton('opt-out', 'opt out of recordings');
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
      this.#lock.textContent = view.locked ? 'Unlock' : 'Lock';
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
      box.append(createButton('admit-all', 'admit all'));
      for (const item of view.lobby) {
        const row = this.ownerDocument.createElement('div');
        row.className = 'lobby-row';
        row.dataset.endpoint = item.endpoint;
        const name = this.ownerDocument.createElement('span');
        name.textContent = userName(item.nick) || 'someone';
        row.append(
          name,
          createButton('admit', 'admit'),
          createButton('deny', 'deny'),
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
        hand.setAttribute('aria-label', `hand raised, number ${order}`);
        item.append(hand);
        if (view.isAdmin) item.append(createButton('lower-hand', 'lower'));
      }
      if (person.optOut) {
        const opted = doc.createElement('span');
        opted.className = 'roster-opted';
        opted.textContent = 'opted out';
        item.append(opted);
      }
      const menu = createButton('roster-menu', '⋯');
      menu.classList.add('roster-menu');
      menu.setAttribute('aria-label', `Options for ${name.textContent}`);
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
