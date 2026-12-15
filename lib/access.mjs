// access: who may do what, where, until when. Capabilities are ordinary entries; a delegation can only NARROW what its grantor holds.
// Portable (core + identity). Builds on identity.mjs (signatures over entry ids); this adds scope, rights, expiry and invite links.
//
//   capability   DEF·Pattern   body { subject, writer, scope:[prefix...], rights:[read|write|grant], from, until, grantedBy, sig }
//                sig = sign(grantedBy, "pharos-cap/1\n<log>\n<subject>\n<writer>\n<scopes>\n<rights>\n<from>\n<until>")
// An entry COUNTS iff a valid signature by key K vouches for it and K is a root, or holds a valid capability that
//   - lets it speak as the entry's writer, - has the write right, - covers the entry's address, - was live at the entry's own time.
// A capability is valid iff its signature is right and its grantor is a root, or holds a valid grant-capability that covers it
// (scope, rights, writer, from and until all within the grantor's). Revoking (retracting) one kills everything delegated from it.
// What a revocation takes away is the GRANT, the grantor's signature over that text, so every entry carrying it goes, copies included.
// A revocation stops counting only if its signer is put out by one that holds whatever happens (a root's, or one nobody contests). So a
// key may revoke itself, and keys that revoke each other are ALL out until a root revokes one of them.
// A revocation therefore counts only while its signer is entitled: revoke() has the revoker revoke the signer's victims too, to keep them out.
// Time is judged at the ENTRY's `at`, so an expired key does not unwrite what it legitimately wrote. `at` is a device clock: this bounds
// honest mistakes and old keys, not a writer who lies about the time; stronger needs a checkpoint authority.
import * as core from './core.mjs';
import { generateKey, keyFromSeed, signBytes, verifyBytes, covers, signIds, isLine } from './identity.mjs';

const enc = (s) => new TextEncoder().encode(s);
// base64url without Buffer, so invite links work in a browser as well as in Node (the format is the same)
export const toB64u = (str) => { const bytes = new TextEncoder().encode(str); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const fromB64u = (b64) => { const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))); };
const arr = (x) => (Array.isArray(x) ? x : [x]);
const RIGHTS = ['read', 'write', 'grant'];

export function ensureKinds(h) {
  if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'capability')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:capability', body: { name: 'capability', cell: 'DEF·Pattern' } });
}
// msg() is plain text: a newline between fields, a comma between list items, nothing escaped. A value holding a separator, or one that
// prints like another ('' like null, a one-item list like its item, [''] like []), would let one signature be read as two different
// grants. Such values are never signed and never accepted; the signed format is unchanged. LIMIT: a comma scope that is ALREADY signed
// (by a copy without this check) can still be presented split, and the split holds no comma. Only a new signed format could tell.
const isTime = (v) => v == null || (isLine(v) && v !== '');
/** the first field of a capability that is not safe to sign, or null */
function unclear(c) {
  if (!isLine(c.subject)) return 'subject';
  if (!isLine(c.writer)) return 'writer';
  if (!c.scope.every((s) => isLine(s) && s !== '' && !s.includes(','))) return 'scope';
  if (!c.rights.every((r) => RIGHTS.includes(r))) return 'rights';
  if (!isTime(c.from)) return 'from';
  if (!isTime(c.until)) return 'until';
  return null;
}
const msgText = (log, c) => `pharos-cap/1\n${log}\n${c.subject}\n${c.writer}\n${[...c.scope].sort().join(',')}\n${[...c.rights].sort().join(',')}\n${c.from || ''}\n${c.until || ''}`;
const msg = (log, c) => enc(msgText(log, c));
// Who may revoke is judged on what the signed text says, read the one way it may now be signed (a comma always separates), so an entry
// that cuts or types the same text differently neither widens nor narrows who that is.
const items = (list) => { const t = [...list].sort().join(','); return t ? t.split(',') : []; };
const said = (c) => ({ subject: `${c.subject}`, writer: `${c.writer}`, scope: items(c.scope), rights: items(c.rights), from: `${c.from || ''}` || null, until: `${c.until || ''}` || null });

/** weave a capability: `grantor` ({pub, priv}) lets `subject` speak as `writer` (a name or 'prefix.*') on addresses starting with `scope`, with `rights` */
export function grantCap(h, grantor, { subject, writer, scope = '*', rights = ['read', 'write'], from = null, until = null }) {
  if (!rights.every((r) => RIGHTS.includes(r))) throw new core.PharosError('BAD_RIGHTS', `rights must be among ${RIGHTS.join(', ')}`);
  const c = { subject, writer, scope: arr(scope), rights: [...rights], from, until, grantedBy: grantor.pub };
  const bad = unclear(c);
  if (bad) throw new core.PharosError('BAD_CAP', `${bad} cannot be signed: text without a newline, and a scope item may not be empty or hold a comma`);
  ensureKinds(h);
  c.sig = signBytes(grantor.priv, msg(h.name, c));
  return core.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: `capability:${subject.slice(0, 16)}:${c.sig.slice(0, 12)}`, body: c });
}
/**
 * revoke: retract the capability entry, which takes the grant it carries out of every entry (and everything delegated from it), signed by
 * `key`, which must be a root, the grantor, the subject itself, or a holder of a covering grant right.
 * It does not undo what the keys it puts out had revoked: `key` takes those over, revoking each itself, so nobody gets back in.
 * `undo: true` lets them lapse instead, for a key that was stolen or misused; choose it the first time, a take-over stays.
 * `roots` are the ones `key` believes: a root can leave them out, anyone else must pass them or nothing is taken over.
 */
export function revoke(h, key, capEntryId, why = 'revoked', { roots = { [key.pub]: true }, undo = false } = {}) {
  const theirs = undo ? [] : wouldLapse(h, roots, key, capEntryId);
  for (const id of theirs) retraction(h, key, id, `still revoked: ${why}`); // first, so that no part of this log lets anyone back
  return retraction(h, key, capEntryId, why);
}
function retraction(h, key, capEntryId, why) {
  const e = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${capEntryId.slice(0, 12)}`, of: [capEntryId], body: { why } });
  signIds(h, key, [e.id]); // sign ONLY the retraction: a revoker must not endorse everyone else's entries
  return e;
}

const scopeCovers = (parent, child) => child.every((s) => parent.some((p) => p === '*' || (s !== '*' && s.startsWith(p))));
const narrows = (d, c) => scopeCovers(d.scope, c.scope) && c.rights.every((r) => d.rights.includes(r)) && covers(d.writer, c.writer)
  && (d.until == null || (c.until != null && c.until <= d.until)) && (d.from == null || (c.from != null && c.from >= d.from));

function validFrom(capEntries, roots) {
  const valid = []; const isRoot = (pub) => !!roots[pub];
  for (let changed = true; changed;) {
    changed = false;
    for (const e of capEntries) {
      if (valid.includes(e)) continue;
      const c = e.body;
      if (isRoot(c.grantedBy) || valid.some((d) => d.body.subject === c.grantedBy && d.body.rights.includes('grant') && narrows(d.body, c))) { valid.push(e); changed = true; }
    }
  }
  return valid;
}

// Everything is computed from ALL entries, never from core.fold: a retraction only takes effect if it is itself authorised.
// read() takes the log in and checks signatures (only those naming `wanted` ids, if given); judge() says what is revoked.
function read(h, wanted = null) {
  const all = core.entries(h);
  const vouched = new Map();
  for (const s of all.filter((e) => e.kind === 'signature' && e.body && Array.isArray(e.body.ids) && (!wanted || e.body.ids.some((id) => wanted.has(id))))) {
    const valid = verifyBytes(s.body.key, enc(`pharos-sig/1\n${h.name}\n${[...s.body.ids].sort().join('\n')}`), s.body.sig);
    for (const id of s.body.ids) (vouched.get(id) || vouched.set(id, []).get(id)).push({ key: s.body.key, valid });
  }
  // Every capability entry its grantor really signed, and the grant it carries. Only a clear one can grant; a revocation may name any.
  // An entry around a signature takes no key to make, so a revocation is held against the grant, never against one entry id.
  const signed = new Map(), grantOf = new Map();
  for (const e of all) {
    if (e.kind !== 'capability' || !e.body || !Array.isArray(e.body.scope) || !Array.isArray(e.body.rights)) continue;
    let text; try { text = msgText(h.name, e.body); } catch (err) { continue; } // a field that cannot be printed was never signed
    if (verifyBytes(e.body.grantedBy, enc(text), e.body.sig)) { signed.set(e.id, e); grantOf.set(e.id, JSON.stringify([e.body.grantedBy, text])); }
  }
  const capEntries = [...signed.values()].filter((e) => !unclear(e.body));
  const retracts = all.filter((e) => e.kind === 'retract');
  return { all, vouched, signed, grantOf, capEntries, retracts };
}

/** `heeds(retraction, key, grant)` may set a signature aside */
function judge({ vouched, signed, grantOf, capEntries, retracts }, roots, heeds = () => true) {
  const standingWithout = (gone) => validFrom(capEntries.filter((c) => !gone.has(grantOf.get(c.id))), roots);
  // the grants (not entry ids) that some revocation is entitled to take away while exactly `gone` are out of force
  const revocableWithout = (gone) => {
    const caps = standingWithout(gone), out = new Set(), holds = (key) => caps.some((d) => d.body.subject === key);
    for (const r of retracts) for (const t of r.of) {
      const target = signed.get(t); if (!target) continue;
      const grant = said(target.body);
      const may = (vouched.get(r.id) || []).filter((x) => x.valid && heeds(r, x.key, grant)).some((x) => roots[x.key] || ((x.key === target.body.grantedBy || x.key === grant.subject) && holds(x.key)) || caps.some((d) => d.body.subject === x.key && d.body.rights.includes('grant') && narrows(d.body, grant)));
      if (may) out.add(grantOf.get(t));
    }
    return out;
  };
  // A revocation can remove the very right it, or one that answers it, was made with, so there may be no answer that agrees with itself.
  // Two bounds close in instead: `sure` is revoked even with every doubtful grant gone, `revoked` is all that no sure one prevents.
  // Where they stay apart the grant is out. `sure` only grows, so this ends; the result depends on the set of entries, not their order.
  let sure = new Set(), revoked = revocableWithout(sure);
  for (let next; (next = revocableWithout(revoked)).size > sure.size;) { sure = next; revoked = revocableWithout(sure); }
  return { sure, revoked, standing: standingWithout(revoked) };
}

function analyse(h, roots) {
  const log = read(h);
  const caps = judge(log, roots).standing.map((e) => ({ id: e.id, ...e.body }));
  return { all: log.all, vouched: log.vouched, caps, retracts: log.retracts };
}

// ---- what a revocation would otherwise undo --------------------------------------------------------------------------------------
// every entry `from` had seen, directly or through others: its id covers them, so none can have been made after it
function seenBy(byId, from) {
  const seen = new Set(), queue = [from];
  while (queue.length) { const e = queue.pop(); for (const id of [...e.seen, ...e.of]) if (!seen.has(id) && byId.has(id)) { seen.add(id); queue.push(byId.get(id)); } }
  return seen;
}
// Judge as if no key had left. A key that gave up a grant is not thereby shown to have been wrong before, so its leaving is set aside,
// but only for what every such departure had already seen: what it signs afterwards, however it is dressed, stays doubtful.
function asIfNoneHadLeft({ all, vouched, signed, retracts }) {
  const byId = new Map(all.map((e) => [e.id, e])), left = new Map();
  for (const r of retracts) for (const x of vouched.get(r.id) || []) {
    if (x.valid && r.of.some((t) => signed.has(t) && said(signed.get(t).body).subject === x.key)) (left.get(x.key) || left.set(x.key, []).get(x.key)).push(seenBy(byId, r));
  }
  return (r, key, grant) => grant.subject !== key && (left.get(key) || []).every((seen) => seen.has(r.id));
}
// One entry for each grant that `key` revoking `capEntryId` would bring back: out now on the word of somebody that revocation puts out.
// Only what is certain is kept. In a fight nothing is, so whoever the root sides with comes back by itself.
function wouldLapse(h, roots, key, capEntryId) {
  const all = core.entries(h);
  const caps = new Set(all.filter((e) => e.kind === 'capability').map((e) => e.id));
  const revocations = new Set(all.filter((e) => e.kind === 'retract' && e.of.some((t) => caps.has(t))).map((e) => e.id));
  // a root's revocation never lapses, so unless somebody else has revoked something there is nothing to check
  if (!all.some((s) => s.kind === 'signature' && s.body && Array.isArray(s.body.ids) && !roots[s.body.key] && s.body.ids.some((id) => revocations.has(id)))) return [];
  const log = read(h, revocations), now = judge(log, roots), stayed = judge(log, roots, asIfNoneHadLeft(log));
  const kept = [...log.grantOf].filter(([, grant]) => now.revoked.has(grant) && (now.sure.has(grant) || stayed.sure.has(grant)));
  const taken = new Map(); // grant -> an entry carrying it
  // taking one over can silence what it had revoked itself, so look again until nothing more would come back
  for (let more = true; more;) {
    const next = { id: 'next', of: [capEntryId, ...taken.values()] };
    const then = judge({ ...log, retracts: [...log.retracts, next], vouched: new Map(log.vouched).set(next.id, [{ key: key.pub, valid: true }]) }, roots);
    more = false;
    for (const [id, grant] of kept) if (!taken.has(grant) && !then.revoked.has(grant)) { taken.set(grant, id); more = true; }
  }
  return [...taken.values()];
}

/** @param roots { <pub>: true } keys believed from the start (all rights, everywhere). @returns { counted:Set<id>, uncounted:[{id, why}], caps } */
export function verifyAccess(h, { roots = {} } = {}) {
  const { all, vouched, caps, retracts } = analyse(h, roots);
  const counted = new Set(), uncounted = [];
  for (const e of all) {
    if (e.kind === 'signature' || e.kind === 'capability' || e.kind === 'device-key') continue;
    const v = vouched.get(e.id) || [];
    if (!v.length) { uncounted.push({ id: e.id, why: 'unsigned' }); continue; }
    if (!v.some((x) => x.valid)) { uncounted.push({ id: e.id, why: 'bad signature' }); continue; }
    let best = { stage: 0, why: 'signer not authorized' }, ok = false;
    for (const x of v.filter((y) => y.valid)) {
      if (roots[x.key]) { ok = true; break; }
      for (const c of caps.filter((k) => k.subject === x.key)) {
        let st = 1, why = 'key may not speak as this writer';
        if (covers(c.writer, e.by)) { st = 2; why = 'key has no write right';
          if (c.rights.includes('write')) { st = 3; why = 'outside the key\'s scope';
            if (scopeCovers(c.scope, [e.addr])) {
              if (c.from && e.at < c.from) { st = 4; why = 'capability not yet valid'; } else if (c.until && e.at > c.until) { st = 4; why = 'capability expired'; } else { ok = true; break; } } } }
        if (st > best.stage) best = { stage: st, why };
      }
      if (ok) break;
    }
    if (ok) counted.add(e.id); else uncounted.push({ id: e.id, why: best.why });
  }
  // a retraction of data takes effect only if it counted; capability retractions were handled above (and are authorised separately)
  const gone = new Set(); for (const r of retracts) if (counted.has(r.id)) for (const t of r.of) gone.add(t);
  for (const id of gone) counted.delete(id);
  return { counted, uncounted: uncounted.filter((u) => !gone.has(u.id)), caps };
}

/** may `pub` grant exactly this capability right now? (a root can; others only within a valid grant-capability that covers it) */
export function canGrant(h, pub, { writer, scope = '*', rights = ['read', 'write'], from = null, until = null }, { roots = {} } = {}) {
  if (roots[pub]) return true;
  const probe = { writer, scope: arr(scope), rights, from, until };
  return analyse(h, roots).caps.some((d) => d.subject === pub && d.rights.includes('grant') && narrows(d, probe));
}

/** may this key read addresses starting with `addr`? (the question key distribution asks before sealing a scope key to a device) */
export function canRead(h, pub, addr, { roots = {}, at = new Date().toISOString() } = {}) {
  if (roots[pub]) return true;
  return analyse(h, roots).caps.some((c) => c.subject === pub && c.rights.includes('read') && scopeCovers(c.scope, [addr]) && (!c.from || at >= c.from) && (!c.until || at <= c.until));
}

// ---- invite links ----------------------------------------------------------------------------------------------------
// A link carries a fresh key that the issuer has granted (with the right to grant down). Whoever holds the link can add ONE device of their
// own, under a name they pick, with at most what the link allows. Revoke the invite's capability and every device it admitted stops counting.
// A link cannot be limited to a single use by the log alone (that needs agreement); expiry and revocation are the controls.
export function createInvite(h, issuer, { scope, rights = ['read', 'write'], writer, until = null }) {
  if (!writer || !writer.endsWith('*')) throw new core.PharosError('BAD_INVITE', 'writer must be a prefix pattern like "friends.*"');
  const k = generateKey();
  const entry = grantCap(h, issuer, { subject: k.pub, writer, scope, rights: [...new Set([...rights, 'grant'])], until });
  const body = { log: h.name, seed: k.priv.slice(0, 64), pub: k.pub, writer, scope: arr(scope), rights, until };
  return { link: `pharos-invite:1:${toB64u(JSON.stringify(body))}`, pub: k.pub, entryId: entry.id };
}
export function parseInvite(link) {
  const m = /^pharos-invite:1:([A-Za-z0-9_-]+)$/.exec(String(link));
  if (!m) throw new core.PharosError('BAD_INVITE', 'not an invite link');
  const b = JSON.parse(fromB64u(m[1]));
  if (!b.seed || !b.pub || !b.writer) throw new core.PharosError('BAD_INVITE', 'incomplete invite');
  return b;
}
/** the redeemer adds their device under `name` (the invite key signs the grant). Returns the capability entry. */
export function redeem(h, link, { name, device }) {
  const b = parseInvite(link);
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(String(name))) throw new core.PharosError('BAD_NAME', 'name must be 1-32 letters, digits, - or _');
  const k = keyFromSeed(b.seed);
  if (k.pub !== b.pub) throw new core.PharosError('BAD_INVITE', 'invite key does not match');
  return grantCap(h, k, { subject: device, writer: b.writer.slice(0, -1) + name, scope: b.scope, rights: b.rights, until: b.until });
}
