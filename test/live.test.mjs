// live: a chat lane over a channel that may drop, duplicate and reorder (docs/LIVE.md). Written before lib/live.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import * as D from '../lib/durability.mjs';
import * as L from '../lib/live.mjs';

let n = 0;
const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const mk = (writer, frame = true) => {
  const h = P.open('chat', { writer, store: P.memoryStore(), frame });
  if (frame) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:chat', body: { name: 'chat', cell: 'INS·Figure' } });
  return h;
};
const say = (lane, text) => lane.weave({ cell: 'INS·Figure', kind: 'chat', addr: `room:1/${n++}`, body: { text } });
const texts = (h) => P.entries(h).filter((e) => e.kind === 'chat').map((e) => e.body.text);
const flush = () => new Promise((r) => setTimeout(r, 5)); // let queued frames land
// an in-memory channel pair; each direction can drop, duplicate and reorder
function pair({ drop = 0, dup = 0, shuffle = false, seed = 1 } = {}) {
  const r = rng(seed); const a = { onmessage: null }, b = { onmessage: null }; let held = [];
  const mkSend = (to) => (frame) => {
    if (r() < drop) return; const copy = JSON.parse(JSON.stringify(frame));
    const deliver = () => queueMicrotask(() => to.onmessage && to.onmessage(copy));
    if (shuffle) held.push(deliver); else deliver();
    if (r() < dup) { const d = JSON.parse(JSON.stringify(frame)); queueMicrotask(() => to.onmessage && to.onmessage(d)); }
  };
  a.send = mkSend(b); b.send = mkSend(a);
  const release = () => { held.sort(() => r() - 0.5).forEach((f) => f()); held = []; };
  return { a, b, release };
}

test('1. a message is in the peer\'s log within a tick, before any durable flush', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair();
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  await la.resync(); await flush(); // bob learns the schema
  const got = []; lb.onEntry = (e) => got.push(e.body?.text);
  say(la, 'hi'); await flush();
  assert.deepEqual(texts(B), ['hi']); assert.deepEqual(got, ['hi']);
});

test('2. local first: with the channel dead, the message is still in the log and goes out on resync', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair({ drop: 1 }); // every frame lost
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  say(la, 'lost?');
  assert.deepEqual(texts(A), ['lost?'], 'durable locally the moment it was said');
  const ch2 = pair(); la.channel = ch2.a; ch2.a.onmessage = (f) => la.receive(f); const lb2 = L.attach(B, ch2.b);
  await la.resync(); await lb2.resync(); await flush();
  assert.deepEqual(texts(B), ['lost?']);
});

test('3. 40% of frames dropped, some duplicated: both sides converge after a resync, with no duplicates', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair({ drop: 0.4, dup: 0.3, seed: 5 });
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b); const calls = []; lb.onEntry = (e) => calls.push(e.id);
  for (let i = 0; i < 12; i++) { say(la, `a${i}`); }
  await flush();
  const ch2 = pair({ dup: 0.3, seed: 9 }); const la2 = L.attach(A, ch2.a), lb2 = L.attach(B, ch2.b); // the link heals
  await la2.resync(); await lb2.resync(); await flush(); await flush();
  assert.deepEqual(texts(B).sort(), texts(A).sort());
  assert.equal(P.entries(B).length, new Set(P.entries(B).map((e) => e.id)).size);
  assert.equal(calls.length, new Set(calls).size, 'each entry reached the UI exactly once despite duplicated frames');
});

test('4. a dropped frame heals when the next one arrives: the missing predecessor is requested from what it saw', async () => {
  const A = mk('alice'), B = mk('bob', false);
  const ch = pair(); const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  await la.resync(); await flush();
  const real = ch.a.send; let skip = 1;
  ch.a.send = (f) => { if (f.t === 'entries' && skip-- > 0) return; real(f); }; // lose exactly the first chat frame
  say(la, 'first'); say(la, 'second'); await flush(); await flush();
  assert.deepEqual(texts(B).sort(), ['first', 'second']);
});

test('5. reordered delivery still ends in causal order', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair({ shuffle: true, seed: 3 });
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  ch.release(); await la.resync(); ch.release(); await flush(); ch.release(); await flush();
  for (let i = 0; i < 8; i++) say(la, `m${i}`);
  ch.release(); await flush(); ch.release(); await flush(); ch.release(); await flush();
  assert.deepEqual(texts(B), texts(A), 'same order on both sides');
});

test('6. a forged entry with an id nobody holds yet is rejected and not stored', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair();
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  await la.resync(); await flush();
  const e = P.weave(A, { cell: 'INS·Figure', kind: 'chat', addr: 'room:1/unsent', body: { text: 'real' } }); // woven locally, never pushed
  ch.a.send({ t: 'entries', ents: [{ ...e, body: { text: 'forged' } }] }); // right id for 'real', wrong body
  await flush();
  assert.deepEqual(texts(B), [], 'nothing stored');
});

test('7. typing and presence are delivered but never written to any log', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair();
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  await la.resync(); await flush();
  const before = [P.entries(A).length, P.entries(B).length]; const seen = []; lb.onSignal = (s) => seen.push(s);
  la.signal({ typing: true, room: 'room:1' }); await flush();
  assert.deepEqual(seen, [{ typing: true, room: 'room:1' }]);
  assert.deepEqual([P.entries(A).length, P.entries(B).length], before, 'nothing appended anywhere');
});

test('8. a late joiner is backfilled, newest first', async () => {
  const A = mk('alice'); const ch0 = pair(); const la0 = L.attach(A, ch0.a);
  for (let i = 0; i < 10; i++) say(la0, `old${i}`);
  const B = mk('bob', false), ch = pair(); const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  const order = []; lb.onEntry = (e) => e.kind === 'chat' && order.push(e.body.text);
  await lb.resync({ limit: 4 }); await flush(); await flush();
  assert.deepEqual(order, ['old6', 'old7', 'old8', 'old9'], 'the newest four, delivered oldest first');
  assert.ok(texts(B).includes('old9'), 'the newest arrived');
  await lb.resync({ limit: 100 }); await flush(); await flush();
  assert.equal(texts(B).length, 10);
});

test('9. a long chat flushes to a durable carrier as one batch, not one object per message', async () => {
  const A = mk('alice'), B = mk('bob', false), ch = pair(), mem = C.memoryCarrier();
  const la = L.attach(A, ch.a), lb = L.attach(B, ch.b);
  for (let i = 0; i < 40; i++) say(la, `x${i}`);
  await D.publishAll(A, [mem]);
  assert.equal(mem.list().length, 1);
  assert.equal((await D.replication(A, [mem])).unreplicated, 0);
});
