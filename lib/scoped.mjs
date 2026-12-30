// scoped.mjs — THE LOG, FOR WORK ON ONE DOCUMENT. The same calls as pharos.mjs, but entries() gives only what bears on the document named by
// PHAROS_SCOPE, and neither reading nor a woven write loads the rest. It keeps a keyed copy of WHERE every entry lies (`<dir>/.index.v3.sqlite`, Node's
// own sqlite, still marked experimental), brought up to date from the bytes appended since it last looked. The log stays the only record: the index
// can be removed and is built again.
//   what bears on a document: its own entries; the clauses and retractions of its observations; every entry that speaks of one of the same claim keys,
//   from any document, with the other cuttings at those addresses; and the kind declarations.
//   Entries come in an order that respects `of` and `seen` among those given, then time. It is NOT the whole log's causal order: a fold "up to a
//   cursor" is not asked of this view (use pharos.mjs).
//   TYPED GAPS: a new kind's cell is not checked against cells.json here; a log with retract entries or a commons is written through pharos.mjs, which
//   loads it all; a file rewritten in place without changing size is not noticed; meanings chosen (meaning_choice) are refused, since whose words they
//   are is a question over every document.
import fs, { sealedRoot } from './disk.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as base from './pharos.mjs';
import { withLock } from './lock.mjs';
import { pieceAt, placeOf } from './pieces.mjs';
export * from './pharos.mjs';

const OPEN = new Map();
const hex = (b) => crypto.createHash('sha256').update(b).digest('hex');

function indexOf(dir) {
  let x = OPEN.get(dir); if (x) return x;
  const db = new DatabaseSync(sealedRoot(dir) ? ':memory:' : path.join(dir, '.index.v4.sqlite'), { timeout: 60000 }); // an index of a sealed log is never written in the plain: built afresh by each process
  db.exec(`CREATE TABLE IF NOT EXISTS e (id TEXT PRIMARY KEY, file TEXT, off INTEGER, len INTEGER, at TEXT, kind TEXT, cell TEXT, addr TEXT, who TEXT, doc TEXT, key TEXT, obs TEXT, leaf INTEGER) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS e_doc ON e (doc) WHERE doc IS NOT NULL; CREATE INDEX IF NOT EXISTS e_key ON e (key) WHERE key IS NOT NULL; CREATE INDEX IF NOT EXISTS e_addr ON e (addr); CREATE INDEX IF NOT EXISTS e_obs ON e (obs) WHERE obs IS NOT NULL;
    CREATE INDEX IF NOT EXISTS e_kind ON e (kind); CREATE INDEX IF NOT EXISTS e_kind_at ON e (kind, at); CREATE INDEX IF NOT EXISTS e_leaf ON e (leaf) WHERE leaf = 1;
    CREATE TABLE IF NOT EXISTS about (ref TEXT, id TEXT, PRIMARY KEY (ref, id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS ref (id TEXT PRIMARY KEY) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS blob (hash TEXT PRIMARY KEY, file TEXT, off INTEGER, len INTEGER) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS text (file TEXT, hash TEXT, off INTEGER, PRIMARY KEY (file, hash)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS file (name TEXT PRIMARY KEY, ino INTEGER, seen INTEGER, chain TEXT) WITHOUT ROWID;`);
  const q = (s) => db.prepare(s);
  x = { db, dir, version: 0, parsed: new Map(), bytes: 0,
    file: q('SELECT ino, seen, chain FROM file WHERE name = ?'), setFile: q('INSERT OR REPLACE INTO file VALUES (?, ?, ?, ?)'),
    put: q('INSERT OR IGNORE INTO e VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'), mention: q('INSERT OR IGNORE INTO about VALUES (?, ?)'), ref: q('INSERT OR IGNORE INTO ref VALUES (?)'), unleaf: q('UPDATE e SET leaf = 0 WHERE id = ?'),
    isRef: q('SELECT 1 AS y FROM ref WHERE id = ?'), blobPut: q('INSERT OR IGNORE INTO blob VALUES (?, ?, ?, ?)'), blobAt: q('SELECT file, off, len FROM blob WHERE hash = ?'), textPut: q('INSERT OR IGNORE INTO text VALUES (?, ?, ?)'), textAt: q('SELECT off FROM text WHERE file = ? AND hash = ?'), texts: new Map() };
  OPEN.set(dir, x); return x;
}

// THE REFERENTS AN ENTRY IS ABOUT, so what bears on a referent is found without reading the log: a saying that two are one (`same_referent`: its two, and the
// pairs it rests on), and a claim written as referents and roles (`clause` with split: its nodes' referents). Addresses only; no word is indexed.
export function referentsOf(e) {
  const b = e.body ?? {};
  if (e.kind === 'same_referent') return [b.a, b.b, ...(Array.isArray(b.premises) ? b.premises.flatMap((p) => String(p).split('~')) : [])].filter((r) => typeof r === 'string');
  if (e.kind === 'clause' && b.split && Array.isArray(b.meaning?.nodes)) return b.meaning.nodes.map((n) => n.referent).filter((r) => typeof r === 'string');
  return [];
}

// a claim key is the claim's whole meaning written out, so the index keeps a hash of it
const text = (v) => (typeof v === 'string' ? v : null);
function add(x, e, file, off, len) {
  const b = e.body ?? {}, doc = text(b.doc) ?? (/^sha256:([0-9a-f]+)/.exec(e.addr)?.[1] ?? null); // regex-ok: a log address
  const done = x.put.run(e.id, file, off, len, e.at, e.kind, e.cell, e.addr, e.by, doc, text(b.key) === null ? null : hex(b.key).slice(0, 32), text(b.observation), x.isRef.get(e.id) ? 0 : 1);
  if (!done.changes) return;
  for (const r of referentsOf(e)) x.mention.run(r, e.id);
  for (const p of [...new Set([...e.seen, ...e.of]), ...(e.kind === base.SLEPT.kind ? Object.values(e.body.ties).flat() : [])]) { x.ref.run(p); x.unleaf.run(p); } // what a forgotten entry came after is still come after
}

/** refresh(dir) → the index, brought up to date: only the bytes appended since the last look are read */
export function refresh(dir) {
  const x = indexOf(path.resolve(dir));
  const files = fs.readdirSync(x.dir).filter((f) => f.endsWith('.jsonl') || f.endsWith('.phb')).sort();
  const grown = files.map((f) => ({ f, st: fs.statSync(path.join(x.dir, f)), had: x.file.get(f) })).filter(({ st, had }) => !had || had.ino !== st.ino || had.seen !== st.size);
  if (!grown.length) return x;
  x.db.exec('BEGIN IMMEDIATE');
  try {
    if (grown.some(({ st, had }) => had && (had.ino !== st.ino || st.size < had.seen))) { x.db.exec('DELETE FROM e; DELETE FROM about; DELETE FROM ref; DELETE FROM blob; DELETE FROM text; DELETE FROM file'); x.parsed.clear(); x.texts.clear(); x.db.exec('COMMIT'); x.version++; return refresh(dir); }
    for (const { f, st, had } of grown) {
      const p = path.join(x.dir, f);
      if (f.endsWith('.phb')) { // the binary chain is followed from where it was last checked, never from the start again; damage is passed over, as pharos.mjs passes over it
        const from = had?.chain ? { at: had.seen, chain: Buffer.from(had.chain, 'hex') } : null;
        const scan = base.phbFrom(p, st.size, from);
        x.bytes += st.size - (from?.at ?? 0);
        if (scan.writer !== f.replace(/\.phb$/, '')) throw new Error(`${f}: its header is not the one its name gives`); // regex-ok: a file name
        for (const r of scan.records) {
          if (r.kind === 1) { const e = base.entryRecord(bytesOf(p, r.offset, r.end - r.offset), textsIn(x, f)); if (base.entryId(e) !== e.id) throw new Error(`${f} at ${r.offset}: not the entry its id names`); add(x, e, f, r.offset, r.end - r.offset); }
          else if (r.kind === 2) x.blobPut.run(hex(r.payload), f, r.end - 12 - r.payload.length, r.payload.length);
          else if (r.kind === 3) x.textPut.run(f, hex(r.payload).slice(0, 32), r.offset);
        }
        x.setFile.run(f, st.ino, scan.end, scan.last.chain.toString('hex')); continue;
      }
      const from = had?.seen ?? 0, buf = Buffer.alloc(st.size - from), fd = fs.openSync(p, 'r');
      try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
      x.bytes += buf.length; let at = 0;
      for (let nl = buf.indexOf(10, at); nl >= 0; at = nl + 1, nl = buf.indexOf(10, at)) {
        if (nl === at) continue;
        let e = null; try { e = JSON.parse(buf.toString('utf8', at, nl)); } catch (err) { continue; } // a torn line, as pharos.mjs passes over it
        if (e && typeof e.id === 'string' && base.entryId(e) === e.id) add(x, e, f, from + at, nl - at);
      }
      x.setFile.run(f, st.ino, from + at, null);
    }
    x.db.exec('COMMIT'); x.version++;
  } catch (err) { x.db.exec('ROLLBACK'); throw err; }
  return x;
}

const bytesOf = (p, off, len) => { const b = Buffer.alloc(len), fd = fs.openSync(p, 'r'); try { fs.readSync(fd, b, 0, len, off); } finally { fs.closeSync(fd); } return b; };
const textsIn = (x, file) => x.texts.get(file) ?? x.texts.set(file, base.textsOf(path.join(x.dir, file))).get(file);

function read(x, rows) {
  const fds = new Map();
  try {
    return rows.map((r) => {
      let e = x.parsed.get(r.id); if (e) return e;
      let fd = fds.get(r.file); if (fd === undefined) fds.set(r.file, fd = fs.openSync(path.join(x.dir, r.file), 'r'));
      const b = Buffer.alloc(r.len); fs.readSync(fd, b, 0, r.len, r.off); x.bytes += r.len;
      e = r.file.endsWith('.phb') ? base.entryRecord(b, textsIn(x, r.file)) : JSON.parse(b.toString('utf8')); if (e.id !== r.id || base.entryId(e) !== e.id) throw new Error(`${r.file} at ${r.off}: not the entry the index names`);
      x.parsed.set(r.id, e); return e;
    });
  } finally { for (const fd of fds.values()) fs.closeSync(fd); }
}

const select = (x, where, values) => (values.length ? x.db.prepare(`SELECT id, file, off, len, at, kind, key, obs, addr FROM e WHERE ${where} IN (${values.map(() => '?').join(',')})`).all(...values) : []);
export function inOrder(entries) {
  const have = new Map(entries.map((e) => [e.id, e])), waits = new Map(), next = new Map(), cmp = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1);
  for (const e of entries) { const ps = [...new Set([...e.seen, ...e.of])].filter((p) => have.has(p)); waits.set(e.id, ps.length); for (const p of ps) (next.get(p) ?? next.set(p, []).get(p)).push(e); }
  const ready = entries.filter((e) => !waits.get(e.id)).sort(cmp), out = [];
  while (ready.length) { const e = ready.shift(); out.push(e); for (const c of next.get(e.id) ?? []) { waits.set(c.id, waits.get(c.id) - 1); if (!waits.get(c.id)) { let lo = 0, hi = ready.length; while (lo < hi) { const m = (lo + hi) >> 1; if (cmp(ready[m], c) < 0) lo = m + 1; else hi = m; } ready.splice(lo, 0, c); } } }
  return out;
}

/** pick(h, { about, addr, key, obs, kind, latest }) -> the entries that answer, read from where the index says they lie, in an order respecting `of` and `seen`
 *  among them. about: referents; kind narrows; latest: only the newest of those. At least one of about, addr, key, obs or kind is named. */
export function pick(h, { about = null, addr = null, key = null, obs = null, kind = null, latest = false } = {}) {
  const x = refresh(h.dir), rows = new Map(), many = (list) => { const out = []; for (let i = 0; i < list.length; i += 500) out.push(list.slice(i, i + 500)); return out; };
  const by = about ? ['about', about] : addr ? ['addr', addr] : key ? ['key', key.map((k) => hex(k).slice(0, 32))] : obs ? ['obs', obs] : kind ? ['kind', [kind]] : null;
  if (!by) throw new Error('pick: name about, addr, key, obs or kind');
  for (const part of many([...new Set(by[1])])) {
    const marks = part.map(() => '?').join(','), cols = 'e.id, e.file, e.off, e.len, e.at, e.kind';
    const found = by[0] === 'about' ? x.db.prepare(`SELECT ${cols} FROM about a JOIN e ON e.id = a.id WHERE a.ref IN (${marks})`).all(...part) : x.db.prepare(`SELECT ${cols} FROM e WHERE e.${by[0]} IN (${marks})`).all(...part);
    for (const r of found) if (!kind || r.kind === kind) rows.set(r.id, r);
  }
  const list = [...rows.values()];
  return latest ? read(x, list.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 1)) : inOrder(read(x, list));
}

/** since(h, { kinds, at }) -> the entries of these kinds written at or after `at`, retracted ones left out, in an order respecting `of` and `seen` among
 *  them. Read from where the index says they lie: what was written earlier is not read. */
export function since(h, { kinds, at }) {
  const x = refresh(h.dir);
  const rows = x.db.prepare(`SELECT id, file, off, len, at, kind FROM e WHERE kind IN (${kinds.map(() => '?').join(',')}) AND at >= ?`).all(...kinds, at);
  const gone = new Set(pick(h, { kind: 'retract' }).flatMap((e) => e.of));
  return inOrder(read(x, rows.filter((r) => !gone.has(r.id))));
}

const VIEW = new Map();
export function entries(h) {
  const doc = process.env.PHAROS_SCOPE; if (!doc) throw new Error('PHAROS_SCOPE names no document: use pharos.mjs for the whole log');
  const x = refresh(h.dir), was = VIEW.get(x.dir); if (was && was.version === x.version && was.doc === doc) return was.order;
  const rows = new Map(), take = (list) => { for (const r of list) rows.set(r.id, r); return list; };
  const own = take(select(x, 'doc', [doc])); take(select(x, 'obs', own.filter((r) => r.kind === 'observation').map((r) => r.id)));
  const keys = [...new Set([...rows.values()].map((r) => r.key).filter(Boolean))];
  const same = take(select(x, 'key', keys));
  const clauses = take(select(x, 'addr', [...new Set(same.filter((r) => r.kind === 'clause').map((r) => r.addr))]));
  take(select(x, 'key', [...new Set(clauses.map((r) => r.key).filter(Boolean))]));
  take(select(x, 'obs', [...new Set([...rows.values()].filter((r) => r.kind === 'clause').map((r) => r.obs))]).filter((r) => r.kind === 'retraction'));
  take(select(x, 'kind', ['kind', 'frame', 'retract', 'same_work'])); // what was taken back, and which sources are one, bear on every document
  if ([...rows.values()].some((r) => r.kind === 'meaning_choice')) throw new Error('this document touches chosen meanings: whose words they are is asked over every document (use pharos.mjs)');
  const order = inOrder(read(x, [...rows.values()])); VIEW.set(x.dir, { version: x.version, doc, order }); return order;
}

/** newestObservation(dir, source) → the document of the latest observation (from that source, if named) */
export function newestObservation(dir, source = null) {
  const x = refresh(dir), rows = x.db.prepare("SELECT id, file, off, len, at FROM e WHERE kind = 'observation' ORDER BY at DESC").all();
  for (const r of rows) { const [e] = read(x, [r]); if (e.body.doc && (!source || e.body.source === source)) return e.body.doc; }
  return null;
}
export const size = (dir) => { const x = refresh(dir); return { entries: x.db.prepare('SELECT count(*) AS n FROM e').get().n, bytesRead: x.bytes }; };

export function getBlob(h, hash) {
  const x = refresh(h.dir), at = x.blobAt.get(hash); if (!at) return pieceAt(placeOf(h.dir), hash);
  const b = Buffer.alloc(at.len), fd = fs.openSync(path.join(x.dir, at.file), 'r'); try { fs.readSync(fd, b, 0, at.len, at.off); } finally { fs.closeSync(fd); }
  x.bytes += at.len; return hex(b) === hash ? b : null;
}

/** putBlob(h, bytes) — as pharos.mjs, without reading the blobs already there: the chain is taken from where the index last checked it */
export function putBlob(h, bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), hash = hex(b);
  return withLock(h.blobFile, () => {
    const x = refresh(h.dir); if (x.blobAt.get(hash)) return hash;
    const name = path.basename(h.blobFile), had = x.file.get(name);
    if (!had?.chain || !fs.existsSync(h.blobFile) || fs.statSync(h.blobFile).size !== had.seen) return base.putBlob(h, b); // no file yet, or a torn end
    fs.appendFileSync(h.blobFile, base.frameRecord(2, b, Buffer.from(had.chain, 'hex')).bytes);
    return hash;
  });
}

/** count(h) → how many entries the whole log holds */
export const count = (h) => refresh(h.dir).db.prepare('SELECT count(*) AS n FROM e').get().n;
/** scope(doc) — the document the entries given from now on bear on */
export const scope = (doc) => { process.env.PHAROS_SCOPE = doc; };

const declared = (x, name) => read(x, x.db.prepare("SELECT id, file, off, len FROM e WHERE addr = ? AND kind = 'kind'").all(`kind:${name}`))[0] ?? null;
export function hasKind(h, kind) { return !!declared(refresh(h.dir), kind); }

/** open(name, opts) — as pharos.mjs, except that whether the log has its frame is asked of the index instead of by reading its files */
export function open(name = 'default', opts = {}) {
  const dir = opts.dir ? path.resolve(opts.dir) : null, framed = dir && fs.existsSync(dir) && !!refresh(dir).db.prepare("SELECT 1 AS y FROM e WHERE kind = 'frame' LIMIT 1").get();
  return base.open(name, framed ? { ...opts, frame: false } : opts);
}

/** weave(h, input) — the same entry pharos.mjs would write (seen = the log's frontier), found from the index instead of the whole log */
export function weave(h, input) {
  const plain = input && typeof input === 'object' && !['frame', 'holon', 'retract'].includes(input.kind) && !fs.existsSync(path.join(h.dir, 'commons.on'));
  if (!plain) return base.weave(h, input);
  return withLock(h.file, () => {
    const x = refresh(h.dir);
    if (x.db.prepare("SELECT 1 AS y FROM e WHERE kind = 'retract' LIMIT 1").get()) return base.weave(h, input);
    const { cell, kind, addr, body } = input, of = [...new Set(input.of ?? [])].sort(), basis = input.basis ?? {};
    const refuse = (code, why) => { throw new base.PharosError(code, why); };
    for (const k of Object.keys(input)) if (!['cell', 'kind', 'addr', 'body', 'of', 'basis'].includes(k)) refuse('UNKNOWN_FIELD', `unknown field ${k}`);
    if (typeof addr !== 'string' || !addr || body === undefined) refuse('BAD_ENTRY', 'addr and body are required');
    const decl = kind === 'kind' ? { body: { cell: 'DEF·Figure' } } : declared(x, kind); if (!decl) refuse('UNDECLARED_KIND', `kind ${kind} is not declared in this pharos`);
    if (decl.body.cell !== cell) refuse('KIND_CELL_MISMATCH', `kind ${kind} is declared at ${decl.body.cell}, not ${cell}`);
    if (kind === 'kind') { if (!body || typeof body.name !== 'string' || typeof body.cell !== 'string') refuse('BAD_KIND', 'kind body needs {name, cell}'); const prior = declared(x, body.name); if (prior && prior.body.cell !== body.cell) refuse('KIND_REDECLARED', `kind ${body.name} is already declared at ${prior.body.cell}`); }
    const known = x.db.prepare('SELECT 1 AS y FROM e WHERE id = ?'); for (const id of of) if (!known.get(id)) refuse('UNKNOWN_OF', `of references unknown entry ${id}`);
    // the same content from the same writer, with nothing different said at the address since, is the same entry
    const at_ = inOrder(read(x, x.db.prepare('SELECT id, file, off, len FROM e WHERE addr = ? AND cell = ?').all(addr, cell))), last = at_.at(-1), content = (e) => base.canonical({ cell: e.cell, kind: e.kind, addr: e.addr, body: e.body, of: e.of, basis: e.basis, by: e.by });
    if (last && content(last) === base.canonical({ cell, kind, addr, body, of, basis, by: h.by })) return last;
    const seen = x.db.prepare('SELECT id FROM e WHERE leaf = 1 ORDER BY id').all().map((r) => r.id);
    const entry = { v: 1, cell, kind, addr, body, of, basis, seen, by: h.by, at: new Date().toISOString() }; entry.id = base.entryId(entry);
    if (h.format === 'phb') { // where the writer's file stands is in the index, so appending reads none of it again
      const name = path.basename(h.file), had = x.file.get(name);
      if (had?.chain) { const made = new Map(); base.knownTail(h.file, { ino: had.ino, end: had.seen, chain: Buffer.from(had.chain, 'hex'), known: { get: (k) => made.get(k) ?? x.textAt.get(name, k)?.off, set: (k, v) => made.set(k, v) } }); }
    }
    base.appendEntries(h, [entry], { chained: true });
    return entry;
  });
}
