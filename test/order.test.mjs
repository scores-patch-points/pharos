// The order of the log is the one its rule gives (over and over the smallest entry whose causes are out), and many entries that are ready at once do not make it slow.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
const LIB = fileURLToPath(new URL('../lib/pharos.mjs', import.meta.url)), RANK = new Map(JSON.parse(fs.readFileSync(new URL('../cells.json', import.meta.url), 'utf8')).cells.map((c) => [c.id, c.rank]));
// `ms` is the processor's own time: by the clock on the wall a crowded computer's waiting counted as work (1,641 ms where 1,608 were allowed, at a load over 100, 2027-01-01)
const fresh = (dir) => JSON.parse(execFileSync(process.execPath, ['--optimize-for-size', '--input-type=module', '-e', `const P = await import(${JSON.stringify('file://' + LIB)}); const t = process.cpuUsage(), E = P.entries(P.open('khora', { dir: ${JSON.stringify(dir)}, writer: 'looker', members: false })); console.log(JSON.stringify({ ms: Math.round(((u) => u.user + u.system)(process.cpuUsage(t)) / 1000), ids: E.map((e) => e.id) }));`], { maxBuffer: 1e9 }));
const room = (f) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-order-')); try { const h = P.open('khora', { dir, writer: 't', members: false }); for (const [k, cell] of [['a', 'SYN·Pattern'], ['b', 'INS·Figure']]) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell } }); return f(h, dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };
const many = (h, kind, cell, n, more = () => ({})) => P.weaveMany(h, Array.from({ length: n }, (_, i) => ({ cell, kind, addr: `${kind}:${i}`, body: i, ...more(i) })));
test('bulk and tied entries come out in the order the rule gives', () => room((h, dir) => {
  many(h, 'a', 'SYN·Pattern', 120); const A = P.entries(h).filter((e) => e.kind === 'a'); many(h, 'b', 'INS·Figure', 120, (i) => (i % 3 ? { of: [A[(i * 37) % 120].id] } : {})); for (let i = 0; i < 5; i++) P.weave(h, { cell: 'INS·Figure', kind: 'b', addr: `one:${i}`, body: i });
  const E = P.entries(h), ids = new Set(E.map((e) => e.id)), left = new Map(E.map((e) => [e.id, e])), out = new Set(), want = [];
  const less = (x, y) => RANK.get(x.cell) - RANK.get(y.cell) || (x.id < y.id ? -1 : 1), causes = (e) => [...(e.of ?? []), ...(e.seen ?? [])].filter((id) => ids.has(id));
  while (left.size) { const e = [...left.values()].filter((x) => causes(x).every((id) => out.has(id))).sort(less)[0]; want.push(e.id); out.add(e.id); left.delete(e.id); }
  assert.deepEqual(fresh(dir).ids, want);
}));
// The parts were started with --optimize-for-size until 2027-01-01 (instance/tenders.mjs), and here still are, for under it a sorted list that is taken from at the front costs the square: a log of 147,000 entries did not open in 100 s.
test('forty thousand entries without a cause open in time that grows with their number, not with its square', () => room((h, dir) => {
  const best = () => Math.min(fresh(dir).ms, fresh(dir).ms); many(h, 'a', 'SYN·Pattern', 10000); const ten = best(); many(h, 'a', 'SYN·Pattern', 30000, (i) => ({ addr: `more:${i}` })); const forty = best(); assert.ok(forty < ten * 4 + 300, `10,000 in ${ten} ms, 40,000 in ${forty} ms`);
}));
