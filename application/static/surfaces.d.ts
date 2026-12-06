interface PrejoinDevice {
  kind: 'camera' | 'mic' | 'speaker';
  id: string;
}

interface JoinState {
  disabled: boolean;
  label: string;
}

interface PreviewState {
  track: MediaStreamTrack | null;
  name: string;
  color: string;
}

interface DeviceLists {
  cameras: MediaDeviceInfo[];
  cameraId: string;
  mics: MediaDeviceInfo[];
  micId: string;
  speakers: MediaDeviceInfo[];
  speakerId: string;
  canSink: boolean;
  cameraMissing: boolean;
  micMissing: boolean;
}

interface CallPrejoin extends HTMLElement {
  prepare(title: string, hasNick: boolean): void;
  title: string;
  readonly nick: string | null;
  setNote(text: string): void;
  setLevel(level: number): void;
  paintPreview(view: PreviewState): void;
  fillDevices(media: DeviceLists): void;
  setDevices(media: DeviceLists): void;
  setJoin(state: JoinState): void;
  paintToggles(media: DeviceLists): void;
}

interface LiveState {
  text: string;
  title: string;
}

interface OptOutState {
  hidden: boolean;
  pressed: boolean;
  text: string;
}

interface OwnRecording {
  state: string;
  text: string;
}

interface CallView extends HTMLElement {
  prepare(title: string, sharing: HTMLElement, bar: HTMLElement): void;
  title: string;
  setDuration(text: string): void;
  setNote(text: string): void;
  setPrompt(text: string): void;
  setBackstage(shown: boolean): void;
  setLive(state: LiveState): void;
  setOthersRecording(text: string): void;
  paintOwnRecording(view: OwnRecording): void;
  setOptOut(state: OptOutState): void;
  retainCameras(endpoints: Set<string>): Map<string, CallTile>;
  retainScreens(endpoints: Set<string>): Map<string, CallTile>;
  addTile(tile: CallTile): void;
  tile(endpoint: string, slot: string): CallTile | null;
  remoteTiles(self: string): CallTile[];
  showReaction(endpoint: string, text: string): void;
  paintSpeaking(levelOf: (endpoint: string) => Speaking): void;
  paintStats(describe: (tile: CallTile) => StatsPaint | null): void;
  place(
    result: { tiles: { id: string }[]; layout: string; inset?: number },
    pin: string,
  ): void;
  box(inset?: number): { width: number; height: number };
  watchSize(callback: () => void): boolean;
  unwatchSize(): void;
  enterFullscreen(
    endpoint: string,
    slot: string,
    notice: (text: string) => void,
  ): Promise<void>;
}

interface Speaking {
  speaking: boolean;
  level: number;
}

interface StatsPaint {
  shown: boolean;
  text: string;
  local: boolean;
  count: number;
}

interface CameraPaint {
  track: MediaStreamTrack | null;
  name: string;
  color: string;
  line: string;
  local: boolean;
  poor: boolean;
  order: number;
}

interface CallTile extends HTMLElement {
  readonly videoAspect: number;
  readonly endpoint: string;
  readonly slot: string;
  initialize(endpoint: string, local: boolean, slot?: string): void;
  paintCamera(view: CameraPaint): void;
  paintScreen(track: MediaStreamTrack | null, text: string): void;
  setSpeaking(speaking: boolean, level: number): void;
  paintStats(view: StatsPaint): void;
  showReaction(text: string): void;
  clearVideo(): void;
}

interface MiniPaint {
  endpoint: string;
  local: boolean;
  track: MediaStreamTrack | null;
  name: string;
  color: string;
  label?: string;
  speaking: boolean;
  level: number;
}

interface MiniCall extends HTMLElement {
  readonly endpoint: string;
  prepare(): void;
  paint(view: MiniPaint): void;
  setSpeaking(speaking: boolean, level: number): void;
  paintToggles(media: DeviceLists): void;
  setSoundBlocked(blocked: boolean): void;
  showReaction(text: string): void;
  conceal(hidden: boolean): void;
}

interface PipCall extends MiniCall {
  paintToggles(media: DeviceLists, raised: boolean): void;
}

interface PeoplePaint {
  people: {
    endpoint: string;
    nick: string;
    stage?: boolean;
    optOut?: boolean;
  }[];
  hands: Map<string, number>;
  isAdmin: boolean;
  locked: boolean;
  policy: string;
  lobby: { endpoint: string; nick: string }[];
  showCopy: boolean;
  optedOut: boolean;
  joinBackstage: boolean;
}

interface CallPeople extends HTMLElement {
  paint(view: PeoplePaint): void;
}

interface CaptureControl {
  checked: boolean;
  disabled: boolean;
}

interface CapturePanel extends HTMLElement {
  readonly preview: HTMLElement | null;
  bind(handlers: {
    click: (event: MouseEvent) => void;
    change: (event: Event) => void;
  }): void;
  release(): void;
  paintSources(state: Record<string, CaptureControl>): void;
  summary: string;
  note: string;
}

interface IncomingCall extends HTMLElement {
  prepare(nick: string): void;
  setNotice(text: string): void;
}

interface CallLobby extends HTMLElement {
  prepare(): void;
}

interface Knock {
  endpoint: string;
  nick: string;
}

interface CallKnocks extends HTMLElement {
  paint(items: Knock[]): void;
}

interface StreamDraft {
  id?: string;
  name: string;
  url: string;
  token: string;
  bitrate: number;
}

interface StreamDestination {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

interface StreamDestinations extends HTMLElement {
  readDraft(): StreamDraft;
  paint(view: {
    destinations: StreamDestination[];
    status: (id: string) => string;
    isActive: boolean;
    draft: StreamDraft | null;
    note: string;
  }): void;
}

interface CallAction {
  action: string;
  endpoint?: string;
  slot?: string;
}

declare global {
  interface HTMLElementTagNameMap {
    'xxii-prejoin': CallPrejoin;
    'xxii-call-lobby': CallLobby;
    'xxii-call-view': CallView;
    'xxii-call-tile': CallTile;
    'xxii-mini-call': MiniCall;
    'xxii-pip-call': PipCall;
    'xxii-incoming-call': IncomingCall;
    'xxii-call-people': CallPeople;
    'xxii-call-knocks': CallKnocks;
    'xxii-call-card': HTMLElement;
    'xxii-recording-card': HTMLElement;
    'xxii-capture-panel': CapturePanel;
    'xxii-stream-destinations': StreamDestinations;
  }

  interface HTMLElementEventMap {
    'xxii-prejoin-device': CustomEvent<PrejoinDevice>;
    'xxii-call-action': CustomEvent<CallAction>;
  }
}

export {};
