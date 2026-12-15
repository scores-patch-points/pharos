// recovery: get back in after losing every device. Portable (core + identity + access).
// The account's root key has a 32-byte seed. Two ways back, both offline and neither involving a server:
//   - a RECOVERY KEY: the seed written as groups of Crockford base32 with a checksum, shown once for the person to save;
//   - HELPERS: the seed split by Shamir's scheme over GF(256): any `threshold` of the `shares` rebuild it, fewer reveal nothing.
// The log only ever records that recovery exists (threshold, helper NAMES, the root's public key); no seed, key string or share is written
// anywhere. With neither, nothing can be recovered: nobody holds a copy that could be used to reset it.
import * as core from './core.mjs';
import { keyFromSeed } from './identity.mjs';
import { grantCap, revoke } from './access.mjs';

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const hexToBytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
const bytesToHex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const check = (bytes, n) => core.sha256(bytes).slice(0, n);
const fail = (code, msg) => new core.PharosError(code, msg);

function b32(bytes) { let bits = 0, acc = 0, out = ''; for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { out += ALPHA[(acc >> (bits - 5)) & 31]; bits -= 5; } } if (bits) out += ALPHA[(acc << (5 - bits)) & 31]; return out; }
function unb32(s) { let bits = 0, acc = 0; const out = []; for (const ch of s) { const v = ALPHA.indexOf(ch); if (v < 0) throw fail('BAD_RECOVERY_KEY', `unexpected character "${ch}"`); acc = (acc << 5) | v; bits += 5; if (bits >= 8) { out.push((acc >> (bits - 8)) & 255); bits -= 8; } } return Uint8Array.from(out); }

/** the seed (64 hex) as the string a person saves: XXXX-XXXX-... with a checksum */
export function formatRecoveryKey(seedHex) {
  const seed = hexToBytes(seedHex); const raw = new Uint8Array([...seed, ...check(seed, 3)]);
  return b32(raw).match(/.{1,4}/g).join('-');
}
/** read it back; tolerant of case, spaces, hyphens and O/I/L look-alikes; a typo or short key is refused */
export function parseRecoveryKey(text) {
  const s = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const raw = unb32(s);
  if (raw.length < 35) throw fail('BAD_RECOVERY_KEY', 'recovery key is incomplete (too short): check you copied all of it');
  const seed = raw.slice(0, 32), sum = raw.slice(32, 35); const want = check(seed, 3);
  if (sum.some((b, i) => b !== want[i])) throw fail('BAD_RECOVERY_KEY', 'recovery key checksum does not match: there is a typo');
  return bytesToHex(seed);
}

// ---- Shamir over GF(256), polynomial 0x11b ------------------------------------------------------------------------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); x &= 255; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inv = (a) => EXP[255 - LOG[a]];
const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const keyId = (seed) => bytesToHex(core.sha256(seed).slice(0, 4));
const sum8 = (s) => bytesToHex(core.sha256(enc(s)).slice(0, 2));
const enc = (s) => new TextEncoder().encode(s);

/** split a 32-byte seed (hex) into `shares` strings, any `threshold` of which rebuild it */
export function split(seedHex, { threshold, shares, random = rnd }) {
  if (!(threshold >= 2 && shares >= threshold && shares <= 255)) throw fail('BAD_SPLIT', 'need 2 <= threshold <= shares <= 255');
  const seed = hexToBytes(seedHex), id = keyId(seed); const out = [];
  const coeffs = Array.from({ length: seed.length }, (_, i) => { const c = random(threshold - 1); return [seed[i], ...c]; });
  for (let x = 1; x <= shares; x++) {
    const ys = coeffs.map((c) => { let y = 0; for (let k = c.length - 1; k >= 0; k--) y = mul(y, x) ^ c[k]; return y; });
    const body = `pharos-share:1:${threshold}:${x}:${bytesToHex(Uint8Array.from(ys))}:${id}`;
    out.push(`${body}:${sum8(body)}`);
  }
  return out;
}
function parseShare(s) {
  const m = /^(pharos-share:1:(\d+):(\d+):([0-9a-f]+):([0-9a-f]{8})):([0-9a-f]{4})$/.exec(String(s).trim());
  if (!m) throw fail('BAD_SHARE', 'not a share');
  if (sum8(m[1]) !== m[6]) throw fail('BAD_SHARE', 'share was tampered with or mistyped (its checksum does not match)');
  return { threshold: +m[2], x: +m[3], ys: hexToBytes(m[4]), id: m[5] };
}
/** rebuild the seed (hex) from at least `threshold` shares of one split */
export function combine(list) {
  const sh = list.map(parseShare);
  if (new Set(sh.map((s) => s.id)).size > 1) throw fail('MIXED_SHARES', 'these shares belong to different keys (mixed sets)');
  const t = sh[0].threshold; const uniq = [...new Map(sh.map((s) => [s.x, s])).values()];
  if (uniq.length < t) throw fail('NOT_ENOUGH', `need ${t} different shares, have ${uniq.length}`);
  const use = uniq.slice(0, t), out = new Uint8Array(use[0].ys.length);
  for (let i = 0; i < out.length; i++) {
    let acc = 0; // Lagrange interpolation at x = 0
    for (let a = 0; a < t; a++) { let num = 1, den = 1; for (let b = 0; b < t; b++) if (a !== b) { num = mul(num, use[b].x); den = mul(den, use[a].x ^ use[b].x); } acc ^= mul(use[a].ys[i], mul(num, inv(den))); }
    out[i] = acc;
  }
  const seed = bytesToHex(out);
  if (keyId(out) !== sh[0].id) throw fail('BAD_SHARE', 'shares do not rebuild a matching key (one is tampered with)');
  return seed;
}

// ---- in the log: only that recovery exists ---------------------------------------------------------------------
export function ensureKinds(h) {
  if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'recovery')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:recovery', body: { name: 'recovery', cell: 'DEF·Pattern' } });
}
/** record that recovery exists and hand back the secrets ONCE: { recoveryKey, shares:{helperName: shareString} }. Nothing secret is written. */
export function setup(h, rootKey, { threshold = 2, helpers = [] } = {}) {
  if (helpers.length && !(threshold >= 2 && threshold <= helpers.length)) throw fail('BAD_SPLIT', 'threshold must be at least 2 and at most the number of helpers');
  ensureKinds(h);
  const seed = rootKey.priv.slice(0, 64);
  const shares = helpers.length ? Object.fromEntries(split(seed, { threshold, shares: helpers.length }).map((s, i) => [helpers[i], s])) : {};
  core.weave(h, { cell: 'DEF·Pattern', kind: 'recovery', addr: `recovery:${rootKey.pub.slice(0, 16)}`, body: { root: rootKey.pub, threshold, helpers, keyId: keyId(hexToBytes(seed)) } });
  return { recoveryKey: formatRecoveryKey(seed), shares };
}
/** rebuild the root key from the recovery key or from helpers' shares; refuses anything that is not this space's root */
export function recover(h, { recoveryKey, shares }) {
  const cfg = core.entries(h).filter((e) => e.kind === 'recovery').at(-1);
  if (!cfg) throw fail('NO_RECOVERY', 'no recovery was set up for this space: it cannot be recovered (nobody holds a copy to reset it)');
  const seed = recoveryKey ? parseRecoveryKey(recoveryKey) : combine(shares || []);
  const key = keyFromSeed(seed);
  if (key.pub !== cfg.body.root) throw fail('WRONG_KEY', 'this key does not match this space (not this space\'s account key)');
  return key;
}
/** with the restored root: admit a new device, and revoke lost ones */
export function admitNewDevice(h, rootKey, { subject, writer, scope = '*', rights = ['read', 'write', 'grant'] }) { return grantCap(h, rootKey, { subject, writer, scope, rights }); }
/** what a lost device had revoked stays revoked; `{ undo: true }` if it was in the wrong hands and that should lapse */
export function revokeDevices(h, rootKey, pubs, { undo = false } = {}) {
  const out = []; for (const e of core.entries(h)) if (e.kind === 'capability' && pubs.includes(e.body.subject)) out.push(revoke(h, rootKey, e.id, 'lost device', { undo }));
  return out;
}
