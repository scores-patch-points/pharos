// term-shell in a browser-shaped room: the shell runs with no Node globals at
// all (no process, Buffer, require, fs), driven by a pure in-memory adapter.
// This is the same code the Node REPL uses, executed in a bare JS context the
// way a browser tab, worker or Electron renderer would run it. A WebCrypto or
// DOM API is never needed: the shell is strings in, strings out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL_SRC = fs.readFileSync(path.join(ROOT, 'lib', 'term-shell.mjs'), 'utf8');
const CELLS_JSON = fs.readFileSync(path.join(ROOT, 'cells.json'), 'utf8');

// Classic-script form: the shell's only module syntax is top-level `export`s.
const SHELL_BARE = SHELL_SRC.split('\n').map((l) => (l.startsWith('export ') ? l.slice('export '.length) : l)).join('\n');

test('the browser room really is bare (none of Node’s globals leak in)', () => {
  const probe = vm.runInNewContext('[typeof process, typeof Buffer, typeof require, typeof module, typeof exports, typeof TextEncoder, typeof structuredClone].join(",")', vm.createContext({}));
  assert.equal(probe, 'undefined,undefined,undefined,undefined,undefined,undefined,undefined');
});

test('the shell parses as a classic script with no imports at all', () => {
  assert.ok(!/\bimport\b|\bexport\b/.test(SHELL_BARE), 'no module syntax left after stripping');
  assert.ok(!SHELL_BARE.includes("from 'node:"), 'no node: imports');
  new vm.Script(SHELL_BARE);
});

/** run one command script in the bare room; returns [{ cmd, code, out }]. */
function runInRoom(script) {
  const driver = `
    const CELLS = ${CELLS_JSON};
    const E = (id, cell, kind, addr, body, seen, of) => ({ id, cell, kind, addr, body, by: 'w', at: '2026-01-01T00:00:00Z', seen: seen || [], of: of || [] });
    const e0 = E('${'f0'.repeat(32)}', 'NUL·Ground', 'frame', 'frame:t', { name: 't' }, []);
    const e1 = E('${'k1'.repeat(32)}', 'DEF·Figure', 'kind', 'kind:note', { name: 'note', cell: 'INS·Figure' }, [e0.id]);
    const e2 = E('${'a1'.repeat(32)}', 'INS·Figure', 'note', 'hello', { n: 1 }, [e0.id, e1.id]);
    const e3 = E('${'b2'.repeat(32)}', 'INS·Figure', 'note', 'world', { n: 2 }, [e1.id, e2.id]);
    const e4 = E('${'c3'.repeat(32)}', 'NUL·Figure', 'retract', 'r:1', {}, [e2.id, e3.id], [e2.id]);
    const e5 = E('${'d4'.repeat(32)}', 'INS·Figure', 'note', 'hello', { n: 10 }, [e3.id, e4.id]);
    const e6 = E('${'e5'.repeat(32)}', 'INS·Figure', 'note', 'hello', { n: 11 }, [e5.id]);
    const LIVE = [e0, e1, e3, e5, e6];
    const RETRACTS = [{ id: e4.id, of: [e2.id], by: 'w' }];
    // what the core's fold({ asof }) answers for the cursors this script reads at, written out by hand
    // (the rule itself is tested against the real log in asof.test.mjs)
    const PAST = {
      [e1.id]: { entries: [e0, e1], retractions: [] },
      [e3.id]: { entries: [e0, e1, e2, e3], retractions: [] },
      [e5.id]: { entries: [e0, e1, e3, e5], retractions: RETRACTS },
      [e6.id]: { entries: LIVE, retractions: RETRACTS },
    };
    const cursorOf = (ref) => Object.keys(PAST).find((id) => id.startsWith(ref));
    const adapter = {
      cells: CELLS.cells,
      fold: (f) => {
        f = f || {};
        const q = (f.q || '').toLowerCase();
        const hit = (e) => (!f.cell || e.cell === f.cell) && (!f.kind || e.kind === f.kind) && (!f.addr || e.addr === f.addr)
          && (!q || e.addr.toLowerCase().includes(q) || e.id.toLowerCase().startsWith(q) || JSON.stringify(e.body).toLowerCase().includes(q));
        if (!f.asof) return { entries: LIVE.filter(hit), retractions: RETRACTS, conflicts: [], corrupt: [], frontier: [e6.id] };
        const asof = cursorOf(f.asof);
        return { entries: PAST[asof].entries.filter(hit), retractions: PAST[asof].retractions, conflicts: [], corrupt: [], frontier: [asof], asof };
      },
      get: (ref) => LIVE.filter((e) => e.id === ref || e.id.startsWith(ref) || e.addr === ref),
      ground: (o) => ({ frame: { id: e0.id, name: 't' }, kinds: [{ name: 'note', cell: 'INS·Figure' }], holons: [], frontier: [e6.id], ...(o && o.asof ? { frontier: [o.asof], asof: o.asof } : {}) }),
      status: () => ({ name: 't', dir: 'memory', entries: 7, live: 5, writers: [{ writer: 'w', entries: 7 }], conflicts: 0, corrupt: [], frames: 1 }),
      frame: () => ({ id: e0.id, name: 't' }),
      writers: () => [{ writer: 'w', entries: 7 }],
      circa: (text) => {
        const q = String(text || '').toLowerCase();
        const hits = LIVE.filter((e) => e.addr.toLowerCase().includes(q) || JSON.stringify(e.body).toLowerCase().includes(q));
        if (!hits.length) return null;
        const last = hits[hits.length - 1];
        return { cursor: last.id, evidence: hits.length + ' live match(es), latest is ' + last.id.slice(0, 8) + ' at ' + last.addr };
      },
    };
    const sh = createShell(adapter);
    JSON.stringify(${JSON.stringify(script)}.map((cmd) => { const r = sh.run(cmd); return { cmd, code: r.code, out: r.out }; }));
  `;
  return JSON.parse(vm.runInNewContext(SHELL_BARE + '\n' + driver, vm.createContext({})));
}

const out = (rows, i) => rows[i].out;

test('terminal work in the bare room: cube, aliases, history, faces, cursors', () => {
  const rows = runInRoom([
    'ls cells',
    'cell INS·Figure',
    'cat ./hello',
    'log hello',
    'fold mode=Generate',
    'at d4d4d4d4',
    'fold --asof b2b2b2b2',
    'log hello --asof d4d4d4d4',
    'diff d4d4d4d4 e5e5e5e5',
    'circa "hello"',
    'ground --asof k1k1k1k1',
    'fold --since b2b2b2b2',
    'cat hell',
  ]);
  const code = Object.fromEntries(rows.map((r) => [r.cmd, r.code]));
  for (const [cmd, want] of Object.entries({
    'ls cells': 0, 'cell INS·Figure': 0, 'cat ./hello': 0, 'log hello': 0,
    'fold mode=Generate': 0, 'at d4d4d4d4': 0, 'fold --asof b2b2b2b2': 0,
    'log hello --asof d4d4d4d4': 0, 'diff d4d4d4d4 e5e5e5e5': 0, 'circa "hello"': 0,
    'ground --asof k1k1k1k1': 0, 'fold --since b2b2b2b2': 0, 'cat hell': 1,
  })) assert.equal(code[cmd], want, cmd);

  assert.match(out(rows, 0), /Entity/, 'ls cells shows terrains: the cube is readable here');
  assert.match(out(rows, 1), /Generate over Existence/, 'cell derives every face');
  assert.match(out(rows, 2), /"n":10/, 'alias stripped to the addr; live versions shown');
  assert.ok(out(rows, 2).includes('"n":11'), 'both live versions of the alias');
  assert.match(out(rows, 3), /2 versions, oldest first/, 'history of the alias');
  assert.ok(out(rows, 4).includes('hello') && !out(rows, 4).includes('kind:note'), 'face filter: only Generate cells (no Differentiate kinds)');
  assert.match(out(rows, 5), /Generate\/Existence/, 'standing on a hash names its cube');
  assert.match(out(rows, 6), /live-as-of/, 'the past is addressable');
  assert.ok(out(rows, 6).includes('world'), 'as of world, world itself is there');
  assert.ok(out(rows, 6).includes('"n":1}') && !out(rows, 6).includes('"n":10'), 'as of world, hello v1 still stood (taken back only afterwards); v2 is unwoven');
  assert.match(out(rows, 7), /1 version/, 'as of v2 the alias has one readable version (v1 was taken back, v2 is it)');
  assert.match(out(rows, 8), /-.*"n": 10/, 'diff reads bodies by hash');
  assert.match(out(rows, 8), /\+.*"n": 11/);
  assert.match(out(rows, 9), /circa "hello"/, 'the learner resolved in-room, with evidence');
  assert.match(out(rows, 9), /live match/, 'evidence travels with the cursor');
  assert.ok(out(rows, 9).includes('e5e5e5e5'), 'circa resolved to the newest live match');
  assert.match(out(rows, 10), /kinds: note/, 'ground as of the kind declaration');
  assert.ok(out(rows, 11).includes('hello') && !out(rows, 11).includes('world'), 'since keeps only what is causally after');
  assert.match(out(rows, 12), /did you mean/, 'misses suggest nearby aliases, never the filesystem');
});

test('the bare room reports the learner gap instead of guessing', () => {
  const bareNoLearner = SHELL_BARE + '\n' + `
    const sh = createShell({ get: () => [], fold: () => ({ entries: [], retractions: [] }) });
    JSON.stringify([sh.run('circa "anything"]').code, sh.run('fold --circa "anything"').out]);
  `;
  assert.deepEqual(JSON.parse(vm.runInNewContext(bareNoLearner, vm.createContext({}))), [1, 'gap: no learner on this host — circa needs adapter.circa(text) -> { cursor, evidence }; name the moment exactly with asof <id> instead']);
});
