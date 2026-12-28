import { limitText, emptyDestination, canEnable } from './whip.js';
import { putDestination } from './whip.js';
import { WhipStream, problemOf, destinationOf } from './whip.js';
import { STORAGE_KEY, DESTINATIONS_EVENT } from './whip.js';
import { fillLive } from './live-sound.js';
import { queueLock } from './queue-lock.js';
import { shownError } from './coded-error.js';
import { t } from './locale.js';
import {
  readDestinations,
  sameDestinations,
  saveDestinations,
} from './whip.js';

const OWNER = 'stream';
const isSupported = () => typeof globalThis.RTCPeerConnection === 'function';

const untoldText = (error) => t('stream.untold', { reason: shownError(error) });

const toggled = (item, id, control) =>
  item.id === id ? { ...item, enabled: control.checked } : item;

class Streaming {
  #stage = null;
  #streams = new Map();
  #draft = null;
  #notice = '';
  #queue = queueLock();
  #starting = null;
  #isFlagged = false;
  #isHolding = false;
  #sound = null;
  #isDisposed = false;
  #reload = () => {
    if (this.isActive || this.#isDisposed) return;
    const destinations = readDestinations();
    if (sameDestinations(this.destinations, destinations)) return;
    this.destinations = destinations;
    this.#stage.recording?.paint();
  };
  #onStorage = ({ key }) => {
    if (key === STORAGE_KEY || key === null) this.#reload();
  };

  constructor(stage) {
    this.#stage = stage;
    this.destinations = readDestinations();
    window.addEventListener(DESTINATIONS_EVENT, this.#reload);
    window.addEventListener('storage', this.#onStorage);
  }

  get isActive() {
    if (this.#starting) return true;
    for (const stream of this.#streams.values()) {
      if (stream.isActive) return true;
    }
    return false;
  }

  get isFlagged() {
    return this.#isFlagged;
  }

  get canGoLive() {
    return isSupported() && this.destinations.some((item) => item.enabled);
  }

  toggle() {
    return this.isActive ? this.stop() : this.goLive();
  }

  async goLive() {
    if (this.isActive || this.#isDisposed || !this.canGoLive) return;
    const stage = this.#stage;
    const { session, recording } = stage;
    if (session?.phase !== 'joined' || !recording) {
      return void this.#warn(t('stream.join'));
    }
    this.#notice = '';
    this.#streams.clear();
    let program;
    try {
      program = recording.hold(OWNER);
    } catch (error) {
      return void this.#warn(
        t('stream.programFailed', { reason: shownError(error) }),
      );
    }
    this.#isHolding = true;
    this.#isFlagged = true;
    const starting = this.#send(true);
    this.#starting = starting;
    this.#changed();
    let failure = null;
    try {
      await starting;
    } catch (error) {
      failure = error;
    }
    if (this.#starting !== starting) return;
    this.#starting = null;
    if (failure) {
      this.#isFlagged = false;
      this.#warn(untoldText(failure));
    }
    if (failure || stage.session !== session) return void this.#changed();
    this.#begin(program, session);
  }

  #begin(program, session) {
    const stage = this.#stage;
    const { call, endpoint } = session;
    const relay = (args) => stage.hooks.stream({ call, endpoint, ...args });
    this.#sound = fillLive(program.mixer.track, (track) => {
      for (const stream of this.#streams.values()) stream.replaceSound(track);
    });
    const tracks = [program.compositor.track, this.#sound.track];
    const chosen = this.destinations.filter((item) => item.enabled);
    for (const destination of chosen) {
      const stream = new WhipStream({
        destination,
        tracks,
        ice: () => stage.hooks.ice(),
        relay,
        onChange: () => this.#changed(),
        onNotice: (text) => this.#warn(text),
      });
      this.#streams.set(destination.id, stream);
    }
    for (const stream of this.#streams.values()) {
      stream.start().catch((error) => stage.hooks.fail(error));
    }
    this.#changed();
  }

  async stop() {
    this.#starting = null;
    const streams = [...this.#streams.values()];
    await Promise.all(streams.map((stream) => stream.stop()));
    this.#changed();
  }

  dispose() {
    this.#isDisposed = true;
    this.#starting = null;
    window.removeEventListener(DESTINATIONS_EVENT, this.#reload);
    window.removeEventListener('storage', this.#onStorage);
    for (const stream of this.#streams.values()) {
      stream.stop().catch((error) => this.#stage.hooks.fail(error));
    }
    this.#endSound();
  }

  abandon() {
    for (const stream of this.#streams.values()) stream.abandon();
  }

  change(control) {
    const { stream, id } = control.dataset;
    if (stream !== 'enabled') return;
    const found = this.destinations.find((item) => item.id === id);
    this.#notice = '';
    if (!found || this.isActive) {
      this.#notice = t('stream.stopToChange');
    } else if (control.checked && !canEnable(this.destinations, id)) {
      this.#notice = limitText();
    } else {
      this.#save(this.destinations.map((item) => toggled(item, id, control)));
    }
    this.#stage.recording?.paint();
  }

  action(control) {
    const { streamAction, id } = control.dataset;
    if (streamAction === 'save-destination') return void this.#saveDraft();
    this.#notice = '';
    if (this.isActive && streamAction !== 'cancel-destination') {
      this.#notice = t('stream.stopToChange');
    } else if (streamAction === 'add-destination') {
      this.#draft = emptyDestination();
    } else if (streamAction === 'edit-destination') {
      const found = this.destinations.find((item) => item.id === id);
      if (found) this.#draft = { ...found };
    } else if (streamAction === 'cancel-destination') {
      this.#draft = null;
    } else if (streamAction === 'delete-destination') {
      if (this.#draft?.id === id) this.#draft = null;
      this.#save(this.destinations.filter((item) => item.id !== id));
    }
    this.#stage.recording?.paint();
  }

  paint(panel) {
    const destinations = panel.destinations;
    if (!destinations) return;
    const isActive = this.isActive;
    destinations.paint({
      destinations: this.destinations,
      status: (id) => this.#streams.get(id)?.text ?? '',
      isActive,
      draft: this.#draft,
      note: this.#noteText(),
    });
    panel.setLive({
      label: isActive ? t('studio.stopLive') : t('studio.goLive'),
      pressed: isActive,
      disabled: !isActive && !this.canGoLive,
    });
  }

  #noteText() {
    if (this.#notice) return this.#notice;
    if (!isSupported()) return t('stream.noBrowser');
    if (!this.canGoLive && !this.isActive) return t('stream.noDestination');
    return '';
  }

  #save(destinations) {
    const previous = this.destinations;
    this.destinations = destinations;
    const isSaved = saveDestinations(previous, destinations);
    if (!isSaved) this.#notice = t('stream.saveFailed');
  }

  #saveDraft() {
    const draft = this.#draft;
    const stage = this.#stage;
    const destinations = stage.side?.studio?.destinations;
    if (!draft || !destinations) return;
    const raw = {
      id: draft.id,
      enabled: draft.enabled,
      ...destinations.readDraft(),
    };
    const problem = problemOf(raw);
    const destination = destinationOf(raw);
    if (problem || !destination) {
      this.#notice = problem;
    } else {
      this.#notice = '';
      this.#draft = null;
      this.#save(putDestination(this.destinations, destination));
    }
    stage.recording?.paint();
  }

  #warn(text) {
    this.#notice = text;
    const stage = this.#stage;
    stage.hooks.notice?.(text, stage.announcements);
    if (!this.#isDisposed) stage.recording?.paint();
  }

  #changed() {
    if (this.#isDisposed) return;
    const stage = this.#stage;
    const isActive = this.isActive;
    if (!isActive && this.#isFlagged) {
      this.#isFlagged = false;
      const warn = (error) => stage.hooks.notice?.(untoldText(error));
      this.#send(false).catch(warn);
    }
    if (!isActive && this.#isHolding) {
      this.#isHolding = false;
      this.#endSound();
      stage.recording?.unhold(OWNER);
    }
    stage.paintLive?.();
    stage.recording?.paint();
  }

  #endSound() {
    this.#sound?.stop();
    this.#sound = null;
  }

  #send(live) {
    const hooks = this.#stage.hooks;
    return this.#queue(() => hooks.update({ live }));
  }
}

export { Streaming };
