import { hasExactKeys } from './canonical.js';
import { isHex64 } from './ids.js';

const INNER_SUFFIXES = ['.localhost', '.local', '.internal'];
const INNER_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
];
const V4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const MAPPED = [0, 0, 0, 0, 0, 0xffff];
const NAT64 = [0x64, 0xff9b, 0, 0, 0, 0];
const INNER_V6 = [[0, 0, 0, 0, 0], [0x64, 0xff9b, 1], [0x2002]];

const numberOf = (address) =>
  address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

const isInnerV4 = (value) =>
  INNER_V4.some((range) => {
    const size = 2 ** (32 - range[1]);
    const first = numberOf(range[0]);
    return value >= first && value < first + size;
  });

const groupsOf = (address) => {
  const halves = address.split('::');
  const head = halves[0] === '' ? [] : halves[0].split(':');
  const rest = halves[1] ?? '';
  const tail = rest === '' ? [] : rest.split(':');
  const gap = halves.length > 1 ? 8 - head.length - tail.length : 0;
  const zeros = new Array(gap).fill('0');
  return head.concat(zeros, tail).map((group) => parseInt(group, 16));
};

const startsWith = (groups, prefix) =>
  prefix.every((group, at) => groups[at] === group);

// Mapped and NAT64 forms are as their IPv4 address; loopback, other IPv4
// forms, unique local, link and site local and multicast are inner
const isInnerV6 = (address) => {
  const groups = groupsOf(address);
  const v4 = groups[6] * 65536 + groups[7];
  const isEmbedded = startsWith(groups, MAPPED) || startsWith(groups, NAT64);
  if (isEmbedded) return isInnerV4(v4);
  if (INNER_V6.some((prefix) => startsWith(groups, prefix))) return true;
  const first = groups[0];
  const isUnique = (first & 0xfe00) === 0xfc00;
  const isLink = (first & 0xff80) === 0xfe80;
  return isUnique || isLink || first >= 0xff00;
};

const isInnerHost = (hostname) => {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[')) return isInnerV6(host.slice(1, -1));
  if (V4.test(host)) return isInnerV4(numberOf(host));
  const isNamed = INNER_SUFFIXES.some((suffix) => host.endsWith(suffix));
  return isNamed || !host.includes('.');
};

const isInner = (endpoint) => {
  try {
    return isInnerHost(new URL(endpoint).hostname);
  } catch {
    return true;
  }
};

// An address in the person's own network is reached only from a node
// that is itself there
const isReachable = (endpoint, here = '') =>
  !isInner(endpoint) || (here !== '' && isInner(here));

const originOf = (endpoint) => {
  if (typeof endpoint !== 'string' || endpoint.length > 256) {
    throw new TypeError('Invalid node endpoint');
  }
  const url = new URL(endpoint);
  const local =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]';
  const secure =
    url.protocol === 'https:' || (local && url.protocol === 'http:');
  if (
    !secure ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('Use the HTTPS origin of the node');
  }
  return url.origin;
};

const isReplica = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

const isHome = (home) => {
  if (!hasExactKeys(home, ['endpoint', 'fingerprint', 'replica'])) return false;
  const { endpoint, fingerprint, replica } = home;
  if (!isHex64(fingerprint) || !isReplica(replica)) return false;
  try {
    return originOf(endpoint) === endpoint;
  } catch {
    return false;
  }
};

const sameHome = (a, b) =>
  a.endpoint === b.endpoint &&
  a.fingerprint === b.fingerprint &&
  a.replica === b.replica;

export { originOf, isReplica, isHome, sameHome, isReachable };
