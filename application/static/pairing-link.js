import { parseInvitation, parseInvitationLink } from './pairing-invitation.js';
import { parseCode, linkFragment } from './pairing-invitation.js';

const PAIR_KEY = '#pair=';
const QR_PREFIX = 'xxii1:';

const takePairFragment = (
  where = globalThis.location,
  past = globalThis.history,
) => {
  const hash = where?.hash ?? '';
  if (!hash.startsWith(PAIR_KEY)) return '';
  past.replaceState(past.state, '', where.pathname + where.search);
  return hash;
};

const inviteOf = (text, origin, now) => {
  if (text.startsWith(QR_PREFIX)) return parseInvitation(text, now);
  if (!text.includes(PAIR_KEY)) return null;
  const isFragment = text.startsWith('#');
  const full = isFragment ? `${origin}/${linkFragment(text)}` : text;
  return parseInvitationLink(full, { now });
};

const inspectText = (input, origin, now = Date.now()) => {
  const text = typeof input === 'string' ? input.trim() : '';
  if (text === '') return { kind: 'empty' };
  try {
    const invite = inviteOf(text, origin, now);
    if (invite === null) return { kind: 'code', code: parseCode(text) };
    return {
      kind: 'invite',
      origin: invite.origin,
      isHere: invite.origin === origin,
      expires: invite.exp,
    };
  } catch (error) {
    return { kind: 'invalid', code: error?.code ?? 'invite/invalid' };
  }
};

export { PAIR_KEY, takePairFragment, inspectText };
