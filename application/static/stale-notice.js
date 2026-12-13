const ABSENCE_TEXT = 'This device was away longer than 30 days';
const HORIZON_TEXT = `This device missed the server's recent-change window`;
const UNSENT_TEXT = 'Local changes are being reconciled';

const staleLines = (stale) => {
  if (!stale) return [];
  const lines = [stale.reason === 'horizon' ? HORIZON_TEXT : ABSENCE_TEXT];
  if (stale.unsent) lines.push(UNSENT_TEXT);
  return lines;
};

const staleText = (stale) => staleLines(stale).join('. ');

const QUIET_PERIOD = 60 * 60 * 1000;

const createStaleAnnouncer = (options) => {
  const { show, hide, now = Date.now, quiet = QUIET_PERIOD } = options;
  const silenced = new Map();
  let episode = null;

  const isQuiet = (reason) => {
    const at = silenced.get(reason);
    return at !== undefined && now() - at < quiet;
  };

  const update = (stale) => {
    if (!stale) {
      if (!episode) return;
      silenced.set(episode.reason, now());
      if (episode.shown) hide();
      episode = null;
      return;
    }
    const text = staleText(stale);
    if (episode?.reason === stale.reason) {
      if (episode.text === text) return;
      episode.text = text;
      if (episode.shown) show(text);
      return;
    }
    if (episode?.shown) hide();
    episode = { reason: stale.reason, text, shown: false };
    if (isQuiet(stale.reason)) return;
    episode.shown = true;
    show(text);
  };

  const dismiss = () => {
    if (!episode?.shown) return;
    episode.shown = false;
    silenced.set(episode.reason, now());
    hide();
  };

  return { update, dismiss };
};

const sameStale = (left, right) =>
  left?.reason === right?.reason &&
  left?.since === right?.since &&
  left?.unsent === right?.unsent;

const watchStale = (storage, { stale, recovered }) => {
  const onStale = ({ reason, since, unsent }) =>
    stale({ reason, since, unsent });
  const onRecovered = (event) => recovered(event);
  storage.on('stale', onStale);
  storage.on('recovered', onRecovered);
  return () => {
    storage.off('stale', onStale);
    storage.off('recovered', onRecovered);
  };
};

export { staleLines, staleText, sameStale, watchStale };
export { createStaleAnnouncer, QUIET_PERIOD };
