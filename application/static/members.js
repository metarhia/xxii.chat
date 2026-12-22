import { t } from './locale.js';
import { userName } from './names.js';

const idOf = (endpoint, slot) => `${endpoint}/${slot}`;

const isLive = (track) => Boolean(track) && track.readyState === 'live';

const liveOf = (track) => (isLive(track) ? track : null);

const shownOf = (track) => {
  const live = liveOf(track);
  return live && !live.muted ? live : null;
};

const localTracks = (media) => {
  const screen = liveOf(media?.screenTrack);
  return {
    camera: media?.cameraOn === true ? shownOf(media?.cameraTrack) : null,
    screen,
    mic: liveOf(media?.micTrack),
    screenAudio: screen ? liveOf(media?.screenAudioTrack) : null,
  };
};

const trackOf = (state, endpoint, slot) => {
  const { remote, session } = state;
  if (session?.relayFor?.(endpoint)) {
    return session.receiver(endpoint, slot)?.track ?? null;
  }
  return remote?.get(endpoint)?.[slot] ?? null;
};

const remoteTracks = (state, person) => {
  const track = (slot) => trackOf(state, person.endpoint, slot);
  const hasCamera = person.camera === true;
  const screen = person.screen === true ? liveOf(track('screen')) : null;
  return {
    camera: hasCamera ? shownOf(track('camera')) : null,
    screen,
    mic: liveOf(track('mic')),
    screenAudio: screen ? liveOf(track('screenAudio')) : null,
  };
};

const memberOf = (state, person) => {
  const { endpoint, media, speech } = state;
  const local = person.endpoint === endpoint;
  const nick = (local && state.nick) || person.nick;
  const fallback = local ? t('call.you') : t('call.guest');
  const tracks = local ? localTracks(media) : remoteTracks(state, person);
  const heard = speech?.get(person.endpoint);
  return {
    endpoint: person.endpoint,
    nick: nick || fallback,
    label: userName(nick) || fallback,
    local,
    optOut: person.optOut === true,
    live: person.live === true,
    stage: person.stage !== false,
    camera: tracks.camera,
    screen: tracks.screen,
    windowShare: (local ? media : person)?.windowShare === true,
    mic: tracks.mic,
    screenAudio: tracks.screenAudio,
    level: heard?.level ?? 0,
    speaking: heard?.speaking === true,
  };
};

const membersOf = (state) => {
  const people = Array.isArray(state.people) ? state.people : [];
  const hasSelf = people.some((item) => item.endpoint === state.endpoint);
  const self = { endpoint: state.endpoint };
  const everyone = hasSelf || !state.endpoint ? people : people.concat([self]);
  const make = (person) => memberOf(state, person);
  return everyone.filter((person) => person.endpoint).map(make);
};

export { idOf, liveOf, shownOf, membersOf, trackOf };
