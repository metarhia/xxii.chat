import { userName } from './names.js';
import { generateUUID } from './metautil.js';
import { defaultsOf, valueOf } from './record-panel.js';
import { builtInScenes, scenesOf, sceneOf, brandOf } from './studio-layout.js';
import { brandFont, countdownUntil, fadeAlpha } from './studio-layout.js';
import { DEFAULT_MUSIC_VOLUME, TRANSITIONS } from './studio-layout.js';
import { OVERLAYS } from './studio-layout.js';
import { textsOf, overlayOpacity, commentText } from './studio-layout.js';
import { StudioClip } from './studio-clip.js';
import { countOf } from './layout.js';
import {
  addAsset,
  groupOf,
  readStudio,
  updateStudio,
} from './studio-storage.js';
import { textError, shownError } from './coded-error.js';
import { t } from './locale.js';

import { isLowerThirdEligible } from './studio-view.js';

const BRAND_FIELDS = {
  accent: 'accent',
  brandText: 'text',
  chip: 'chip',
  chipStyle: 'chipStyle',
  font: 'font',
};

const LOGO_FIELDS = { logoAsset: 'asset', corner: 'corner', size: 'size' };

const volumeOf = (value) => countOf(value, 0, 100, DEFAULT_MUSIC_VOLUME);

const readFont = async () => {
  if (!document.fonts) return 'system-ui';
  if ((await document.fonts.load(brandFont('Fira Code', 22))).length) {
    return 'Fira Code';
  }
  const Face = globalThis.FontFace;
  if (typeof Face !== 'function') return 'system-ui';
  const local = new Face('Fira Code', 'local("Fira Code")', {
    weight: '100 900',
  });
  await local.load();
  document.fonts.add(local);
  return 'Fira Code';
};

const decodeImage = async (url) => {
  const image = document.createElement('img');
  if (typeof image.decode === 'function') {
    image.src = url;
    await image.decode();
  } else {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
  }
  return image;
};

const availableAsset = (assets, id, group) =>
  groupOf(assets.get(id)?.type) === group ? id : '';

const scenesWithAssets = (settings, assets) => ({
  ...settings,
  scenes: settings.scenes.map((scene) => ({
    ...scene,
    background: {
      ...scene.background,
      image: availableAsset(assets, scene.background.image, 'image'),
    },
    music: availableAsset(assets, scene.music, 'audio'),
  })),
});

const brandWithAssets = (brand, assets) => ({
  ...brand,
  logo: {
    ...brand.logo,
    asset: availableAsset(assets, brand.logo.asset, 'image'),
  },
});

const editScene = (draft, control) => {
  const { studio, record, pin, volume } = control.dataset;
  const value = valueOf(control);
  if (record) {
    return { ...draft, program: { ...draft.program, [record]: value } };
  }
  if (pin) {
    const pinned = draft.program.pinned.filter((item) => item !== pin);
    if (value) pinned.push(pin);
    return { ...draft, program: { ...draft.program, pinned } };
  }
  if (volume) {
    const volumes = { ...draft.program.volumes, [volume]: Number(value) / 100 };
    return { ...draft, program: { ...draft.program, volumes } };
  }
  if (studio === 'color' || studio === 'image') {
    return { ...draft, background: { ...draft.background, [studio]: value } };
  }
  if (OVERLAYS.includes(studio)) {
    const overlays = draft.overlays.filter((overlay) => overlay !== studio);
    if (value) overlays.push(studio);
    return { ...draft, overlays };
  }
  return { ...draft, [studio]: studio === 'minutes' ? Number(value) : value };
};

class Studio {
  #ready = null;
  #owner = null;
  #pending = Promise.resolve();
  #settings = null;
  #brand = brandOf();
  #font = 'system-ui';
  #loadFont = null;
  #draft = null;
  #isNew = false;
  #assets = new Map();
  #media = new Map();
  #volume = DEFAULT_MUSIC_VOLUME;
  #texts = textsOf();
  #bannerDraft = null;
  #tickerAt = 0;
  #shown = new Map();
  #clip = null;
  #current = null;
  #previous = null;
  #switchedAt = 0;
  #until = 0;
  #notice = '';
  #disposed = false;

  constructor(stage) {
    this.stage = stage;
    this.enabled = false;
    this.#setScenes(builtInScenes(this.#defaults()));
  }

  get activeScene() {
    return this.#current;
  }

  get music() {
    if (!this.enabled) return null;
    const checksum = this.#current?.music;
    const asset = this.#assets.get(checksum);
    if (!asset || groupOf(asset.type) !== 'audio') return null;
    return { checksum, url: asset.url, volume: this.#volume / 100 };
  }

  musicFailed(error) {
    this.#notice = t('studio.musicFailed', { reason: shownError(error) });
    this.paint();
  }

  get clip() {
    return this.enabled ? this.#clip : null;
  }

  clipFailed(error) {
    this.#notice = t('studio.clipFailed', { reason: shownError(error) });
    this.#stopClip();
    this.paint();
  }

  isCommentShown(id) {
    return this.#selected('comment') === id;
  }

  toggleComment({ id, nick, content }) {
    if (!this.enabled) return;
    const value = {
      nick: userName(nick) || t('recording.guest'),
      text: commentText(content),
    };
    if (!value.text) return;
    this.#selectOverlay('comment', id, value);
  }

  #selected(kind) {
    const entry = this.#shown.get(kind);
    return entry?.to === 1 ? entry.id : '';
  }

  #selectOverlay(kind, id, value) {
    const current = this.#shown.get(kind);
    const same = current?.id === id;
    const now = Date.now();
    const from = same ? overlayOpacity(current, now) : 0;
    const to = same && current.to === 1 ? 0 : 1;
    this.#shown.set(kind, { id, value, from, to, started: now });
  }

  #overlays(now, reduced) {
    const overlays = [];
    if (this.#texts.ticker) {
      overlays.push({
        kind: 'ticker',
        text: this.#texts.ticker,
        elapsed: now - this.#tickerAt,
        alpha: 1,
      });
    }
    for (const kind of this.#shown.keys()) {
      const entry = this.#shown.get(kind);
      const alpha = overlayOpacity(entry, now, reduced);
      if (entry.to === 0 && alpha === 0) this.#shown.delete(kind);
      if (alpha === 0) continue;
      let value = entry.value;
      if (kind === 'lowerThird') {
        const person = this.stage.personOf(entry.id);
        if (!isLowerThirdEligible(person)) continue;
        value = {
          nick: userName(person.nick) || t('recording.guest'),
          text: person.title || '',
          local: this.stage.session?.endpoint === entry.id,
        };
      }
      overlays.push({ kind, ...value, alpha });
    }
    return overlays;
  }

  frame(now, reduced = false) {
    if (!this.enabled || !this.#current) return null;
    const alpha = fadeAlpha(this.#switchedAt, now);
    if (alpha === 1) this.#previous = null;
    return {
      scene: this.#current,
      previous: this.#previous,
      alpha,
      until: this.#until,
      brand: this.#brand,
      font: this.#brand.font === 'Fira Code' ? this.#font : 'system-ui',
      image: (id) => this.#media.get(id)?.image,
      overlays: this.#overlays(now, reduced),
      clip: this.clip,
    };
  }

  dispose() {
    this.#disposed = true;
    this.#stopClip();
    this.#media.clear();
  }

  #defaults() {
    return defaultsOf(this.stage.preferences);
  }

  #setScenes(settings, switchScene = false) {
    const before = this.#current;
    const scene = settings.scenes.find(({ id }) => id === settings.active);
    this.#settings = settings;
    this.#current = scene ?? null;
    if (!scene) {
      this.enabled = false;
      this.#stopClip();
    }
    const typeChanged = scene?.type !== before?.type;
    const minutesChanged = scene?.minutes !== before?.minutes;
    if (scene?.id !== before?.id) {
      const now = Date.now();
      const fades =
        switchScene && this.enabled && settings.transition === 'fade';
      this.#previous =
        fades && before ? { scene: before, until: this.#until } : null;
      this.#switchedAt = now;
      this.#startCountdown(now);
    } else if (typeChanged || minutesChanged) {
      this.#startCountdown(Date.now());
    }
  }

  #startCountdown(now) {
    const scene = this.#current;
    this.#until =
      scene?.type === 'countdown' ? countdownUntil(scene.minutes, now) : 0;
  }

  #load() {
    if (this.#ready) return this.#ready;
    this.#ready = readStudio()
      .then(({ owner, values, assets }) => {
        if (this.#disposed) return;
        this.#owner = owner;
        const settings = scenesOf(values.scenes, this.#defaults());
        this.#setScenes(scenesWithAssets(settings, assets));
        this.#brand = brandWithAssets(brandOf(values.brand), assets);
        this.#assets = assets;
        this.#volume = volumeOf(values.music);
        this.#texts = textsOf(values.texts);
      })
      .then(() => this.#prepareMedia())
      .catch((error) => {
        this.#notice = shownError(error);
      })
      .finally(() => this.paint());
    return this.#ready;
  }

  async #prepareMedia() {
    if (this.#disposed) return;
    if (this.#brand.font === 'Fira Code' && !this.#loadFont) {
      this.#loadFont = readFont()
        .catch(() => 'system-ui')
        .then((font) => {
          this.#font = font;
        });
    }
    const wanted = new Set();
    for (const scene of this.#settings.scenes) {
      if (scene.background.image) wanted.add(scene.background.image);
    }
    if (this.#brand.logo.asset) wanted.add(this.#brand.logo.asset);
    if (this.#previous?.scene.background.image) {
      wanted.add(this.#previous.scene.background.image);
    }
    for (const id of this.#media.keys()) {
      if (!wanted.has(id) || !this.#assets.has(id)) this.#media.delete(id);
    }
    const pending = [];
    for (const id of wanted) {
      const asset = this.#assets.get(id);
      if (!asset) continue;
      if (!this.#media.has(id)) this.#readMedia(asset);
      pending.push(this.#media.get(id).ready);
      if (pending.length === 4) {
        await Promise.all(pending);
        pending.length = 0;
      }
    }
    await Promise.all(pending);
  }

  #readMedia(asset) {
    const { checksum, url, name } = asset;
    const entry = {};
    this.#media.set(checksum, entry);
    entry.ready = decodeImage(url)
      .then((image) => {
        entry.image = image;
      })
      .catch(() => {
        if (this.#media.get(checksum) !== entry) return;
        this.#media.delete(checksum);
        this.#notice = t('studio.assetFailed', { name });
        this.paint();
      });
  }

  #enqueue(change) {
    const waiting = this.#load();
    this.#pending = this.#pending.then(async () => {
      await waiting;
      if (this.#disposed) return;
      this.#notice = '';
      try {
        await change();
      } catch (error) {
        this.#notice = shownError(error);
      }
      if (this.#disposed) return;
      this.paint();
      this.stage.recording?.paint();
    });
    return this.#pending;
  }

  #changeScenes(transform, switchScene = false) {
    return this.#enqueue(async () => {
      const owner = this.#owner;
      if (switchScene && owner !== null) {
        const settings = transform(this.#settings);
        if (settings.active !== this.#settings.active) {
          this.#setScenes(settings, true);
          this.stage.recording?.mixer?.update();
          this.paint();
        }
      }
      const { values, assets } = await updateStudio(owner, (snapshot) => {
        const before = scenesOf(snapshot.values.scenes, this.#defaults());
        const scenes = scenesWithAssets(transform(before), snapshot.assets);
        return { values: { scenes } };
      });
      if (this.#disposed || this.#owner !== owner) return;
      this.#assets = assets;
      this.#setScenes(values.scenes, switchScene);
      await this.#prepareMedia();
    });
  }

  #changeBrand(name, value) {
    return this.#enqueue(async () => {
      const { values, assets } = await updateStudio(this.#owner, (snapshot) => {
        const brand = brandOf(snapshot.values.brand);
        if (Object.hasOwn(LOGO_FIELDS, name)) {
          brand.logo[LOGO_FIELDS[name]] =
            name === 'size' ? Number(value) : value;
        } else {
          brand[BRAND_FIELDS[name]] = value;
        }
        const next = brandWithAssets(brandOf(brand), snapshot.assets);
        return { values: { brand: next } };
      });
      this.#assets = assets;
      this.#brand = values.brand;
      await this.#prepareMedia();
    });
  }

  #removeAsset(id) {
    return this.#enqueue(async () => {
      const { values, assets, warning } = await updateStudio(
        this.#owner,
        (snapshot) => {
          const asset = snapshot.assets.get(id);
          if (!asset) return null;
          const remaining = new Map(snapshot.assets);
          remaining.delete(id);
          const before = scenesOf(snapshot.values.scenes, this.#defaults());
          const scenes = scenesWithAssets(before, remaining);
          const brand = brandWithAssets(
            brandOf(snapshot.values.brand),
            remaining,
          );
          return { values: { scenes, brand }, remove: asset.id };
        },
      );
      this.#assets = assets;
      if (this.#clip?.checksum === id) this.#stopClip();
      this.#setScenes(
        scenesWithAssets(scenesOf(values.scenes, this.#defaults()), assets),
      );
      this.#brand = brandWithAssets(brandOf(values.brand), assets);
      if (warning) this.#notice = warning;
      if (this.#draft) {
        const draft = { scenes: [this.#draft] };
        this.#draft = scenesWithAssets(draft, assets).scenes[0];
      }
      await this.#prepareMedia();
    });
  }

  async change(control) {
    const name = control.dataset.studio;
    if (name === 'join-backstage') {
      await this.stage.command('joinBackstage', '', control.checked);
      if (this.stage.studio === this) this.paint();
      return;
    }
    if (control.closest('[data-studio-section="editor"]')) {
      if (!this.#draft) return;
      this.#draft = editScene(this.#draft, control);
      this.paint();
      return;
    }
    const value = valueOf(control);
    if (name === 'bannerText' && this.#bannerDraft) {
      this.#bannerDraft.text = value;
      return;
    }
    if (name === 'tickerText') {
      await this.#changeTexts((texts) => ({ ...texts, ticker: value }));
      return;
    }
    if (name === 'enabled') {
      await this.#enqueue(() => {
        this.enabled = value && Boolean(this.#current);
        this.#previous = null;
        if (this.enabled) {
          const now = Date.now();
          this.#startCountdown(now);
          this.#tickerAt = now;
        } else {
          this.#stopClip();
        }
      });
      return;
    }
    if (name === 'transition') {
      if (!TRANSITIONS.includes(value)) return;
      await this.#changeScenes((settings) => ({
        ...settings,
        transition: value,
      }));
      return;
    }
    if (Object.hasOwn(BRAND_FIELDS, name) || Object.hasOwn(LOGO_FIELDS, name)) {
      await this.#changeBrand(name, value);
      return;
    }
    if (name === 'musicVolume') {
      await this.#enqueue(async () => {
        const volume = volumeOf(Number(value));
        await updateStudio(this.#owner, () => ({ values: { music: volume } }), {
          assets: false,
        });
        this.#volume = volume;
      });
      return;
    }
    if (name === 'upload') {
      const file = control.files?.[0];
      control.value = '';
      if (!file) return;
      let finish = null;
      await this.#enqueue(async () => {
        const { owner } = await readStudio({
          owner: this.#owner,
          assets: false,
        });
        const uploaded = await addAsset(owner, file);
        finish = uploaded.finish;
        this.#assets = uploaded.assets;
        await this.#prepareMedia();
      });
      finish?.();
    }
  }

  async action(control) {
    const { studioAction, id } = control.dataset;
    if (studioAction === 'switch-scene') {
      await this.#changeScenes((settings) => {
        if (!settings.scenes.some((scene) => scene.id === id)) return settings;
        return { ...settings, active: id };
      }, true);
      return;
    }
    if (studioAction === 'delete-asset') {
      await this.#removeAsset(id);
      return;
    }
    if (studioAction === 'lower-third') {
      if (this.enabled && isLowerThirdEligible(this.stage.personOf(id))) {
        this.#selectOverlay('lowerThird', id);
        this.paint();
      }
      return;
    }
    if (studioAction === 'stop-clip') {
      await this.#enqueue(() => {
        if (this.#clip?.checksum === id) this.#stopClip();
      });
      return;
    }
    if (studioAction === 'play-full' || studioAction === 'play-tile') {
      await this.#playClip(id, studioAction === 'play-tile' ? 'tile' : 'full');
      return;
    }
    if (studioAction.endsWith('-banner')) {
      await this.#bannerAction(studioAction, id);
      return;
    }
    if (studioAction === 'save-scene') {
      await this.#saveScene();
      return;
    }
    if (studioAction === 'delete-scene') {
      await this.#deleteScene();
      return;
    }
    await this.#enqueue(() => {
      this.#isNew = studioAction === 'add-scene';
      if (this.#isNew) {
        const scene = {
          id: generateUUID(),
          name: t('studio.untitled'),
          type: 'live',
        };
        this.#draft = sceneOf(scene, this.#defaults());
      } else {
        this.#draft = this.#settings.scenes.find((scene) => scene.id === id);
      }
    });
  }

  #changeTexts(transform) {
    return this.#enqueue(async () => {
      const before = this.#texts;
      const { values } = await updateStudio(
        this.#owner,
        (snapshot) => ({
          values: { texts: textsOf(transform(textsOf(snapshot.values.texts))) },
        }),
        { assets: false },
      );
      const { texts } = values;
      if (texts.ticker !== before.ticker) this.#tickerAt = Date.now();
      this.#texts = texts;
      const selected = this.#shown.get('banner');
      if (!selected || selected.to === 0) return;
      const banner = texts.banners.find(({ id }) => id === selected.id);
      if (banner) selected.value = { text: banner.text };
      else this.#selectOverlay('banner', selected.id, selected.value);
    });
  }

  async #bannerAction(action, id) {
    const banner = this.#texts.banners.find((item) => item.id === id);
    if (action === 'show-banner') {
      if (this.enabled && banner) {
        this.#selectOverlay('banner', id, { text: banner.text });
        this.paint();
      }
      return;
    }
    if (action === 'add-banner') {
      this.#bannerDraft = { id: generateUUID(), text: '' };
    } else if (action === 'edit-banner' && banner) {
      this.#bannerDraft = { ...banner };
    } else if (action === 'cancel-banner') {
      this.#bannerDraft = null;
    } else if (action === 'save-banner') {
      await this.#saveBanner();
      return;
    } else if (action === 'delete-banner' && banner) {
      if (this.#bannerDraft?.id === id) this.#bannerDraft = null;
      await this.#changeTexts((texts) => ({
        ...texts,
        banners: texts.banners.filter((item) => item.id !== id),
      }));
      return;
    }
    this.paint();
  }

  async #saveBanner() {
    const draft = this.#bannerDraft;
    if (!draft) return;
    const text = draft.text.trim();
    if (!text) {
      this.#notice = t('studio.bannerEmpty');
      this.paint();
      return;
    }
    const { id } = draft;
    await this.#changeTexts((texts) => {
      const banners = new Map(texts.banners.map((item) => [item.id, item]));
      banners.set(id, { id, text });
      return { ...texts, banners: [...banners.values()] };
    });
    if (this.#notice || this.#bannerDraft !== draft) return;
    this.#bannerDraft = null;
    this.paint();
  }

  #playClip(id, mode) {
    return this.#enqueue(() => {
      const asset = this.#assets.get(id);
      if (!this.enabled || groupOf(asset?.type) !== 'video') return;
      this.#stopClip();
      const clip = new StudioClip(
        asset,
        mode,
        () => this.#stopClip(),
        (error) => this.clipFailed(error),
      );
      this.#clip = clip;
      this.stage.recording?.mixer?.update();
      if (this.#clip === clip && !clip.media) clip.preview();
    });
  }

  #stopClip() {
    const clip = this.#clip;
    if (!clip) return;
    this.#clip = null;
    clip.stop();
    this.stage.recording?.mixer?.update();
    this.paint();
  }

  async #saveScene() {
    const draft = this.#draft;
    if (!draft) return;
    const scene = sceneOf(draft, this.#defaults());
    if (!scene) {
      this.#notice = t('studio.sceneEmpty');
      this.paint();
      return;
    }
    const isNew = this.#isNew;
    await this.#changeScenes((settings) => {
      const found = settings.scenes.some(({ id }) => id === scene.id);
      if (!found && !isNew) {
        throw textError('studio.error.sceneDeleted');
      }
      const scenes = found
        ? settings.scenes.map((current) =>
            current.id === scene.id ? scene : current,
          )
        : settings.scenes.concat(scene);
      return { ...settings, scenes, active: settings.active || scene.id };
    });
    if (this.#notice || this.#draft !== draft) return;
    this.#draft = null;
    this.paint();
  }

  async #deleteScene() {
    const id = this.#draft?.id;
    if (!id) return;
    await this.#changeScenes((settings) => {
      const scenes = settings.scenes.filter((scene) => scene.id !== id);
      const first = scenes[0]?.id ?? '';
      const active = settings.active === id ? first : settings.active;
      return { ...settings, scenes, active };
    });
    if (this.#notice || this.#draft?.id !== id) return;
    this.#draft = null;
    this.paint();
  }

  paint() {
    if (this.#disposed) return;
    const { stage, enabled } = this;
    const panel = stage.side?.studio;
    if (!panel) return;
    const { isAdmin, people, joinBackstage } = stage;
    const shown = stage.programPanel === 'studio';
    if (shown) this.#load();
    const controls = shown
      ? {
          settings: this.#settings,
          assets: this.#assets,
          notice: this.#notice,
          clip: this.#clip && {
            checksum: this.#clip.checksum,
            mode: this.#clip.mode,
          },
          brand: this.#brand,
          draft: this.#draft,
          isNew: this.#isNew,
          volume: this.#volume,
          endpoint: stage.session?.endpoint,
          texts: this.#texts,
          bannerDraft: this.#bannerDraft,
          shownBanner: this.#selected('banner'),
        }
      : null;
    panel.render({
      enabled,
      isAdmin,
      people,
      joinBackstage,
      lowerThird: this.#selected('lowerThird'),
      controls,
    });
    if (shown) stage.streaming?.paint(panel);
  }
}

export { createStudioPanel, stageMove } from './studio-view.js';
export { Studio };
