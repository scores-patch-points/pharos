// compat.mjs — helpers the previous pharos offered and callers still use, on top of
// lib/core.mjs. What they return follows the previous code. How fast they are does
// not: each of the readers here walks the whole view.
//
// Blobs live as files named by their sha256 under <log folder>/blobs. merge() and
// exportAll() do not carry them.
import fs, { sealedRoot } from './disk.mjs';
import plain from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as core from './core.mjs';

const { PharosError, canonical, entryId, invalidEntry } = core;
const newestFirst = (a, b) => (a.at === b.at ? (a.id > b.id ? -1 : 1) : (a.at > b.at ? -1 : 1));
const live = (es) => {
  const gone = new Set();
  for (const e of es) if (e.kind === 'retract') for (const t of e.of ?? []) gone.add(t);
  return es.filter((e) => !gone.has(e.id));
};

export function hasKind(h, kind) {
  return core.entries(h).some((e) => e.kind === 'kind' && e.addr === `kind:${kind}`);
}

export function missingKinds(h, kinds) {
  return kinds.filter((k) => !hasKind(h, k));
}

export function schema(h) {
  const es = core.entries(h), kinds = new Map();
  for (const e of live(es).sort(newestFirst)) {
    if (e.kind === 'kind' && e.body && typeof e.body.name === 'string' && !kinds.has(e.body.name))
      kinds.set(e.body.name, { name: e.body.name, cell: e.body.cell, schema: e.body.schema, id: e.id });
  }
  return { frame: es.some((e) => e.kind === 'frame'), kinds };
}

/** the newest entries of these kinds, retracted ones skipped, newest first */
export function recent(h, { kinds, grain, limit = Infinity, since = null } = {}) {
  const want = kinds === undefined ? null : new Set(Array.isArray(kinds) ? kinds : [kinds]);
  if (!want && !grain) return [];
  const at = core.atGrain(grain);
  return live(core.entries(h)).filter((e) => (!want || want.has(e.kind)) && at(e) && (!since || e.at >= since)).sort(newestFirst).slice(0, limit);
}

/** the current state: for each address, the latest entry of that kind */
export function current(h, { kind, grain, addr = null, limit = Infinity } = {}) {
  const latest = new Map();
  for (const e of recent(h, { kinds: kind === undefined ? undefined : [kind], grain }))
    if ((addr == null || e.addr === addr) && !latest.has(`${e.cell}|${e.addr}`)) latest.set(`${e.cell}|${e.addr}`, e);
  return [...latest.values()].slice(0, limit);
}

// The bulk path: validated, appended in one write, no causal frontier (`seen` is empty).
function bulkEntries(h, inputs) {
  return inputs.map((input) => {
    if (input === null || typeof input !== 'object') throw new PharosError('BAD_ENTRY', 'weaveMany needs objects');
    const { cell, kind, addr, body } = input;
    if (!('body' in input) || body === undefined) throw new PharosError('BAD_ENTRY', 'body is required');
    const of = [...new Set(input.of ?? [])].sort();
    const basis = input.basis ?? {};
    canonical(body); canonical(basis);
    const entry = { v: 1, cell, kind, addr, body, of, basis, seen: [], by: h.by, at: new Date().toISOString() };
    entry.id = entryId(entry);
    const bad = invalidEntry(entry);
    if (bad) throw new PharosError('BAD_ENTRY', String(bad));
    return entry;
  });
}

export function weaveMany(h, inputs) {
  if (!Array.isArray(inputs) || !inputs.length) return 0;
  const ents = bulkEntries(h, inputs);
  core.appendTo(h, `${h.writer}.phr`, ents);
  return ents.length;
}

export function weaveUnchained(h, input) {
  const ents = bulkEntries(h, [input]);
  core.appendTo(h, `${h.writer}.phr`, ents);
  return ents[0];
}

const blobPath = (h, hash) => {
  if (!h.dir) throw new PharosError('NO_STORE', 'blobs need a log folder');
  return path.join(h.dir, 'blobs', hash);
};

export function putBlob(h, bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const hash = crypto.createHash('sha256').update(b).digest('hex');
  if (getBlob(h, hash)) return hash;
  const file = blobPath(h, hash);
  plain.mkdirSync(path.dirname(file), { recursive: true });
  plain.rmSync(file, { force: true }); // only a damaged copy of this same blob can be here
  if (sealedRoot(h.dir)) fs.appendFileSync(file, b); // sealed: one encrypted chunk; a cut-off one reads as damaged and is rewritten
  else {
    const tmp = `${file}.${process.pid}.tmp`;
    plain.writeFileSync(tmp, b);
    plain.renameSync(tmp, file);
  }
  return hash;
}

export function getBlob(h, hash) {
  if (!/^[0-9a-f]{64}$/.test(String(hash))) return null;
  let buf;
  try { buf = fs.readFileSync(blobPath(h, hash)); } catch (err) { if (err.code === 'ENOENT' || err.code === 'NOT_SEALED') return null; throw err; }
  return crypto.createHash('sha256').update(buf).digest('hex') === hash ? buf : null;
}

// "Latest" means what the kind's declaration says it means: 'descent', 'at' or 'all'. No rule declared is a typed gap.
export const LATEST_RULES = Object.freeze(['descent', 'at', 'all']);
export function latestRuleOf(h, kind) {
  const k = schema(h).kinds.get(kind);
  if (!k) return { gap: 'kind_undeclared', kind };
  const rule = k.schema && typeof k.schema === 'object' ? k.schema.latest : undefined;
  if (rule === undefined) return { gap: 'no_latest_rule', kind, cell: k.cell, declaration: k.id };
  if (!LATEST_RULES.includes(rule)) return { gap: 'unknown_latest_rule', kind, rule, declaration: k.id };
  return { rule, kind, cell: k.cell, declaration: k.id };
}

export function latestOf(h, { kind, addr } = {}) {
  if (typeof kind !== 'string' || typeof addr !== 'string') throw new PharosError('BAD_ENTRY', 'latestOf needs { kind, addr }');
  const r = latestRuleOf(h, kind);
  if (r.gap) return r;
  const es = core.entries(h), standing = live(es);
  // the whole log is read, and the byte counts say so
  const total = h.dir ? h.store.list().reduce((n, f) => n + h.store.stat(f).size, 0) : 0;
  let found;
  if (r.rule === 'descent') {
    const byId = new Map(es.map((e) => [e.id, e]));
    const group = standing.filter((e) => e.addr === addr && e.cell === r.cell && e.kind !== 'retract');
    const below = new Set();
    for (const g of group) {
      const stack = [g.id];
      while (stack.length) {
        const e = byId.get(stack.pop());
        for (const p of e ? [...(e.seen ?? []), ...(e.of ?? [])] : []) if (!below.has(p)) { below.add(p); stack.push(p); }
      }
    }
    found = group.filter((g) => !below.has(g.id) && g.kind === kind);
  } else {
    found = standing.filter((e) => e.kind === kind && e.addr === addr).sort(newestFirst);
    if (r.rule === 'at') found = found.slice(0, 1);
  }
  return { rule: r.rule, entries: found, contested: r.rule === 'descent' && found.length > 1, early: false, touched: total, total };
}
