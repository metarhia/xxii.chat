const SETTINGS = new Set(['app-settings', 'call-settings']);
const DEVICE_STATE = new Set(['read-marks', 'drafts', 'blocked-contacts']);
const MAX_SUMMARY = 160;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

const isOff = (data) =>
  Object.values(data).some((register) => register?.$lww?.value === false);

const kindOf = (delta) => {
  if (DEVICE_STATE.has(delta.entity)) return 'device-state';
  if (SETTINGS.has(delta.entity)) return 'settings';
  const deleted = delta.data.deleted?.$lww?.value;
  return deleted > 0 || isOff(delta.data) ? 'delete' : 'put';
};

const timeOf = (data) => {
  let time = null;
  for (const register of Object.values(data)) {
    const value = register?.$lww?.time;
    if (Number.isFinite(value) && (time === null || value > time)) {
      time = value;
    }
  }
  return time;
};

const summaryOf = (delta) => {
  const names = Object.keys(delta.data).sort().join(', ');
  return `${delta.entity} ${delta.target}: ${names}`.slice(0, MAX_SUMMARY);
};

const describeDelta = ({ plaintext, header }) => {
  if (header.type !== 'delta') return { kind: header.type, targets: [] };
  const delta = JSON.parse(decoder.decode(plaintext));
  return {
    kind: kindOf(delta),
    targets: [delta.target],
    summary: summaryOf(delta),
    time: timeOf(delta.data),
  };
};

const rewriteDelta = (stamp) => (input) => {
  const { plaintext, header, opId } = input;
  if (header.type !== 'delta') {
    const error = new Error('recovery/unsupported');
    error.code = 'recovery/unsupported';
    throw error;
  }
  const delta = JSON.parse(decoder.decode(plaintext));
  const at = stamp();
  const data = {};
  const direct = header.scope.startsWith('direct:');
  for (const [name, register] of Object.entries(delta.data)) {
    const value = direct && name === 'op' ? opId : register?.$lww?.value;
    data[name] = { $lww: { value, ...at } };
  }
  const next = { id: `p-${opId}`, entity: delta.entity, target: delta.target };
  return encoder.encode(JSON.stringify({ ...next, data }));
};

export { kindOf, describeDelta, rewriteDelta };
