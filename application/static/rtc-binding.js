const PROTOCOL = 'metacom:rtc';
const FINGERPRINT =
  /^a=fingerprint:([A-Za-z0-9-]{1,16}) ([0-9A-Fa-f:]{1,160})$/;
const SDP_LIMIT = 65536;
const ACCEPTED = new Map([
  ['answerer', 'offer'],
  ['offerer', 'answer'],
]);
const SENT = new Map([
  ['answerer', 'answer'],
  ['offerer', 'offer'],
]);

const fingerprintOf = (sdp) => {
  if (typeof sdp !== 'string' || sdp.length > SDP_LIMIT) return '';
  let found = '';
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith('a=fingerprint:')) continue;
    const match = FINGERPRINT.exec(line);
    if (match === null) return '';
    const value = `${match[1].toLowerCase()} ${match[2].toUpperCase()}`;
    if (found !== '' && found !== value) return '';
    found = value;
  }
  return found;
};

const createFingerprints = ({ localId, remoteId, role }) => {
  let local = '';
  let remote = '';
  let generation = '';

  const reset = () => {
    local = '';
    remote = '';
    generation = '';
  };

  const sent = (message) => {
    const { description } = message ?? {};
    if (!description || local !== '') return;
    if (description.type !== SENT.get(role)) return;
    local = fingerprintOf(description.sdp);
    if (role === 'offerer') generation = message.generation ?? '';
  };

  const received = (message) => {
    const { description } = message ?? {};
    if (!description || remote !== '') return;
    if (message.protocol !== PROTOCOL) return;
    if (message.source !== remoteId || message.target !== localId) return;
    if (description.type !== ACCEPTED.get(role)) return;
    const { generation: given } = message;
    if (typeof given !== 'string' || given === '') return;
    if (role === 'offerer' && given !== generation) return;
    remote = fingerprintOf(description.sdp);
  };

  const read = () => {
    if (local === '' || remote === '') return null;
    return { local, remote };
  };

  return { reset, sent, received, read };
};

export { fingerprintOf, createFingerprints };
