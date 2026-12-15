// pairing: add a device you are holding. The new device makes its own key, which never leaves it; an existing device that may grant approves it
// after the person confirms the SAME six digits appear on both screens. Portable (core + identity + access).
//
// COMMIT, THEN REVEAL (as ZRTP and Matrix's emoji check do). Six digits can be matched by trying about a million keys, so a code computed from
// what one message carries protects nothing. Each side must fix its half before it learns the other's:
//   1. new device -> approver    request     its public key and a COMMITMENT (a hash over the key and a secret it keeps)
//   2. approver   -> new device  challenge   a fresh random number, sent only once the commitment is held
//   3. new device -> approver    reveal      the secret; the approver checks it against the commitment
// Both then derive the code from the key, the secret, the approver's key and the number. Someone in the middle must commit before the number
// that decides the code exists, so their one try matches with a chance of one in a million, and a miss is visible to the person.
// That holds only while each side takes ONE partner: a new device answers one challenge, an approval takes one request. Call startApproval
// when the person asks to add a device, never by itself for a request that arrives (each new approval is a new try for whoever sent it).
//
//   new device:  const j = startJoin()                    send j.payload (or show it as a QR code)
//                const { reveal, code, approver } = j.answer(challenge)      send reveal, show code
//   approver:    const s = startApproval(approverKey)     const challenge = s.receive(payload)
//                const { code, pub } = s.open(reveal)
//                approve(h, s, { writer, scope, rights, confirmCode })       confirmCode: what the person reads on the NEW device
// The request expires; the approver must actually hold the right to grant what it grants.
import * as core from './core.mjs';
import { generateKey } from './identity.mjs';
import { grantCap, canGrant, toB64u, fromB64u } from './access.mjs';

const MAX_AGE_MS = 10 * 60 * 1000;
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const rnd = (n) => hex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const fail = (code, msg) => new core.PharosError(code, msg);
const digits = (s) => String(s || '').replace(/\D/g, '');
// every field but `at` has a fixed length, so joining with '|' is unambiguous
const digest = (fields) => core.sha256(new TextEncoder().encode(['pharos-join/2', ...fields].join('|')));
const commitOf = (pub, at, secret) => hex(digest(['commit', pub, at, secret]));
/** internal, exported for tests: the six digits both screens show */
export function _codeFor({ pub, at, secret, by, nonce }) {
  const d = digest(['code', pub, at, secret, by, nonce]);
  const s = String((((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0) % 1000000).padStart(6, '0');
  return `${s.slice(0, 3)} ${s.slice(3)}`;
}

const H64 = /^[0-9a-f]{64}$/, H32 = /^[0-9a-f]{32}$/;
const MESSAGES = {
  'pharos-join': { what: 'a join request', fields: { pub: H64, commit: H64, at: /./ } },
  'pharos-join-challenge': { what: 'a join challenge', fields: { commit: H64, by: H64, nonce: H32 } },
  'pharos-join-reveal': { what: 'a join reveal', fields: { commit: H64, secret: H32 } },
};
const write = (type, body) => `${type}:2:${toB64u(JSON.stringify(body))}`;
function read(type, message) {
  const { what, fields } = MESSAGES[type];
  const m = new RegExp(`^${type}:(\\d+):([A-Za-z0-9_-]+)$`).exec(String(message));
  if (!m) throw fail('BAD_JOIN', `not ${what}`);
  if (m[1] === '1') throw fail('OLD_JOIN', `this is ${what} from an older version, whose code could be forged: update that device and start again`);
  let b; try { b = m[1] === '2' ? JSON.parse(fromB64u(m[2])) : null; } catch (err) { b = null; }
  if (!b || !Object.entries(fields).every(([k, re]) => typeof b[k] === 'string' && re.test(b[k]))) throw fail('BAD_JOIN', `not ${what} (malformed)`);
  return b;
}
const outside = (at, now, maxAgeMs) => { const age = now - Date.parse(at); return age > maxAgeMs || age < -60000; };
const expired = () => fail('JOIN_EXPIRED', 'this join request has expired or is not valid now: ask the new device to start again');

/** the new device's side: -> { key, payload, answer(challenge) -> { reveal, code, approver } } */
export function startJoin({ now = Date.now() } = {}) {
  const key = generateKey(), secret = rnd(16), at = new Date(now).toISOString(), commit = commitOf(key.pub, at, secret);
  let partner = null;
  return {
    key,
    payload: write('pharos-join', { pub: key.pub, commit, at }),
    answer(challenge) {
      const c = read('pharos-join-challenge', challenge);
      if (c.commit !== commit) throw fail('BAD_JOIN', 'this challenge answers a different request');
      if (partner && (partner.by !== c.by || partner.nonce !== c.nonce)) throw fail('ALREADY_ANSWERED', 'this device has already answered a different challenge: do not approve anything; start again');
      partner = { by: c.by, nonce: c.nonce };
      return { reveal: write('pharos-join-reveal', { commit, secret }), code: _codeFor({ pub: key.pub, at, secret, ...partner }), approver: c.by };
    },
  };
}

/** read a request. `expired` says whether it is outside its validity window at `now`. It has no code: that needs the challenge and the reveal. */
export function inspectJoin(payload, { now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
  const b = read('pharos-join', payload);
  if (Number.isNaN(Date.parse(b.at))) throw fail('BAD_JOIN', 'not a join request (malformed)');
  return { pub: b.pub, commit: b.commit, at: b.at, expired: outside(b.at, now, maxAgeMs) };
}

const APPROVALS = new WeakMap(); // session -> what it has seen; only startApproval can make one

/** the approver's side, for ONE request: -> { receive(payload) -> challenge, open(reveal) -> { pub, code } } */
export function startApproval(approverKey) {
  const state = { key: approverKey, request: null, challenge: null, opened: null };
  const session = {
    receive(payload, { now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
      const r = inspectJoin(payload, { now, maxAgeMs });
      if (r.expired) throw expired();
      const held = state.request;
      if (held && (held.pub !== r.pub || held.commit !== r.commit || held.at !== r.at)) throw fail('JOIN_BUSY', 'this approval already has a request: to take another, the person starts again');
      if (!held) { state.request = r; state.challenge = write('pharos-join-challenge', { commit: r.commit, by: approverKey.pub, nonce: rnd(16) }); }
      return state.challenge;
    },
    open(reveal) {
      const r = state.request;
      if (!r) throw fail('NO_REQUEST', 'there is no request to open yet');
      const v = read('pharos-join-reveal', reveal);
      if (v.commit !== r.commit || commitOf(r.pub, r.at, v.secret) !== r.commit) throw fail('COMMIT_MISMATCH', 'the new device\'s key and secret are not what was committed to: do not approve (someone may be in the middle)');
      const { by, nonce } = read('pharos-join-challenge', state.challenge);
      state.opened = { pub: r.pub, code: _codeFor({ pub: r.pub, at: r.at, secret: v.secret, by, nonce }) };
      return { ...state.opened };
    },
  };
  APPROVALS.set(session, state);
  return session;
}

export function approve(h, session, { writer, scope = '*', rights = ['read', 'write'], until = null, confirmCode, now = Date.now(), maxAgeMs = MAX_AGE_MS, roots = {} } = {}) {
  const state = APPROVALS.get(session);
  if (!state) throw fail('BAD_APPROVAL', 'approve needs the approval from startApproval, after it has received a request and opened the reveal');
  const j = state.opened;
  if (!j) throw fail('NOT_REVEALED', 'the new device has not revealed its secret yet: there is no code to confirm');
  if (outside(state.request.at, now, maxAgeMs)) throw expired();
  if (!confirmCode) throw fail('NEEDS_CODE', 'confirm the code shown on the new device before approving');
  if (digits(confirmCode) !== digits(j.code)) throw fail('CODE_MISMATCH', 'the code does not match the one on the new device: do not approve (someone may be in the middle)');
  if (!canGrant(h, state.key.pub, { writer, scope, rights, until }, { roots })) throw fail('NOT_ALLOWED', 'this device is not allowed to grant that (it may grant only within its own limits)');
  return { entry: grantCap(h, state.key, { subject: j.pub, writer, scope, rights, until }), code: j.code };
}
