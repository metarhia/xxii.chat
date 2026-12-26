const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MEDIA_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_SDP_BYTES = 65_536;
const MAX_ICE_BYTES = 2_048;

const { isIntegerInRange } = metarhia.metautil;

const matches = (value, pattern) =>
  typeof value === 'string' && pattern.test(value);

const bounded = (value, limit) =>
  typeof value === 'string' &&
  value.length <= limit &&
  Buffer.byteLength(value, 'utf8') <= limit;

const provided = (value) => value !== null && value !== undefined;

// A Metacom RTC frame from `source` to `target`, as the node relays it
const frameOf = (message, source, to) => {
  const { target, generation, protocol, version } = message ?? {};
  if (
    protocol !== 'metacom:rtc' ||
    version !== 1 ||
    message.source !== source ||
    target !== to ||
    target === source ||
    !matches(generation, GENERATION)
  ) {
    return null;
  }
  const { description, candidate, media } = message;
  const frame = { protocol, version, source, target, generation };
  if (description !== undefined) {
    const { type, sdp } = description ?? {};
    if (
      candidate !== undefined ||
      (type !== 'offer' && type !== 'answer') ||
      !bounded(sdp, MAX_SDP_BYTES) ||
      sdp.length === 0
    ) {
      return null;
    }
    frame.description = { type, sdp };
    if (media !== undefined) {
      if (type !== 'offer' || !media || typeof media !== 'object') return null;
      const entries = Object.entries(media);
      if (
        Array.isArray(media) ||
        entries.length === 0 ||
        entries.length > 8 ||
        !entries.every(
          ([mid, slot]) => matches(mid, MEDIA_ID) && matches(slot, MEDIA_ID),
        )
      ) {
        return null;
      }
      frame.media = Object.fromEntries(entries);
    }
    return frame;
  }
  if (media !== undefined) return null;
  const {
    candidate: line,
    sdpMid,
    sdpMLineIndex,
    usernameFragment,
  } = candidate ?? {};
  if (
    !bounded(line, MAX_ICE_BYTES) ||
    (provided(sdpMid) && !bounded(sdpMid, 64)) ||
    (provided(sdpMLineIndex) && !isIntegerInRange(sdpMLineIndex, 0, 65_535)) ||
    (provided(usernameFragment) && !bounded(usernameFragment, 256))
  ) {
    return null;
  }
  frame.candidate = {
    candidate: line,
    sdpMid,
    sdpMLineIndex,
    usernameFragment,
  };
  return frame;
};

({ frameOf });
