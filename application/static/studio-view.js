import { userName } from './names.js';
import { createButton, paintSceneFields } from './record-panel.js';
import { createSideBar, createSideBody } from './call-side.js';
import { createDestinationControls } from './stream-panel.js';
import { createSceneControls, createSceneEditor } from './studio-panel.js';
import { createBrandControls, createAssetControls } from './studio-panel.js';
import { createSceneRow, createAssetRow, paintValues } from './studio-panel.js';
import { createTextControls, createBannerRow } from './studio-panel.js';
import { createLowerThird, paintOptions, paintList } from './studio-panel.js';
import { OVERLAYS } from './studio-layout.js';
import { labeled } from './view.js';

const TAG = 'xxii-studio-panel';
const STAGES = [
  { label: 'On stage', onStage: true },
  { label: 'Backstage', onStage: false },
];

const stageMove = (person) =>
  person.stage === false
    ? { action: 'move-to-stage', label: 'Move to stage' }
    : { action: 'move-to-backstage', label: 'Move to backstage' };

const isLowerThirdEligible = (person) =>
  Boolean(person) && person.stage !== false && !person.optOut;

const createStageLists = (people, createRow) =>
  STAGES.map(({ label, onStage }) => {
    const section = document.createElement('section');
    section.className = 'call-stage-group';
    const title = document.createElement('h3');
    title.textContent = label;
    const list = document.createElement('ul');
    list.className = 'call-roster';
    const members = people.filter(
      (person) => (person.stage !== false) === onStage,
    );
    list.append(...members.map(createRow));
    section.append(title, list);
    return section;
  });

const createSwitch = (name, label) => {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.dataset.studio = name;
  input.setAttribute('role', 'switch');
  return labeled(input, label);
};

const createRow = (person, isAdmin) => {
  const row = document.createElement('li');
  row.dataset.endpoint = person.endpoint;
  const name = document.createElement('span');
  name.textContent = userName(person.nick) || person.endpoint;
  row.append(name);
  if (isAdmin) {
    const { action, label } = stageMove(person);
    const move = createButton(action, label);
    move.setAttribute('aria-label', `${label} (${name.textContent})`);
    row.append(move);
  }
  if (isLowerThirdEligible(person)) {
    const lowerThird = createLowerThird(person);
    lowerThird.setAttribute('aria-label', `Lower third (${name.textContent})`);
    row.append(lowerThird);
  }
  return row;
};

const statusLine = (name) => {
  const node = document.createElement('p');
  node.className = `call-note ${name}`;
  node.setAttribute('role', 'status');
  return node;
};

const sceneValues = (draft) => ({
  name: draft.name,
  type: draft.type,
  text: draft.text,
  minutes: draft.minutes,
  color: draft.background.color,
  image: draft.background.image,
  music: draft.music,
  ...Object.fromEntries(
    OVERLAYS.map((name) => [name, draft.overlays.includes(name)]),
  ),
});

const brandValues = (brand) => ({
  accent: brand.accent,
  brandText: brand.text,
  chip: brand.chip,
  chipStyle: brand.chipStyle,
  font: brand.font,
  logoAsset: brand.logo.asset,
  corner: brand.logo.corner,
  size: brand.logo.size,
});

const register = () => {
  const registry = globalThis.customElements;
  if (registry.get(TAG)) return;

  class StudioPanel extends globalThis.HTMLElement {
    #enabled = null;
    #join = null;
    #permission = null;
    #lists = null;
    #editor = null;
    #status = null;
    #peopleKey = '';
    #live = null;
    #notice = null;
    #preview = null;

    connectedCallback() {
      if (this.#enabled) return;
      const enabled = createSwitch('enabled', 'Enable Studio');
      const live = createButton('go-live', 'Go live');
      live.classList.add('stream-live');
      this.#live = live;
      const notice = statusLine('studio-note');
      this.#notice = notice;
      const preview = document.createElement('div');
      preview.className = 'studio-preview';
      this.#preview = preview;
      const join = createSwitch('join-backstage', 'New people go backstage');
      this.#enabled = enabled.querySelector('input');
      this.#join = join.querySelector('input');
      this.#permission = document.createElement('p');
      this.#permission.className = 'studio-permission';
      this.#permission.textContent = 'Only hosts can move people';
      this.#lists = document.createElement('div');
      this.#lists.className = 'studio-stage-lists';
      this.#status = statusLine('studio-status');
      this.#editor = createSceneEditor();
      const body = createSideBody(
        enabled,
        preview,
        notice,
        this.#status,
        createDestinationControls(),
        createSceneControls(),
        this.#editor,
        join,
        this.#permission,
        this.#lists,
        createTextControls(),
        createBrandControls(),
        createAssetControls(),
      );
      this.append(body, createSideBar(live));
    }

    get preview() {
      return this.#preview;
    }

    get destinations() {
      return this.querySelector('xxii-stream-destinations');
    }

    set notice(text) {
      if (this.#notice && this.#notice.textContent !== text) {
        this.#notice.textContent = text;
      }
    }

    setLive({ label, pressed, disabled }) {
      const button = this.#live;
      if (!button) return;
      button.textContent = label;
      button.setAttribute('aria-pressed', `${pressed}`);
      button.disabled = disabled;
    }

    render({ enabled, people, isAdmin, joinBackstage, lowerThird, controls }) {
      if (!this.#enabled) return;
      this.#enabled.checked = enabled;
      if (controls) this.#paintControls(controls, enabled, people);
      this.#join.checked = joinBackstage;
      this.#join.closest('label').hidden = !isAdmin;
      this.#permission.hidden = isAdmin;
      this.#paintRoster(people, isAdmin, lowerThird, enabled);
    }

    #paintRoster(people, isAdmin, lowerThird, enabled) {
      const key = JSON.stringify([
        isAdmin,
        people.map(({ endpoint, nick, stage, optOut }) => [
          endpoint,
          nick,
          stage,
          optOut,
        ]),
      ]);
      if (this.#peopleKey !== key) {
        this.#peopleKey = key;
        const row = (person) => createRow(person, isAdmin);
        this.#lists.replaceChildren(...createStageLists(people, row));
      }
      for (const button of this.#lists.querySelectorAll(
        '[data-studio-action="lower-third"]',
      )) {
        const selected = lowerThird === button.dataset.id;
        button.setAttribute('aria-pressed', `${selected}`);
        button.disabled = !enabled;
      }
    }

    #paintControls(controls, enabled, people) {
      const { settings, assets, notice, clip, brand, draft } = controls;
      const { transition, active, scenes } = settings;
      this.#status.textContent = notice;
      this.#enabled.disabled = !active;
      const assetKey = JSON.stringify([...assets.values()]);
      const sceneKey = JSON.stringify(scenes.map(({ id, name }) => [id, name]));
      paintOptions(this, assets, assetKey);
      paintList(this, 'scenes', sceneKey, scenes, createSceneRow);
      const switches = this.querySelectorAll(
        '[data-studio-action="switch-scene"]',
      );
      for (const button of switches) {
        button.setAttribute('aria-pressed', `${button.dataset.id === active}`);
      }
      paintList(this, 'assets', assetKey, [...assets.values()], createAssetRow);
      paintValues(this, { transition, musicVolume: controls.volume });
      paintValues(this, brandValues(brand));
      this.#paintTexts(controls, enabled);
      for (const button of this.querySelectorAll(
        '[data-studio-list="assets"] button',
      )) {
        const active = clip?.checksum === button.dataset.id;
        const action = button.dataset.studioAction;
        if (action === 'stop-clip') button.disabled = !active;
        if (action === 'play-full' || action === 'play-tile') {
          button.disabled = !enabled;
          const mode = action === 'play-full' ? 'full' : 'tile';
          button.setAttribute(
            'aria-pressed',
            `${active && clip.mode === mode}`,
          );
        }
      }
      const box = this.#editor;
      box.hidden = !draft;
      if (!draft) return;
      paintValues(box, sceneValues(draft));
      box.querySelector('[data-studio="minutes"]').closest('label').hidden =
        draft.type !== 'countdown';
      box.querySelector('[data-studio="text"]').closest('label').hidden =
        draft.type === 'live';
      box.querySelector('[data-studio-action="delete-scene"]').hidden =
        controls.isNew;
      const others = people.filter(
        (item) => item.endpoint !== controls.endpoint,
      );
      paintSceneFields(box, draft.program, others);
    }

    #paintTexts({ texts, bannerDraft, shownBanner }, enabled) {
      const { banners, ticker } = texts;
      paintList(
        this,
        'banners',
        JSON.stringify(banners),
        banners,
        createBannerRow,
      );
      paintValues(this, { tickerText: ticker });
      const editor = this.querySelector(
        '[data-studio-section="banner-editor"]',
      );
      editor.hidden = !bannerDraft;
      if (bannerDraft) paintValues(editor, { bannerText: bannerDraft.text });
      for (const button of this.querySelectorAll(
        '[data-studio-action="show-banner"]',
      )) {
        const shown = shownBanner === button.dataset.id;
        const label = shown ? 'Hide' : 'Show';
        const text = banners.find(({ id }) => id === button.dataset.id).text;
        button.textContent = label;
        button.setAttribute('aria-label', `${label} banner: ${text}`);
        button.setAttribute('aria-pressed', `${shown}`);
        button.disabled = !enabled;
      }
    }
  }
  registry.define(TAG, StudioPanel);
};

const createStudioPanel = () => {
  register();
  const panel = document.createElement(TAG);
  panel.className = 'call-studio';
  panel.setAttribute('role', 'complementary');
  panel.setAttribute('aria-label', 'Studio');
  return panel;
};

export { createStageLists, createStudioPanel, isLowerThirdEligible, stageMove };
