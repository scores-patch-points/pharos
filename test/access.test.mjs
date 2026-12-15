// access: scoped, expiring capabilities with rights, delegation that can only narrow, and bearer invite links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';

const mk = (writer, name = 'space') => {
  const h = P.open(name, { writer, store: P.memoryStore() });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};
const say = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { a: addr } });
const why = (r, id) => r.uncounted.find((u) => u.id === id)?.why;
const ROOT = () => { const k = I.generateKey(); return { k, roots: { [k.pub]: true } }; };
const iso = (ms) => new Date(Date.now() + ms).toISOString();

test('1. a write capability counts inside its scope only; read-only never counts as a write', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), ro = I.generateKey(), h = mk('bob');
  A.grantCap(h, root, { subject: dev.pub, writer: 'bob', scope: 'proj:1/', rights: ['read', 'write'] });
  A.grantCap(h, root, { subject: ro.pub, writer: 'bob', scope: 'proj:1/', rights: ['read'] });
  const inside = say(h, 'proj:1/a'), outside = say(h, 'proj:2/a');
  I.signNew(h, dev); const r1 = A.verifyAccess(h, { roots });
  assert.ok(r1.counted.has(inside.id)); assert.equal(why(r1, outside.id), 'outside the key\'s scope');
  const h2 = mk('bob'); A.grantCap(h2, root, { subject: ro.pub, writer: 'bob', scope: 'proj:1/', rights: ['read'] });
  const e = say(h2, 'proj:1/a'); I.signNew(h2, ro);
  assert.equal(why(A.verifyAccess(h2, { roots }), e.id), 'key has no write right');
});

test('2. expiry and start time are honoured, judged at the entry\'s own time (an expired key does not unwrite history)', () => {
  const { k: root, roots } = ROOT(), a = I.generateKey(), b = I.generateKey(), h = mk('bob');
  A.grantCap(h, root, { subject: a.pub, writer: 'bob', scope: '*', rights: ['write'], until: iso(-1000) });
  A.grantCap(h, root, { subject: b.pub, writer: 'bob', scope: '*', rights: ['write'], from: iso(60000) });
  const e1 = say(h, 'x:1'); I.signNew(h, a); const e2 = say(h, 'x:2'); I.signNew(h, b);
  const r = A.verifyAccess(h, { roots });
  assert.equal(why(r, e1.id), 'capability expired'); assert.equal(why(r, e2.id), 'capability not yet valid');
  const h2 = mk('bob'); const c = I.generateKey();
  A.grantCap(h2, root, { subject: c.pub, writer: 'bob', scope: '*', rights: ['write'], until: iso(60000) });
  const e3 = say(h2, 'x:3'); I.signNew(h2, c);
  assert.ok(A.verifyAccess(h2, { roots }).counted.has(e3.id));
});

test('3. delegation can only narrow: scope, rights, writer and expiry', () => {
  const { k: root, roots } = ROOT(), lead = I.generateKey(), sub = I.generateKey(), h = mk('team.bob');
  A.grantCap(h, root, { subject: lead.pub, writer: 'team.*', scope: 'proj:1/', rights: ['read', 'write', 'grant'], until: iso(100000) });
  const narrower = A.grantCap(h, lead, { subject: sub.pub, writer: 'team.bob', scope: 'proj:1/x/', rights: ['write'], until: iso(50000) });
  const ok = say(h, 'proj:1/x/a'); I.signNew(h, sub);
  assert.ok(A.verifyAccess(h, { roots }).counted.has(ok.id));
  for (const [label, over] of [['wider scope', { scope: 'proj:2/' }], ['more rights', { rights: ['write', 'read'] }], ['other writer', { writer: 'other.bob' }], ['longer life', { until: iso(900000) }]]) {
    const hh = mk(over.writer ? 'other.bob' : 'team.bob'); const s2 = I.generateKey(); // an entry by the writer the wider grant would allow
    A.grantCap(hh, root, { subject: lead.pub, writer: 'team.*', scope: 'proj:1/', rights: ['write', 'grant'], until: iso(100000) }); // no read right to hand down
    A.grantCap(hh, lead, { subject: s2.pub, writer: 'team.bob', scope: 'proj:1/x/', rights: ['write'], until: iso(50000), ...over });
    const e = say(hh, over.scope || 'proj:1/x/a'); I.signNew(hh, s2);
    assert.ok(!A.verifyAccess(hh, { roots }).counted.has(e.id), `${label} must not count`);
  }
  void narrower;
});

test('4. a holder without the grant right cannot grant anything', () => {
  const { k: root, roots } = ROOT(), w = I.generateKey(), x = I.generateKey(), h = mk('bob');
  A.grantCap(h, root, { subject: w.pub, writer: 'bob', scope: '*', rights: ['read', 'write'] });
  A.grantCap(h, w, { subject: x.pub, writer: 'bob', scope: '*', rights: ['write'] });
  const e = say(h, 'x:1'); I.signNew(h, x);
  assert.equal(why(A.verifyAccess(h, { roots }), e.id), 'signer not authorized');
});

test('5. a capability for one writer name cannot vouch for another writer', () => {
  const { k: root, roots } = ROOT(), d = I.generateKey(), h = mk('alice');
  A.grantCap(h, root, { subject: d.pub, writer: 'bob', scope: '*', rights: ['write'] });
  const e = say(h, 'x:1'); I.signNew(h, d);
  assert.equal(why(A.verifyAccess(h, { roots }), e.id), 'key may not speak as this writer');
});

test('6. revoking a capability kills it and everything delegated from it', () => {
  const { k: root, roots } = ROOT(), lead = I.generateKey(), sub = I.generateKey(), h = mk('bob');
  const g = A.grantCap(h, root, { subject: lead.pub, writer: 'bob', scope: '*', rights: ['write', 'grant'] });
  A.grantCap(h, lead, { subject: sub.pub, writer: 'bob', scope: '*', rights: ['write'] });
  const e = say(h, 'x:1'); I.signNew(h, sub);
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id));
  A.revoke(h, root, g.id);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id));
});

test('7. a forged capability signature is ignored', () => {
  const { k: root, roots } = ROOT(), mallory = I.generateKey(), d = I.generateKey(), h = mk('bob');
  A.ensureKinds(h);
  P.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: 'capability:forged', body: { subject: d.pub, writer: 'bob', scope: ['*'], rights: ['write'], from: null, until: null, grantedBy: root.pub, sig: I.signBytes(mallory.priv, new TextEncoder().encode('x')) } });
  const e = say(h, 'x:1'); I.signNew(h, d);
  assert.equal(why(A.verifyAccess(h, { roots }), e.id), 'signer not authorized');
});

test('8. invite link: the redeemer picks a name and is in, within the link\'s limits; revoking the invite ends it', () => {
  const { k: root, roots } = ROOT(), h = mk('owner');
  const inv = A.createInvite(h, root, { scope: 'space/', rights: ['read', 'write'], writer: 'friends.*', until: iso(86400000) });
  assert.match(inv.link, /^pharos-invite:1:/);
  const dana = I.generateKey(), cap = A.redeem(h, inv.link, { name: 'dana', device: dana.pub });
  assert.ok(cap, 'redeemed');
  const hd = mk('friends.dana'); // the redeemer's own replica, holding the same grants
  P.appendTo(hd, 'friends.dana.phr', P.entries(h).filter((e) => e.kind === 'capability' || e.kind === 'kind'));
  const ok = say(hd, 'space/hello'), bad = say(hd, 'private/diary'); I.signNew(hd, dana);
  const r = A.verifyAccess(hd, { roots });
  assert.ok(r.counted.has(ok.id)); assert.equal(why(r, bad.id), 'outside the key\'s scope');
  assert.throws(() => A.redeem(h, inv.link, { name: '../evil', device: I.generateKey().pub }), /name/);
  assert.equal(A.canRead(hd, dana.pub, 'space/x', { roots }), true); assert.equal(A.canRead(hd, dana.pub, 'private/x', { roots }), false);
  const inviteCap = P.entries(h).find((e) => e.kind === 'capability' && e.body.subject === inv.pub);
  A.revoke(hd, root, inviteCap.id);
  assert.ok(!A.verifyAccess(hd, { roots }).counted.has(ok.id), 'revoking the invite ends its redeemers');
});

test('9. a doctored invite cannot widen what the issuer granted', () => {
  const { k: root, roots } = ROOT(), h = mk('owner');
  const inv = A.createInvite(h, root, { scope: 'space/', rights: ['read', 'write'], writer: 'friends.*' });
  const body = JSON.parse(Buffer.from(inv.link.split(':')[2], 'base64url').toString()); body.scope = ['*']; body.rights = ['read', 'write', 'grant'];
  const doctored = `pharos-invite:1:${Buffer.from(JSON.stringify(body)).toString('base64url')}`;
  const swapped = { ...body, pub: I.generateKey().pub };
  assert.throws(() => A.redeem(h, `pharos-invite:1:${Buffer.from(JSON.stringify(swapped)).toString('base64url')}`, { name: 'x', device: I.generateKey().pub }), /does not match/);
  const eve = I.generateKey(); A.redeem(h, doctored, { name: 'eve', device: eve.pub });
  const he = mk('friends.eve'); P.appendTo(he, 'friends.eve.phr', P.entries(h).filter((e) => e.kind === 'capability' || e.kind === 'kind'));
  const e = say(he, 'private/diary'); I.signNew(he, eve);
  assert.ok(!A.verifyAccess(he, { roots }).counted.has(e.id));
});

test('10. a retraction nobody authorised does not revoke anything: unsigned, or signed by a key with no grant over the target', () => {
  const { k: root, roots } = ROOT(), d = I.generateKey(), rando = I.generateKey(), h = mk('bob');
  const g = A.grantCap(h, root, { subject: d.pub, writer: 'bob', scope: '*', rights: ['write'] });
  const e = say(h, 'x:1'); I.signNew(h, d);
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:forged', of: [g.id], body: { why: 'unsigned attack' } });
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'an unsigned retraction does nothing');
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:forged2', of: [g.id], body: { why: 'stranger' } }); I.signNew(h, rando);
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'a stranger\'s signed retraction does nothing');
  A.revoke(h, root, g.id);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'the root\'s does');
});

test('11. a holder of a covering grant right may revoke inside its scope; a holder of another scope may not', () => {
  const { k: root, roots } = ROOT(), lead = I.generateKey(), other = I.generateKey(), sub = I.generateKey(), h = mk('bob');
  A.grantCap(h, root, { subject: lead.pub, writer: 'bob', scope: 'proj:1/', rights: ['write', 'grant'] });
  A.grantCap(h, root, { subject: other.pub, writer: 'bob', scope: 'proj:9/', rights: ['write', 'grant'] });
  const g = A.grantCap(h, root, { subject: sub.pub, writer: 'bob', scope: 'proj:1/x/', rights: ['write'] });
  const e = say(h, 'proj:1/x/a'); I.signNew(h, sub);
  A.revoke(h, other, g.id); assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'a grant over another scope cannot revoke');
  A.revoke(h, lead, g.id); assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'a grant covering the target can');
});

test('12. invite links use plain base64url (no Node Buffer needed) and non-ASCII survives the round trip', () => {
  const { k: root } = ROOT(), h = mk('owner');
  const inv = A.createInvite(h, root, { scope: ['espace/é/'], rights: ['read'], writer: 'amis.*' });
  const b = A.parseInvite(inv.link); assert.deepEqual(b.scope, ['espace/é/']);
  assert.ok(/^pharos-invite:1:[A-Za-z0-9_-]+$/.test(inv.link), 'URL-safe, no padding');
  assert.equal(inv.link.split(':')[2], Buffer.from(JSON.stringify(b)).toString('base64url'), 'byte-identical to what Node\'s own base64url produces for the same JSON');
});

// ---- one signature, one meaning -------------------------------------------------------------------------------------
// The signed message is plain text: a newline between fields, a comma between list items, nothing escaped.
const entryFor = (h, body) => P.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: `capability:other:${body.sig.slice(0, 12)}`, body });
// what a signer that skips grantCap's checks would write: an older copy of pharos, or another program
const handSigned = (h, key, over) => {
  const c = { writer: 't', scope: ['x/'], rights: ['write'], from: null, until: null, ...over, grantedBy: key.pub };
  c.sig = I.signBytes(key.priv, new TextEncoder().encode(`pharos-cap/1\n${h.name}\n${c.subject}\n${c.writer}\n${[...c.scope].sort().join(',')}\n${[...c.rights].sort().join(',')}\n${c.from || ''}\n${c.until || ''}`));
  A.ensureKinds(h);
  return entryFor(h, c);
};

test('13. a grant for one folder with a comma in its name cannot be re-read as a grant over two', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), h = mk('t');
  let cap = null;
  try { cap = A.grantCap(h, root, { subject: dev.pub, writer: 't', scope: ['clients/doe,john/'], rights: ['write'] }); } catch (err) { assert.equal(err.code, 'BAD_CAP'); }
  if (cap) entryFor(h, { ...cap.body, scope: ['clients/doe', 'john/'] }); // the same signature, no key needed
  const e = say(h, 'clients/doe-roe/medical'); I.signNew(h, dev);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'a folder that was never granted');
  assert.equal(cap, null, 'the ambiguous grant is never signed');
});

test('14. a value that could be read two ways is never signed, and not accepted when another signer made it', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey();
  const base = { subject: dev.pub, writer: 't', scope: ['x/'], rights: ['write'] };
  const control = mk('t'); handSigned(control, root, base);
  assert.equal(A.verifyAccess(control, { roots }).caps.length, 1, 'control: hand signing is accepted when the values are clean');
  for (const [what, over] of [
    ['a comma in a scope', { scope: ['a/,b/'] }], ['a newline in a scope', { scope: ['a/\nb/'] }], ['an empty scope item', { scope: [''] }],
    ['a newline in the writer', { writer: 't\nu' }], ['a newline in the subject', { subject: `${dev.pub}\nu` }],
    ['a newline in from', { from: '2000\n2001' }], ['a newline in until', { until: '2998\n2999' }], ['an empty from', { from: '' }], ['an empty until', { until: '' }],
  ]) {
    const h = mk('t'), before = P.entries(h).length;
    assert.throws(() => A.grantCap(h, root, { ...base, ...over }), { code: 'BAD_CAP' }, `${what}: signed`);
    assert.equal(P.entries(h).length, before, `${what}: something was written`);
    handSigned(h, root, { ...base, ...over });
    assert.equal(A.verifyAccess(h, { roots }).caps.length, 0, `${what}: accepted`);
  }
});

test('15. lines cannot be moved from one field into another', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), h = mk('t');
  const signed = handSigned(h, root, { subject: dev.pub, writer: 't\nclients/', scope: ['notes/'], rights: ['read', 'write'] });
  entryFor(h, { ...signed.body, writer: 't', scope: ['clients/'], rights: ['notes/\nread', 'write'] }); // the same text, cut differently
  const e = say(h, 'clients/a'); I.signNew(h, dev);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id));
});

test('16. a copy that signs the same as an honest grant but says something else is ignored', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), h = mk('t');
  const nothing = A.grantCap(h, root, { subject: dev.pub, writer: 't', scope: [], rights: ['write'] });
  entryFor(h, { ...nothing.body, scope: [''] }); // [] and [''] sign alike, and '' is a prefix of every address
  const e = say(h, 'secret/a'); I.signNew(h, dev);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'a grant of nothing became a grant of everything');

  const until = '2999-01-01T00:00:00.000Z', h2 = mk('someone-else'), d2 = I.generateKey();
  const g = A.grantCap(h2, root, { subject: d2.pub, writer: 't', scope: ['x/'], rights: ['write'], until });
  for (const over of [{ writer: ['t'] }, { scope: [['x/']] }, { until: [until] }, { from: false }]) entryFor(h2, { ...g.body, ...over });
  const e2 = say(h2, 'x/a'); I.signNew(h2, d2);
  const r = A.verifyAccess(h2, { roots }); // a list where text belongs used to throw here
  assert.deepEqual(r.caps.map((c) => c.id), [g.id]);
  assert.equal(why(r, e2.id), 'key may not speak as this writer');
});

test('17. a delegate cannot outlive its own grant by signing "" as the end time', () => {
  const { k: root, roots } = ROOT(), lead = I.generateKey(), sub = I.generateKey(), h = mk('t');
  A.grantCap(h, root, { subject: lead.pub, writer: 't', scope: '*', rights: ['write', 'grant'], until: iso(-60000) });
  handSigned(h, lead, { subject: sub.pub, scope: ['*'], until: '' });
  const e = say(h, 'x/after'); I.signNew(h, sub);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id));
});

test('18. invites go through the same door: neither making nor redeeming one signs an ambiguous value', () => {
  const { k: root } = ROOT(), h = mk('owner');
  assert.throws(() => A.createInvite(h, root, { scope: ['a/,b/'], writer: 'friends.*' }), { code: 'BAD_CAP' });
  const inv = A.createInvite(h, root, { scope: 'space/', writer: 'friends.*' });
  const body = { ...A.parseInvite(inv.link), scope: ['space/a,space/b'] };
  assert.throws(() => A.redeem(h, `pharos-invite:1:${Buffer.from(JSON.stringify(body)).toString('base64url')}`, { name: 'x', device: I.generateKey().pub }), { code: 'BAD_CAP' });
  assert.throws(() => A.redeem(h, inv.link, { name: 'x', device: `${I.generateKey().pub}\nz` }), { code: 'BAD_CAP' });
});

// ---- a revocation names a grant, not one entry -----------------------------------------------------------------------
// The entry around a signature takes no key to make, so whatever is revoked must be the thing the grantor signed.
const copyOf = (h, e, tag, over = {}) => P.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: `capability:copy:${tag}`, body: { ...e.body, ...over } });
// a note vouched for by `key` and nothing else (signNew would also sign the retractions woven in the same replica)
const vouched = (h, key, addr) => { const e = say(h, addr); I.signIds(h, key, [e.id]); return e; };

test('19. a revoked grant stays revoked when the same grant is woven again: no key is needed to make a copy', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), h = mk('t');
  const g = A.grantCap(h, root, { subject: dev.pub, writer: 't', scope: ['x/', 'y/'], rights: ['read', 'write'] });
  const e = vouched(h, dev, 'x/a');
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'control: it counts before');
  A.revoke(h, root, g.id);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'control: revoked');
  const { from, until, ...unset } = g.body;
  for (const [tag, body] of [
    ['same', g.body], ['reordered', { ...g.body, scope: ['y/', 'x/'], rights: ['write', 'read'] }], ['extra-field', { ...g.body, note: 'again' }],
    ['no-from-until', unset], ['signature-respelled', { ...g.body, sig: g.body.sig.toUpperCase() }],
  ]) {
    P.weave(h, { cell: 'DEF·Pattern', kind: 'capability', addr: `capability:copy:${tag}`, body });
    const r = A.verifyAccess(h, { roots });
    assert.ok(!r.counted.has(e.id), `${tag}: counts again`);
    assert.deepEqual(r.caps, [], `${tag}: a capability came back`);
  }
  assert.equal(A.canRead(h, dev.pub, 'x/a', { roots }), false, 'no scope key would be sealed to it either');
});

test('20. so granting the very same thing again does not bring it back; a grant that says something new does', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), h = mk('t');
  const fields = { subject: dev.pub, writer: 't', scope: '*', rights: ['write'] };
  const g = A.grantCap(h, root, fields);
  A.revoke(h, root, g.id);
  const again = A.grantCap(h, root, fields);
  assert.notEqual(again.id, g.id, 'a new entry');
  const e = vouched(h, dev, 'x/a');
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'carrying the same signed text');
  A.grantCap(h, root, { ...fields, from: '2000-01-01T00:00:00.000Z' });
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'another signed text is another grant');
});

test('21. a revocation holds whichever entry of the grant it names, and what was delegated from it stays gone', () => {
  const { k: root, roots } = ROOT(), lead = I.generateKey(), sub = I.generateKey(), h = mk('t');
  const g = A.grantCap(h, root, { subject: lead.pub, writer: 't', scope: '*', rights: ['write', 'grant'] });
  A.grantCap(h, lead, { subject: sub.pub, writer: 't', scope: '*', rights: ['write'] });
  const twin = copyOf(h, g, 'twin');
  const e = vouched(h, sub, 'x/a');
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id));
  A.revoke(h, root, twin.id); // the copy, not the entry the grantor wove
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), 'the original entry went with it');
  copyOf(h, g, 'later');
  assert.deepEqual(A.verifyAccess(h, { roots }).caps, []);
  assert.equal(A.canGrant(h, lead.pub, { writer: 't', rights: ['write'] }, { roots }), false);
});

test('22. only that grant dies: other text from the same grantor, and the same text from another grantor, still count', () => {
  const { k: root, roots } = ROOT(), lead = I.generateKey(), dev = I.generateKey(), h = mk('t');
  A.grantCap(h, root, { subject: lead.pub, writer: 't', scope: '*', rights: ['write', 'grant'] });
  const fields = { subject: dev.pub, writer: 't', scope: 'x/', rights: ['write'] };
  const g = A.grantCap(h, root, fields);
  const other = A.grantCap(h, root, { ...fields, scope: 'y/' });
  const second = A.grantCap(h, lead, fields);
  A.revoke(h, root, g.id);
  const x = vouched(h, dev, 'x/a'), y = vouched(h, dev, 'y/a');
  const r = A.verifyAccess(h, { roots });
  assert.deepEqual(r.caps.filter((c) => c.subject === dev.pub).map((c) => c.id).sort(), [other.id, second.id].sort());
  assert.ok(r.counted.has(x.id)); assert.ok(r.counted.has(y.id));
});

test('23. a copy gives nobody a new way to revoke: retracting one unsigned, or as a stranger, does nothing', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), rando = I.generateKey(), h = mk('t');
  const g = A.grantCap(h, root, { subject: dev.pub, writer: 't', scope: '*', rights: ['write'] });
  const twin = copyOf(h, g, 'twin');
  const e = vouched(h, dev, 'x/a');
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:unsigned', of: [twin.id], body: { why: 'unsigned' } });
  A.revoke(h, rando, twin.id, 'stranger');
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id));
});

test('24. revoking a grant already signed with a comma in a scope also kills the split copies of it', () => {
  for (const who of ['the root', 'the grantor', 'a holder of a grant over every piece']) {
    const { k: root, roots } = ROOT(), lead = I.generateKey(), boss = I.generateKey(), dev = I.generateKey(), h = mk('t');
    A.grantCap(h, root, { subject: lead.pub, writer: 't', scope: '*', rights: ['write', 'grant'] });
    A.grantCap(h, root, { subject: boss.pub, writer: 't', scope: ['clients/', 'john/'], rights: ['write', 'grant'] });
    const old = handSigned(h, lead, { subject: dev.pub, scope: ['clients/doe,john/'] }); // by a copy of pharos without the check
    entryFor(h, { ...old.body, scope: ['clients/doe', 'john/'] });
    const e = vouched(h, dev, 'john/a');
    assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'control: the known limit, the split copy counts');
    A.revoke(h, { 'the root': root, 'the grantor': lead }[who] || boss, old.id); // the entry the person can see and meant
    assert.ok(!A.verifyAccess(h, { roots }).counted.has(e.id), `revoked by ${who}`);
  }
});

test('25. who may revoke is judged on the signed text, not on how the named entry cuts or types it', () => {
  const { k: root, roots } = ROOT(), boss = I.generateKey(), dev = I.generateKey(), h = mk('team.bob');
  A.grantCap(h, root, { subject: boss.pub, writer: 'team.*', scope: 'a/', rights: ['write', 'grant'] });
  const wide = A.grantCap(h, root, { subject: dev.pub, writer: 'team.bob', scope: ['a/x/', 'b/'], rights: ['write'] });
  const joined = copyOf(h, wide, 'joined', { scope: ['a/x/,b/'] }); // the same text, read as one folder under a/
  A.revoke(h, boss, joined.id);
  const e = vouched(h, dev, 'b/a');
  assert.ok(A.verifyAccess(h, { roots }).counted.has(e.id), 'a grant over a/ must not end a grant that also covers b/');
  const inside = A.grantCap(h, root, { subject: dev.pub, writer: 'team.bob', scope: 'a/y/', rights: ['write'] });
  const odd = copyOf(h, inside, 'odd', { writer: ['team.bob'] });
  const f = vouched(h, dev, 'a/y/a');
  A.revoke(h, boss, odd.id);
  assert.ok(!A.verifyAccess(h, { roots }).counted.has(f.id), 'a list where text belongs says the same thing');
});

test('26. capability entries whose fields cannot even be printed are ignored, retracted or not, not a crash', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), h = mk('t');
  const g = A.grantCap(h, root, { subject: dev.pub, writer: 't', scope: '*', rights: ['write'] });
  const odd = { toString: 1, valueOf: 1 };
  for (const [i, over] of [{ scope: [odd, 'x/'] }, { rights: [odd] }, { subject: odd }, { writer: odd }, { from: odd }, { until: odd }].entries()) {
    A.revoke(h, root, copyOf(h, g, `junk${i}`, over).id);
  }
  const e = vouched(h, dev, 'x/a');
  const r = A.verifyAccess(h, { roots });
  assert.deepEqual(r.caps.map((c) => c.id), [g.id]);
  assert.ok(r.counted.has(e.id));
});

// ---- a revocation that takes away the right to make it ---------------------------------------------------------------------------
// Two keys revoking each other, or a key revoking the grant it acts by, still takes effect. A revocation stops counting only when its
// signer is put out by someone it cannot drag down with it: the root, or a holder nobody is contesting.
const ADMIN = ['write', 'grant'];
// named keys in one log: cap() grants, drop(by, who) revokes who's latest grant, who() lists the keys that still hold something
const world = () => {
  const { k: root, roots } = ROOT(), h = mk('t'), keys = { root }, grants = {};
  const cap = (by, name, rights = ADMIN, over = {}) => {
    keys[name] ||= I.generateKey();
    return (grants[name] = A.grantCap(h, keys[by], { subject: keys[name].pub, writer: 't', scope: '*', rights, ...over }));
  };
  const drop = (by, name, entry = grants[name], how = {}) => A.revoke(h, keys[by], entry.id, `${by} removes ${name}`, { roots, ...how });
  const nameOf = (pub) => Object.keys(keys).find((n) => keys[n].pub === pub);
  const who = (log = h) => [...new Set(A.verifyAccess(log, { roots }).caps.map((c) => nameOf(c.subject)))].sort();
  return { h, roots, keys, grants, cap, drop, who };
};
const rooted = (...names) => { const w = world(); for (const n of names) w.cap('root', n); return w; };

test('27. two keys that revoke each other are both out, with what they delegated, until the root revokes one: then the other is back', () => {
  const w = rooted('a', 'b');
  w.cap('a', 'a2', ['write']); w.cap('b', 'b2', ['write']);
  const byA = vouched(w.h, w.keys.a, 'x/a'), byB = vouched(w.h, w.keys.b, 'x/b');
  const counts = () => { const r = A.verifyAccess(w.h, { roots: w.roots }); return [r.counted.has(byA.id), r.counted.has(byB.id)]; };
  w.drop('a', 'b');
  assert.deepEqual(counts(), [true, false], 'control: a removed b');
  assert.deepEqual(w.who(), ['a', 'a2'], 'control');
  w.drop('b', 'a'); // the removed key signs the remover out
  assert.deepEqual(counts(), [false, false], 'revoking back must not restore b, and takes a down too');
  assert.deepEqual(w.who(), []);
  for (const n of ['a', 'b']) {
    assert.equal(A.canRead(w.h, w.keys[n].pub, 'x/a', { roots: w.roots }), false, `${n}: no scope key would be sealed to it`);
    assert.equal(A.canGrant(w.h, w.keys[n].pub, { writer: 't', rights: ['write'] }, { roots: w.roots }), false, `${n}: cannot grant`);
  }
  w.drop('root', 'b');
  assert.deepEqual(w.who(), ['a', 'a2'], 'the root settles it: b stays out, a returns by itself');
  assert.deepEqual(counts(), [true, false]);
});

test('28. a holder revoking its own grant takes effect, with what it delegated', () => {
  const w = rooted('lead', 'peer');
  w.cap('lead', 'sub', ['write']);
  const e = vouched(w.h, w.keys.lead, 'x/a');
  w.drop('lead', 'lead');
  assert.ok(!A.verifyAccess(w.h, { roots: w.roots }).counted.has(e.id), 'its own work no longer counts');
  assert.deepEqual(w.who(), ['peer']);
});

test('29. any holder may give up its own grant, and only that one; without the grant right it still cannot remove anyone else', () => {
  const w = world();
  w.cap('root', 'dev', ['write']); w.cap('root', 'other', ['write']); w.cap('root', 'reader', ['read']);
  w.drop('dev', 'other'); w.drop('dev', 'reader');
  assert.deepEqual(w.who(), ['dev', 'other', 'reader'], 'control: somebody else\'s grant is not its to remove');
  w.drop('dev', 'dev'); w.drop('reader', 'reader');
  assert.deepEqual(w.who(), ['other']);
  const left = w.cap('root', 'two', ['write'], { scope: 'x/' }); w.cap('root', 'two', ['write'], { scope: 'y/' });
  const x = vouched(w.h, w.keys.two, 'x/a'), y = vouched(w.h, w.keys.two, 'y/a');
  w.drop('two', 'two', copyOf(w.h, left, 'mine', { subject: [w.keys.two.pub] })); // any entry carrying it, however it types the subject
  const r = A.verifyAccess(w.h, { roots: w.roots });
  assert.deepEqual([r.counted.has(x.id), r.counted.has(y.id)], [false, true]);
});

test('30. a delegate that revokes the grant it hangs from takes both down; revoking the delegate with the root brings the grantor back', () => {
  const w = rooted('boss');
  w.cap('boss', 'peer');
  w.drop('peer', 'boss');
  assert.deepEqual(w.who(), []);
  w.drop('root', 'peer');
  assert.deepEqual(w.who(), ['boss']);
});

test('31. a fight brings nobody back: while it is open every revocation either side signed holds', () => {
  const w = rooted('a', 'b', 'c');
  w.cap('root', 'thief', ['write']);
  w.drop('a', 'thief'); w.drop('a', 'b'); w.drop('b', 'c');
  assert.deepEqual(w.who(), ['a', 'c'], 'b is out, so what b revoked does not count');
  w.drop('b', 'a');
  assert.deepEqual(w.who(), [], 'now nobody can say a was right');
  w.drop('root', 'b');
  assert.deepEqual(w.who(), ['a', 'c'], 'and the thief stays out');
});

test('32. a holder that leaves does not bring back whoever it removed', () => {
  const w = rooted('a');
  w.cap('root', 'thief', ['write']);
  w.drop('a', 'thief'); w.drop('a', 'a');
  assert.deepEqual(w.who(), []);
});

test('33. rings of any size put every member out, and a long line of revocations is followed to its end', () => {
  const ring = rooted('a', 'b', 'c', 'd');
  ring.drop('a', 'b'); ring.drop('b', 'c'); ring.drop('c', 'a');
  assert.deepEqual(ring.who(), ['d'], 'three');
  const through = rooted('a', 'b');
  through.cap('a', 'a2');
  through.drop('a2', 'b'); through.drop('b', 'a');
  assert.deepEqual(through.who(), [], 'a ring that runs through a delegation');
  const names = Array.from({ length: 20 }, (_, i) => `k${String(i).padStart(2, '0')}`), line = rooted(...names);
  for (let i = 19; i > 0; i--) line.drop(names[i - 1], names[i], undefined, { undo: true }); // how they are judged, nothing taken over
  assert.deepEqual(line.who(), names.filter((_, i) => i % 2 === 0), 'each key is out only if the one before it is in');
});

const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const shuffled = (r, a) => { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const orders = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((rest) => [x, ...rest])));

test('34. the outcome does not depend on which revocation was made first, or on the order entries arrive in', () => {
  for (const order of orders([['a', 'b'], ['b', 'a'], ['b', 'c'], ['d', 'd']])) {
    const w = rooted('a', 'b', 'c', 'd', 'e');
    w.cap('a', 'a2', ['write']);
    for (const [by, name] of order) w.drop(by, name);
    assert.deepEqual(w.who(), ['e'], `made in the order ${order.join(' ')}`);
  }
  const w = rooted('a', 'b', 'c', 'd');
  w.cap('a', 'a2'); w.cap('c', 'c2', ['write']);
  for (const [by, name] of [['a', 'b'], ['b', 'a'], ['c', 'd'], ['a2', 'c2']]) w.drop(by, name);
  for (const n of Object.keys(w.grants)) vouched(w.h, w.keys[n], `x/${n}`);
  const seen = (log) => { const r = A.verifyAccess(log, { roots: w.roots }); return { counted: [...r.counted].sort(), caps: r.caps.map((c) => c.id).sort() }; };
  const want = seen(w.h);
  for (let seed = 1; seed <= 12; seed++) {
    const r = rng(seed), log = P.open('space', { writer: 'reader', store: P.memoryStore(), frame: false });
    shuffled(r, P.entries(w.h)).forEach((e, i) => P.appendTo(log, `s${i % 3}.phr`, [e]));
    assert.equal(P.entries(log).length, P.entries(w.h).length, 'control: everything arrived');
    assert.deepEqual(seen(log), want, `seed ${seed}`);
  }
});

// random grants and revocations among six keys, replayed by name so the same story can be told again without some of it
function story(seed) {
  const r = rng(seed), pick = (a) => a[Math.floor(r() * a.length)];
  const names = ['a', 'b', 'c', 'd', 'e', 'f'], grants = [];
  names.forEach((name, i) => grants.push({ by: i < 2 || r() < 0.4 ? 'root' : pick(grants.filter((g) => g.admin).map((g) => g.name).concat('root')), name, admin: r() < 0.75 }));
  const removals = Array.from({ length: 3 + Math.floor(r() * 6) }, () => [pick(names), pick(names)]);
  return { names, grants, removals, victim: pick(names) };
}
const tell = (grants, removals, how = {}) => {
  const w = world();
  for (const g of grants) w.cap(g.by, g.name, g.admin ? ADMIN : ['write']);
  for (const [by, name] of removals) w.drop(by, name, undefined, how);
  return w;
};

test('35. over 60 random histories: no key that is still in has a revocation that did nothing', () => {
  let removed = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { grants, removals } = story(seed), w = tell(grants, removals), inside = w.who();
    for (const [by, name] of removals) {
      const may = by === name || grants.find((g) => g.name === name).by === by || grants.find((g) => g.name === by).admin;
      if (inside.includes(by) && may) assert.ok(!inside.includes(name), `seed ${seed}: ${by} is in, yet its revocation of ${name} did nothing`);
    }
    removed += grants.length - inside.length;
  }
  assert.ok(removed > 60, `control: the histories do remove keys (${removed})`);
});

test('36. over 60 random histories: a key that is out cannot let anyone back in by revoking', () => {
  let tried = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { names, grants, removals } = story(seed), w = tell(grants, removals);
    for (const [i, name] of names.entries()) {
      const before = w.who(), out = names.filter((n) => !before.includes(n));
      if (!out.length) break;
      w.drop(out[i % out.length], name); tried++;
      const back = w.who().filter((n) => !before.includes(n));
      assert.deepEqual(back, [], `seed ${seed}: ${out[i % out.length]} revoking ${name} let ${back} back in`);
    }
  }
  assert.ok(tried > 120, `control: ${tried}`);
});

test('37. over 60 random histories: once the root revokes a key and undoes its work, it is as if it had never revoked anything', () => {
  let changed = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { grants, removals, victim } = story(seed), cut = [...removals, ['root', victim]];
    const w = tell(grants, cut, { undo: true }), silent = tell(grants, cut.filter(([by]) => by !== victim), { undo: true });
    assert.deepEqual(w.who(), silent.who(), `seed ${seed}: ${victim}`);
    if (String(w.who()) !== String(tell(grants, removals, { undo: true }).who())) changed++;
  }
  assert.ok(changed > 8, `control: revoking the victim usually matters (${changed})`);
});

// ---- revoking a key does not undo what it revoked -----------------------------------------------------------------------------
// A revocation counts only while its signer is entitled, so putting the signer out would let its victims back. revoke() therefore has
// the revoker take those over, signing a revocation of each itself.
const withPhone = (...admins) => { const w = rooted(...admins); w.cap('root', 'phone', ['write']); return w; };
const replica = (w) => { const log = P.open('space', { writer: 'elsewhere', store: P.memoryStore(), frame: false }); P.appendTo(log, 'in.phr', P.entries(w.h)); return log; };

test('38. revoking a key does not let back whoever it had revoked: the revoker, root or admin, takes them over', () => {
  for (const revoker of ['root', 'b']) {
    const w = withPhone('a', 'b');
    const e = vouched(w.h, w.keys.phone, 'x/a');
    w.drop('a', 'phone');
    w.drop(revoker, 'a');
    assert.deepEqual(w.who(), ['b'], `revoked by ${revoker}`);
    assert.ok(!A.verifyAccess(w.h, { roots: w.roots }).counted.has(e.id), `${revoker}: the phone's work stays out`);
    assert.equal(A.canRead(w.h, w.keys.phone.pub, 'x/a', { roots: w.roots }), false);
  }
  const plain = withPhone('a'), root = plain.keys.root;
  plain.drop('a', 'phone');
  A.revoke(plain.h, root, plain.grants.a.id); // a root need not say anything more
  assert.deepEqual(plain.who(), []);
});

test('39. undo lets them back, for a key that was stolen or misused', () => {
  const w = withPhone('a');
  w.cap('root', 'tablet', ['write']);
  w.drop('a', 'phone'); w.drop('a', 'tablet');
  w.drop('root', 'a', undefined, { undo: true });
  assert.deepEqual(w.who(), ['phone', 'tablet']);
});

test('40. what the keys that go down with it had revoked stays revoked too', () => {
  const w = withPhone('lead', 'b');
  w.cap('lead', 'deputy');
  w.drop('deputy', 'phone');
  w.drop('root', 'lead');
  assert.deepEqual(w.who(), ['b']);
});

test('40b. taking over reaches all the way down: revoking a key that is then taken over would otherwise free its own victim', () => {
  const w = rooted('a', 'c');
  w.cap('root', 'f', ['write']);
  w.drop('c', 'f'); w.drop('a', 'c');
  assert.deepEqual(w.who(), ['a'], 'control');
  w.drop('root', 'a');
  assert.deepEqual(w.who(), []);
});

test('41. a key that left and is then revoked: what it had revoked before leaving stays revoked', () => {
  const w = withPhone('a');
  w.drop('a', 'phone'); w.drop('a', 'a');
  w.drop('root', 'a');
  assert.deepEqual(w.who(), []);
});

test('42. what a key revoked after leaving is not taken over, whether it hides that it had left or leaves a second time', () => {
  const plain = withPhone('a');
  plain.drop('a', 'a'); plain.drop('a', 'phone');
  assert.deepEqual(plain.who(), [], 'until a root says otherwise it holds');
  plain.drop('root', 'a');
  assert.deepEqual(plain.who(), ['phone']);

  const again = withPhone('a');
  again.drop('a', 'a'); again.drop('a', 'phone');
  A.revoke(again.h, again.keys.a, again.grants.a.id, 'leaving once more', { roots: again.roots });
  again.drop('root', 'a');
  assert.deepEqual(again.who(), ['phone'], 'a later departure launders nothing');

  const hidden = withPhone('a'), away = replica(hidden); // a copy from before it left
  hidden.drop('a', 'a');
  A.revoke(away, hidden.keys.a, hidden.grants.phone.id, 'signed as if still in', { roots: hidden.roots });
  P.appendTo(hidden.h, 'away.phr', P.entries(away));
  assert.deepEqual(hidden.who(), [], 'control: it arrived and holds for now');
  hidden.drop('root', 'a');
  assert.deepEqual(hidden.who(), ['phone']);
});

test('43. giving up one grant of several is not leaving: what it revokes afterwards is still taken over', () => {
  const w = withPhone('a');
  const spare = w.cap('root', 'spare', ['write']);
  A.grantCap(w.h, w.keys.root, { subject: w.keys.a.pub, writer: 't', scope: 'y/', rights: ['write'] });
  const extra = A.verifyAccess(w.h, { roots: w.roots }).caps.find((c) => c.subject === w.keys.a.pub && c.scope[0] === 'y/');
  w.drop('a', 'a', { id: extra.id });
  w.drop('a', 'phone'); w.drop('a', 'spare', spare);
  w.drop('root', 'a');
  assert.deepEqual(w.who(), []);
});

test('44. nothing from a fight is taken over: whoever the root sides with comes back', () => {
  const w = rooted('a', 'b');
  w.drop('a', 'b'); w.drop('b', 'a');
  w.drop('root', 'a');
  assert.deepEqual(w.who(), ['b']);
});

test('45. what was never the key\'s to revoke is not taken over, even bundled with something that was', () => {
  const w = world();
  w.cap('root', 'a', ADMIN, { scope: 'x/' }); w.cap('root', 'phone', ['write'], { scope: 'x/' }); w.cap('root', 'boss', ['write']);
  const both = P.weave(w.h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:both', of: [w.grants.phone.id, w.grants.boss.id], body: { why: 'both' } });
  I.signIds(w.h, w.keys.a, [both.id]);
  assert.deepEqual(w.who(), ['a', 'boss'], 'control: only the phone was within its reach');
  w.drop('root', 'a');
  assert.deepEqual(w.who(), ['boss']);
});

test('46. a key that is not a root says which roots it believes; without them nothing is taken over', () => {
  const w = withPhone('a', 'b');
  w.drop('a', 'phone');
  A.revoke(w.h, w.keys.b, w.grants.a.id, 'no roots given');
  assert.deepEqual(w.who(), ['b', 'phone']);
});

test('47. only what the revoker had received can be taken over: a revocation that arrives later lapses', () => {
  const w = withPhone('a'), away = replica(w);
  A.revoke(away, w.keys.a, w.grants.phone.id, 'made elsewhere', { roots: w.roots });
  w.drop('root', 'a');
  P.appendTo(w.h, 'away.phr', P.entries(away));
  assert.deepEqual(w.who(), ['phone']);
});

test('48. over 60 histories without fights: a root revoking a key lets nobody back in', () => {
  let mattered = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { grants, removals, victim } = story(seed);
    // only ever from an earlier name to a later one, so no two keys can be at each other
    const line = removals.map((pair) => [...pair].sort()).filter(([by, name]) => by !== name);
    const w = tell(grants, line), before = w.who();
    w.drop('root', victim);
    assert.deepEqual(w.who().filter((n) => !before.includes(n)), [], `seed ${seed}: revoking ${victim}`);
    const undone = tell(grants, line); undone.drop('root', victim, undefined, { undo: true });
    if (undone.who().some((n) => !before.includes(n))) mattered++;
  }
  assert.ok(mattered > 3, `control: without taking over, someone would have come back (${mattered})`);
});

test('49. a copy that receives the new entries one at a time never lets them back on the way', () => {
  const w = withPhone('a');
  w.drop('a', 'phone');
  const had = P.entries(w.h).length;
  w.drop('root', 'a');
  const all = P.entries(w.h), log = P.open('space', { writer: 'slow', store: P.memoryStore(), frame: false });
  P.appendTo(log, 'in.phr', all.slice(0, had));
  assert.ok(all.length > had + 2, 'control: the revocation and the take-over were both written');
  for (const e of all.slice(had)) {
    P.appendTo(log, 'in.phr', [e]);
    assert.ok(!w.who(log).includes('phone'), `after ${e.kind} ${e.body.why || ''}`);
  }
});
