import { canonicalText, parseCanonical } from './canonical.js';
import { isRandomId } from './ids.js';
import {
  encodeInvitation,
  invitationLink,
  parseInvitation,
  parseInvitationLink,
  codeTarget,
  formatCode,
  parseCode,
} from './pairing-invitation.js';
import { review } from './pairing-session.js';
import { isTerminal } from './pairing.js';

const OFFER_MAX = 512;

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const isDone = (flow) => {
  if (flow === null) return true;
  const status = flow.role === 'relay' ? flow.status : flow.session.status;
  return status === 'ready' || isTerminal(status);
};

const termsView = (terms) => {
  if (terms === null) return null;
  return { perms: terms.perms.slice(), history: terms.history };
};

const needsOf = (session) => {
  if (session.mode !== 'sas') return 'optional';
  return session.method === 'fingerprint' ? 'fingerprint' : 'sas';
};

const flowView = (flow) => {
  const base = {
    role: flow.role,
    id: flow.id,
    transport: flow.transport.kind,
    method: flow.method,
    origin: flow.origin,
    expires: flow.exp,
    notice: flow.notice,
    enrolled: flow.enrolled,
    resuming: flow.resuming === true,
  };
  if (flow.role === 'relay') {
    const { status, error } = flow;
    return { ...base, status, error, material: flow.material };
  }
  const found = review(flow.session);
  const waiting = found.status === 'created' && flow.role === 'admin';
  return {
    ...base,
    status: found.status,
    error: found.error,
    mode: found.mode,
    needs: needsOf(flow.session),
    material: waiting ? flow.material : null,
    user: found.user,
    userRows: found.userRows,
    sas: found.sas,
    self: found.self,
    peer: found.peer,
    rev: found.rev,
    terms: termsView(found.terms),
    policy: found.policy,
    merge: flow.mergeReview?.counts,
    approved: found.approved,
    peerApproved: found.peerApproved,
  };
};

const offerText = (flow) =>
  canonicalText({ v: 1, id: flow.id, origin: flow.origin, exp: flow.exp });

const readOffer = (text, origin, t) => {
  if (typeof text !== 'string' || text.length > OFFER_MAX) {
    throw coded('pairing/offer');
  }
  const record = parseCanonical(text, OFFER_MAX);
  const isShape = record.v === 1 && isRandomId(record.id);
  if (!isShape || record.origin !== origin) throw coded('pairing/offer');
  if (!Number.isSafeInteger(record.exp) || record.exp <= t) {
    throw coded('pairing/expired');
  }
  return record;
};

const targetOf = (args, origin, t) => {
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (text.startsWith('xxii1:')) {
    return { invite: parseInvitation(text, t) };
  }
  if (text.includes('#pair=')) {
    const hash = text.slice(text.indexOf('#'));
    const full = text.startsWith('#') ? `${origin}/${hash}` : text;
    return { invite: parseInvitationLink(full, { origin, now: t }) };
  }
  const code = parseCode(text !== '' ? text : String(args.code ?? ''));
  return { code, target: codeTarget({ origin }) };
};

const materialOf = (invite, code) => {
  const link = invite.method === 'link' ? invitationLink(invite) : null;
  return {
    qr: invite.method === 'qr' ? encodeInvitation(invite) : link,
    link,
    code: code === null ? null : formatCode(code),
  };
};

export { coded, isDone, flowView, offerText, readOffer, targetOf, materialOf };
