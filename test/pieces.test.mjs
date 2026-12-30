// pieces.test.mjs: what a part made is kept once for all the logs of an instance, looks like any other blob, and can be made again when it is gone.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import * as P from '../lib/pharos.mjs'; import * as S from '../lib/scoped.mjs';
const C = 'INS·Figure', room = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pieces-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }, made = crypto.randomBytes(300000), size = (d) => fs.readdirSync(d).filter((f) => f.endsWith('.phb')).reduce((n, f) => n + fs.statSync(path.join(d, f)).size, 0);
const log = (dir) => { const h = P.open('khora', { dir, writer: 'a', members: false }); if (!P.hasKind(h, 'made')) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:made', body: { name: 'made', cell: C } }); return h; }, hand = (h, bits) => P.weave(h, { cell: C, kind: 'made', addr: 'x', body: { bits } });

test('two talks, one piece; either reader gives it; the folder may be moved whole', (t) => {
  const top = room(t), dirs = ['one', 'two'].map((d) => path.join(top, 'hub', d)); let hash; for (const d of dirs) { P.givePieces(d, path.join(top, 'pieces')); const h = log(d); hash = P.putMade(h, made); hand(h, hash); assert.ok(size(d) < 20000); assert.ok(P.getBlob(h, hash).equals(made)); assert.ok(S.getBlob(h, hash).equals(made)); }
  assert.deepEqual(fs.readdirSync(path.join(top, 'pieces')), [hash]); const away = `${top}-moved`; fs.renameSync(top, away); t.after(() => fs.rmSync(away, { recursive: true, force: true })); assert.ok(P.getBlob(log(path.join(away, 'hub', 'one')), hash).equals(made));
});

test('no place, or a sealed log: it stays in the log', (t) => { const d = room(t), h = log(d), hash = P.putMade(h, made); assert.ok(size(d) > made.length); assert.ok(P.getBlob(h, hash).equals(made)); });

test('a talk from before lets its own copy go in sleep, only where the very same bytes stand; what was said by anyone stays', (t) => {
  const top = room(t), d = path.join(top, 'talk'), place = path.join(top, 'pieces'), h = log(d), bits = P.putBlob(h, made), said = P.putBlob(h, crypto.randomBytes(9000)); hand(h, bits); P.givePieces(d, place);
  P.night(d); assert.ok(size(d) > made.length, 'nothing stands there yet'); fs.writeFileSync(path.join(place, bits), 'damaged'); P.night(d); assert.ok(size(d) > made.length, 'what is damaged is as good as none');
  P.putMade(h, made); const r = P.night(d); assert.ok(r.slept && r.shed === 1, JSON.stringify(r)); assert.ok(size(d) < 30000); assert.ok(P.getBlob(h, bits).equals(made)); assert.equal(P.getBlob(h, said).length, 9000);
  fs.rmSync(path.join(place, bits)); assert.equal(P.getBlob(h, bits), null, 'gone is said'); assert.equal(P.putMade(h, made), bits); assert.ok(P.getBlob(h, bits).equals(made), 'made again, it is where it was'); P.back(d); fs.rmSync(path.join(place, bits)); assert.ok(P.getBlob(h, bits).equals(made), 'the night taken back brings its own copy');
});
