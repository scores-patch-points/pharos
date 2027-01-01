// pharos: the one shared log. Node built-ins only. See SPEC.md.
import { judge, KINDS as COMMONS_KINDS } from './commons.mjs';
import { withLock } from './lock.mjs';
import fs, { sealDir, sealedRoot as sealedAt } from './disk.mjs'; // node:fs, except that a sealed folder is kept encrypted at rest
import os from 'node:os';
import { pieceAt, placeOf, putPiece } from './pieces.mjs';
import { where } from './where.mjs';
import { PLACE, Blobs, dueAt, loadPlace, savePlace } from './place.mjs'; // where a large file's things lie, so that opening it reads what is new
import { activate, appended } from './members.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CELLS = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'cells.json'), 'utf8'));
const RANK = new Map(CELLS.cells.map((c) => [c.id, c.rank]));

// The protocol's own kinds are always valid, declared or not (so no retraction can strand the protocol).
// open() also writes them as ordinary kind entries, so the log itself declares them.
const BOOT = { frame: 'NUL·Ground', kind: 'DEF·Figure', holon: 'DEF·Pattern', retract: 'NUL·Figure' };
const ALLOWED = new Set(['cell', 'kind', 'addr', 'body', 'of', 'basis']);
const COMPUTED = new Set(['v', 'seen', 'at', 'id', 'by']);

export class PharosError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'PharosError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

// ---- canonical JSON and ids -------------------------------------------------

export function canonical(v) {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string': return JSON.stringify(v);
    case 'boolean': return v ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(v)) throw new PharosError('BAD_JSON', 'non-finite number in entry');
      return JSON.stringify(v);
    case 'object': {
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) if (!(i in v)) throw new PharosError('BAD_JSON', `sparse array hole at ${i}`);
        return '[' + v.map(canonical).join(',') + ']';
      }
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) throw new PharosError('BAD_JSON', 'only plain objects are JSON (no Date, Map, Set, class instances)');
      return '{' + Object.keys(v).sort().map((k) => {
        if (v[k] === undefined) throw new PharosError('BAD_JSON', `undefined value at key ${k}`);
        return JSON.stringify(k) + ':' + canonical(v[k]);
      }).join(',') + '}';
    }
    default:
      throw new PharosError('BAD_JSON', `value of type ${typeof v} is not JSON`);
  }
}

export function entryId(entry) {
  const { id, ...rest } = entry; // eslint-disable-line no-unused-vars
  return crypto.createHash('sha256').update(canonical(rest)).digest('hex');
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isStrArr = (x) => Array.isArray(x) && x.every((s) => typeof s === 'string');

function invalid(e) {
  try {
    if (!isObj(e)) return 'not an object';
    if (e.v !== 1) return 'bad version';
    for (const k of ['cell', 'kind', 'addr', 'by', 'at', 'id']) if (typeof e[k] !== 'string') return `bad ${k}`;
    if (!RANK.has(e.cell)) return 'unknown cell';
    if (!isStrArr(e.of) || !isStrArr(e.seen)) return 'bad of/seen';
    if (!isObj(e.basis) || !('body' in e)) return 'bad basis/body';
    if (entryId(e) !== e.id) return 'id does not match content';
  } catch (err) {
    return 'bad json value';
  }
  return null;
}

// ---- handle and storage -----------------------------------------------------

export function open(name = 'default', opts = {}) {
  const dir = where(name, opts.dir);
  const writer = opts.writer || `${os.hostname().split('.')[0]}-${process.pid}`;
  if (!/^[A-Za-z0-9._-]+$/.test(writer)) throw new PharosError('BAD_WRITER', `writer must match [A-Za-z0-9._-]+: ${writer}`);
  fs.mkdirSync(dir, { recursive: true });
  if (opts.sealed ?? process.env.PHAROS_SEAL === '1') sealDir(dir); // asked to be sealed: a folder already holding plain logs is refused
  const format = opts.format || process.env.PHAROS_FORMAT || 'phb'; // binary; 'jsonl' (lines of text) when asked for. A folder may hold both
  if (format !== 'jsonl' && format !== 'phb') throw new PharosError('BAD_FORMAT', `format is jsonl or phb, not ${format}`);
  const h = { name, dir, writer, by: writer, format, file: path.join(dir, writer + (format === 'phb' ? '.phb' : '.jsonl')), blobFile: path.join(dir, writer + '.phb'), ...(opts.only ? { only: opts.only } : {}) };
  if (opts.frame !== false && !hasFrame(h)) {
    // Another process may create the frame first; that is fine, the frame is then already there.
    try { weave(h, { cell: BOOT.frame, kind: 'frame', addr: `frame:${name}`, body: { name, epoch: new Date().toISOString(), assumed: [] } }); }
    catch (err) { if (!(err instanceof PharosError && err.code === 'FRAME_EXISTS')) throw err; }
    const have = declaredKinds(view(h));
    for (const [k, cell] of Object.entries(BOOT)) {
      if (!have.has(k)) weave(h, { cell: BOOT.kind, kind: 'kind', addr: `kind:${k}`, body: { name: k, cell } });
    }
  }
  if (opts.members !== false && (opts.frame !== false || hasFrame(h))) activate(h); // a log in use wakes its members (lib/members.mjs); a frameless merge source does not
  return h;
}

const logFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') || f.endsWith('.phb')).sort() : []);

// A BACKWARD FOLD OVER THE LOG, for a question one entry answers: read only what is relevant, newest first, and stop at the answer. Files newest (by mtime) first, and
// within a file from its END (the log is append-only, so the latest state of anything is nearest the end); the file is searched as raw bytes for `needle` (canonical JSON
// writes its keys sorted and compact, so the substring is stable) and a hit is CONFIRMED by parsing the line it sits on and asking `confirm(entry)`. No view, no causal
// order, no hashing: callers used to build the whole view for these questions (open() loaded the whole directory to ask whether the frame exists: 14 s; asking whether a kind
// is declared built the view again: 26 s, on a log of 294 writer files and 214,481 entries). PHB files are decoded whole (their records are framed, not lines).
function foldBack(h, needle, kind, confirm) {
  const files = logFiles(h.dir).map((f) => { let m = 0; try { m = fs.statSync(path.join(h.dir, f)).mtimeMs; } catch (err) { /* vanished */ } return { f, m }; }).sort((a, b) => b.m - a.m);
  const pat = Buffer.from(needle), binary = files.filter(({ f }) => f.endsWith('.phb'));
  // a binary file is not decoded whole to answer one question: first the HEAD of each (a frame and the declarations of kinds are written early), then the entries of that kind, from where they lie
  for (const { f } of binary) { try { if (headEntries(h.dir, f).some(confirm)) return true; } catch (err) { /* vanished */ } }
  for (const { f } of binary) { try { if (kindsIn(h.dir, f, (k) => k === kind).some(confirm)) return true; } catch (err) { /* vanished */ } }
  for (const { f } of files) {
    if (f.endsWith('.phb')) continue;
    let buf; try { buf = fs.readFileSync(path.join(h.dir, f)); } catch (err) { continue; }
    for (let at = buf.lastIndexOf(pat); at >= 0; at = at > 0 ? buf.lastIndexOf(pat, at - 1) : -1) {
      const start = buf.lastIndexOf(10, at) + 1; let end = buf.indexOf(10, at); if (end < 0) end = buf.length;
      try { if (confirm(JSON.parse(buf.subarray(start, end).toString('utf8')))) return true; } catch (err) { /* a torn line */ }
    }
  }
  return false;
}

const HEAD = 65536;
function headEntries(dir, f) {
  const p = path.join(dir, f), size = fs.statSync(p).size, texts = textsOf(p), out = [];
  for (const r of phbRecords(bytesAt(p, 0, Math.min(size, HEAD)), { file: f }).records) { if (r.kind !== REC.ENTRY) continue; try { const e = decodeEntry(r.payload, texts); if (!invalid(e)) out.push(e); } catch (err) { /* not an entry we read */ } }
  return out;
}

// Does ANY writer's file hold the frame? Remembered per process once found, as hasKind does: the log is append-only, so a frame found stays found, and every open() of a
// log used to scan it backward again (measured 2026-12-06: 5 of 9 seconds of two warm document reads, which open the log several times each). A deleted folder forgets it.
const FRAMES_SEEN = new Set();
function hasFrame(h) {
  if (FRAMES_SEEN.has(h.dir)) { if (fs.existsSync(h.dir)) return true; FRAMES_SEEN.delete(h.dir); }
  if (foldBack(h, '"kind":"frame"', 'frame', (e) => e.kind === 'frame')) { FRAMES_SEEN.add(h.dir); return true; }
  return false;
}

// Is the kind declared, anywhere in this log? Remembered per process once found.
const KINDS_SEEN = new Set();
export function hasKind(h, kind) {
  const key = `${h.dir}|${kind}`; if (KINDS_SEEN.has(key)) return true;
  if (foldBack(h, `"addr":"kind:${kind}"`, 'kind', (e) => e.kind === 'kind' && e.addr === `kind:${kind}`)) { KINDS_SEEN.add(key); return true; }
  return false;
}

// SCHEMA FIRST, THEN THE CURRENT STATE BY A BACKWARD FOLD. The schema of a log is its frame and its kind declarations (few, written once); the data entries are read against it and only as far as the
// question needs. `schema(h)` finds the schema entries by a raw scan (no view); `recent` and `current` read the DATA backward, newest first, matching lines only, and stop early:
//   recent(h, { kinds, limit, since })  the newest entries of these kinds (retracted ones skipped), newest first; stops once `limit` are found and no older file can hold a newer one
//   current(h, { kind, addr, limit })   the CURRENT state: for each address, the latest entry of that kind (retracted ones skipped), newest first
// Order is by the entry's own `at`, then id. A file's mtime is the last time it was appended to, so a file older than the newest entry we hold cannot contain a newer one: that is the early stop.
function scanLines(h, needles, kinds, visit) { // kinds: of a binary file, only the entries of these are read
  const files = logFiles(h.dir).map((f) => { let m = 0; try { m = fs.statSync(path.join(h.dir, f)).mtimeMs; } catch (err) { /* vanished */ } return { f, m }; }).sort((a, b) => b.m - a.m);
  const pats = needles.map((n) => Buffer.from(n));
  for (let i = 0; i < files.length; i++) {
    const { f } = files[i], next = files[i + 1]?.m ?? 0;
    let found = [];
    if (f.endsWith('.phb')) { try { found = kindsIn(h.dir, f, (k) => kinds.has(k)).reverse(); } catch (err) { /* vanished */ } }
    else {
      let buf; try { buf = fs.readFileSync(path.join(h.dir, f)); } catch (err) { continue; }
      const starts = new Set();
      for (const pat of pats) for (let at = buf.lastIndexOf(pat); at >= 0; at = at > 0 ? buf.lastIndexOf(pat, at - 1) : -1) starts.add(buf.lastIndexOf(10, at) + 1);
      for (const st of [...starts].sort((a, b) => b - a)) { let end = buf.indexOf(10, st); if (end < 0) end = buf.length; try { found.push(JSON.parse(buf.subarray(st, end).toString('utf8'))); } catch (err) { /* a torn line */ } }
    }
    if (visit(found, next) === false) return;
  }
}

function retractedIds(h) {
  const out = new Set();
  scanLines(h, ['"kind":"retract"'], new Set(['retract']), (es) => { for (const e of es) if (e.kind === 'retract') for (const t of e.of ?? []) out.add(t); });   // every file: a retraction may sit in a file older than the entry it retracts
  return out;
}

export function schema(h) {
  const kinds = new Map(); let frame = false;
  const retracted = retractedIds(h);
  scanLines(h, ['"kind":"kind"', '"kind":"frame"'], new Set(['kind', 'frame']), (es) => {
    for (const e of es) {
      if (e.kind === 'frame') frame = true;
      else if (e.kind === 'kind' && !retracted.has(e.id) && e.body && typeof e.body.name === 'string' && !kinds.has(e.body.name)) kinds.set(e.body.name, { name: e.body.name, cell: e.body.cell, schema: e.body.schema, id: e.id });
    }
  });
  return { frame, kinds };
}

const newer = (a, b) => (a.at === b.at ? (a.id > b.id ? -1 : 1) : (a.at > b.at ? -1 : 1));
export function recent(h, { kinds, limit = Infinity, since = null } = {}) {
  const want = new Set(Array.isArray(kinds) ? kinds : [kinds]);
  const retracted = retractedIds(h); const got = [];
  scanLines(h, [...want].map((k) => `"kind":"${k}"`), want, (es, nextMtime) => {
    for (const e of es) if (want.has(e.kind) && !retracted.has(e.id) && (!since || e.at >= since)) got.push(e);
    got.sort(newer);
    // stop: we hold `limit` entries and the oldest of them is at least as new as the newest an older file could hold; or everything left is older than `since`
    const nextIso = new Date(nextMtime).toISOString();
    if (got.length >= limit && got[limit - 1].at >= nextIso) return false;
    if (since && nextIso < since) return false;
    return true;
  });
  return got.slice(0, limit);
}

export function current(h, { kind, addr = null, limit = Infinity } = {}) {
  const latest = new Map();
  for (const e of recent(h, { kinds: [kind] })) if ((addr == null || e.addr === addr) && !latest.has(`${e.cell}|${e.addr}`)) latest.set(`${e.cell}|${e.addr}`, e);
  return [...latest.values()].slice(0, limit);
}

// Which of these kinds are NOT declared yet? One backward pass over the log for all of them (each file read once), stopping when every kind has been found.
export function missingKinds(h, kinds) {
  const need = new Map(); for (const k of kinds) if (!KINDS_SEEN.has(`${h.dir}|${k}`)) need.set(k, Buffer.from(`"addr":"kind:${k}"`));
  if (!need.size) return [];
  const files = logFiles(h.dir).map((f) => { let m = 0; try { m = fs.statSync(path.join(h.dir, f)).mtimeMs; } catch (err) { /* vanished */ } return { f, m }; }).sort((a, b) => b.m - a.m);
  for (const { f } of files) {
    if (!need.size) break;
    if (f.endsWith('.phb')) { try { for (const e of kindsIn(h.dir, f, (k) => k === 'kind')) if (need.has(String(e.addr).slice(5)) && e.addr.startsWith('kind:')) { KINDS_SEEN.add(`${h.dir}|${e.addr.slice(5)}`); need.delete(e.addr.slice(5)); } } catch (err) { /* vanished */ } continue; }
    let buf; try { buf = fs.readFileSync(path.join(h.dir, f)); } catch (err) { continue; }
    for (const [k, pat] of [...need]) {
      for (let at = buf.lastIndexOf(pat); at >= 0; at = at > 0 ? buf.lastIndexOf(pat, at - 1) : -1) {
        const start = buf.lastIndexOf(10, at) + 1; let end = buf.indexOf(10, at); if (end < 0) end = buf.length;
        try { const e = JSON.parse(buf.subarray(start, end).toString('utf8')); if (e.kind === 'kind' && e.addr === `kind:${k}`) { KINDS_SEEN.add(`${h.dir}|${k}`); need.delete(k); break; } } catch (err) { /* a torn line */ }
      }
    }
  }
  return [...need.keys()];
}

export function appendEntries(h, ents, { chained = false } = {}) {
  if (!ents.length) return;
  if (h.format === 'phb') appendRecords(h.file, h.writer, ents.map((e) => [REC.ENTRY, e, chained]));
  else append(h, ents.map((e) => canonical(e)));
  appended(h);
}

function append(h, lines) {
  if (!lines.length) return;
  withLock(h.file, () => appendLines(h, lines));
}
function appendLines(h, lines) { // only under the lock
  let prefix = '';
  try {
    const st = fs.statSync(h.file);
    if (st.size > 0) {
      const fd = fs.openSync(h.file, 'r');
      const b = Buffer.alloc(1);
      fs.readSync(fd, b, 0, 1, st.size - 1);
      fs.closeSync(fd);
      if (b[0] !== 10) prefix = '\n'; // a torn last line must not swallow ours
    }
  } catch (err) { /* no file yet */ }
  fs.appendFileSync(h.file, prefix + lines.join('\n') + '\n');
}

// ---- PHB1: the binary store ---------------------------------------------------
// PREREG-S1 (ledgers/pharos-binary). The entry is still DEFINED by its canonical JSON and its id is still sha256 of
// that; this is storage only. One file per writer, `<writer>.phb`:
//   file   := "PHB1" writer(varint length + utf8) record*
//   record := kind(1) length(varint) payload(length) chain(8) size(4, big-endian: the whole record's byte length)
//   chain  := sha256(prevChain || kind || payload)[0:8]; genesis = sha256("PHB1\0" || writer)[0:8]
// record kinds: ENTRY, BLOB, TEXT (an entry's key, written once in the file that says it; entries point to its offset), RESYNC.
// `size` lets a reader walk backward from the end; prevChain sits in the 12 bytes before a record, so one record can be
// checked against its predecessor alone. After a torn tail a writer appends MARKER + a RESYNC record whose chain starts
// from sha256("PHB1\0RESYNC\0" || writer || offset)[0:8], so it appends past the damage, never over it.
const MAGIC = Buffer.from('PHB1');
const MARKER = Buffer.from('\u0000PHB1RESYNC\u0000');
const REC = { ENTRY: 0x01, BLOB: 0x02, TEXT: 0x03, RESYNC: 0x10 };
const HEX64 = /^[0-9a-f]{64}$/;
const sha256b = (...bufs) => { const h = crypto.createHash('sha256'); for (const b of bufs) h.update(b); return h.digest(); };
const genesisOf = (writer) => sha256b(Buffer.from('PHB1\0' + writer)).subarray(0, 8);
const resyncGenesis = (writer, offset) => sha256b(Buffer.from(`PHB1\0RESYNC\0${writer}\0${offset}`)).subarray(0, 8);
const chainOf = (prev, kind, payload) => sha256b(prev, Buffer.from([kind]), payload).subarray(0, 8);
const varint = (n) => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0); return Buffer.from(out); };
function readVarint(buf, at) { let n = 0, mul = 1, i = at; for (;;) { if (i >= buf.length || i - at > 8) return null; const b = buf[i++]; n += (b & 127) * mul; if (b < 128) return [n, i]; mul *= 128; } }
const str = (x) => { const b = Buffer.from(String(x), 'utf8'); return Buffer.concat([varint(b.length), b]); };
const idref = (x) => (typeof x === 'string' && HEX64.test(x) ? Buffer.concat([Buffer.from([0]), Buffer.from(x, 'hex')]) : Buffer.concat([Buffer.from([1]), str(x)]));
const ENTRY_KEYS = new Set(['v', 'cell', 'kind', 'addr', 'body', 'of', 'basis', 'seen', 'by', 'at', 'id']);
// PACKED TEXT: the addr, body and basis of codings 3 and 4. Pieces, ended by END: TEXT, ID (64 hex characters kept as their 32 bytes), or the
// entry's own key, written once per file in a TEXT record, put back as it is (KEY) or as a JSON string (KEYLIT). Storage only: the entry is unchanged.
const PIECE = { END: 0, TEXT: 1, ID: 2, KEY: 3, KEYLIT: 4 };
const IDS = /([0-9a-f]{64})/; // regex-ok: a hash
function pieces(out, text) {
  text.split(IDS).forEach((t, i) => { if (i % 2) out.push(Buffer.from([PIECE.ID]), Buffer.from(t, 'hex')); else if (t) out.push(Buffer.from([PIECE.TEXT]), str(t)); });
}
const packed = (text) => { const out = []; pieces(out, text); out.push(Buffer.from([PIECE.END])); return Buffer.concat(out); };
const keyOf = (e) => (typeof e.body?.key === 'string' && e.body.key ? e.body.key : null);
function encodeEntry(e, chained = false, keyAt = null) { // keyAt: where in this file the TEXT record holding the entry's key begins
  const ms = Date.parse(e.at), timed = Number.isInteger(ms) && ms >= 0 && new Date(ms).toISOString() === e.at;
  const extra = Object.fromEntries(Object.entries(e).filter(([k]) => !ENTRY_KEYS.has(k)));
  const key = keyAt === null ? null : keyOf(e), addr = [], body = [], text = canonical(e.body);
  if (key !== null && e.addr.endsWith(key)) { pieces(addr, e.addr.slice(0, -key.length)); addr.push(Buffer.from([PIECE.KEY])); } else pieces(addr, e.addr);
  if (key !== null) text.split(JSON.stringify(key)).forEach((t, i) => { if (i) body.push(Buffer.from([PIECE.KEYLIT])); pieces(body, t); }); else pieces(body, text);
  const end = Buffer.from([PIECE.END]);
  return Buffer.concat([
    Buffer.from([chained ? 4 : 3]), varint(e.v), str(e.cell), str(e.kind), varint(key === null ? 0 : keyAt), ...addr, end, ...body, end,
    varint(e.of.length), ...e.of.map(idref), packed(canonical(e.basis)), varint(e.seen.length), ...e.seen.map(idref),
    str(e.by), timed ? Buffer.concat([Buffer.from([0]), varint(ms)]) : Buffer.concat([Buffer.from([1]), str(e.at)]),
    idref(e.id), str(Object.keys(extra).length ? canonical(extra) : ''),
  ]);
}
/** the pieces at p[i…] put together → [text, where they end]. keyText() gives the entry's key. */
function unpack(p, i, keyText = null) {
  let out = '';
  for (;;) {
    if (i >= p.length) throw new Error('short');
    const t = p[i++];
    if (t === PIECE.END) return [out, i];
    if (t === PIECE.TEXT) { const r = readVarint(p, i); if (!r || r[1] + r[0] > p.length) throw new Error('short'); out += p.toString('utf8', r[1], r[1] + r[0]); i = r[1] + r[0]; continue; }
    if (t === PIECE.ID) { if (i + 32 > p.length) throw new Error('short'); out += p.toString('hex', i, i + 32); i += 32; continue; }
    if ((t !== PIECE.KEY && t !== PIECE.KEYLIT) || !keyText) throw new Error('piece');
    out += t === PIECE.KEY ? keyText() : JSON.stringify(keyText());
  }
}
const chainedCoding = (payload) => payload[0] === 2 || payload[0] === 4;
function decodeEntry(p, textAt = null) {
  // S1-A1 (post-result, disclosed): keys come out in canonical (sorted) order, so a decoded entry is indistinguishable
  // from JSON.parse of its canonical line; strings and hex are read straight from the buffer.
  let i = 0;
  const vi = () => { let n = 0, mul = 1; for (;;) { if (i >= p.length) throw new Error('varint'); const b = p[i++]; n += (b & 127) * mul; if (b < 128) return n; mul *= 128; } };
  const s = () => { const n = vi(); if (i + n > p.length) throw new Error('short'); const out = p.toString('utf8', i, i + n); i += n; return out; };
  const id = () => { if (i >= p.length) throw new Error('short'); if (p[i++] === 0) { if (i + 32 > p.length) throw new Error('short'); const out = p.toString('hex', i, i + 32); i += 32; return out; } return s(); };
  const ver = p[i++];
  if (ver < 1 || ver > 4) throw new Error('entry coding'); // 2 and 4 = chained: descends from every earlier record of its file (S2)
  const v = vi(), cell = s(), kind = s(), pack = ver > 2, keyAt = pack ? vi() : 0;
  let key = null; const keyText = keyAt ? () => (key ??= textAt(keyAt)) : null;
  const joined = () => { if (!pack) return s(); const [out, end] = unpack(p, i, keyText); i = end; return out; };
  const addr = joined(), body = JSON.parse(joined());
  const of = new Array(vi()); for (let k = 0; k < of.length; k++) of[k] = id();
  const basis = JSON.parse(joined());
  const seen = new Array(vi()); for (let k = 0; k < seen.length; k++) seen[k] = id();
  const by = s(); const at = p[i++] === 0 ? new Date(vi()).toISOString() : s(); const eid = id();
  const extra = s();
  if (i !== p.length) throw new Error('trailing bytes');
  const e = { addr, at, basis, body, by, cell, id: eid, kind, of, seen, v };
  if (!extra) return e;
  const all = { ...e, ...JSON.parse(extra) };
  return Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
}
export const frameRecord = (kind, payload, prev) => {
  const chain = chainOf(prev, kind, payload), head = Buffer.concat([Buffer.from([kind]), varint(payload.length)]);
  const size = head.length + payload.length + 12, tail = Buffer.alloc(4); tail.writeUInt32BE(size);
  return { bytes: Buffer.concat([head, payload, chain, tail]), chain };
};
// Read one record at `at` (forward). Returns { kind, payload, chain, end } or null when the bytes are not a record.
function recordAt(buf, at) {
  if (at >= buf.length) return null;
  const kind = buf[at], r = readVarint(buf, at + 1); if (!r) return null;
  const [len, pstart] = r, end = pstart + len + 12;
  if (end > buf.length) return null;
  const size = buf.readUInt32BE(end - 4);
  if (size !== end - at) return null;
  return { kind, payload: buf.subarray(pstart, pstart + len), chain: buf.subarray(pstart + len, pstart + len + 8), end };
}
function headerLen(buf, writer) {
  if (buf.length < 4 || !buf.subarray(0, 4).equals(MAGIC)) return null;
  const r = readVarint(buf, 4); if (!r) return null;
  const end = r[1] + r[0]; if (end > buf.length) return null;
  if (writer != null && buf.subarray(r[1], end).toString('utf8') !== writer) return null;
  return { end, writer: buf.subarray(r[1], end).toString('utf8') };
}
/** Every record of a PHB buffer, forward, chain-verified. Damage stops verification until a RESYNC marker. `shift`: the buffer is a file's header
 *  followed by its bytes from further on; offsets are given, and resync marks checked, as they are in the file. */
export function phbRecords(buf, { file = '', from = null, shift = 0 } = {}) {
  const out = [], corrupt = [];
  const hdr = headerLen(buf, null);
  if (!hdr) return { records: out, corrupt: [{ file, offset: 0, reason: 'not a PHB1 file' }], last: null, end: 0, writer: null };
  let at = from ? from.at : hdr.end, prev = from ? from.chain : genesisOf(hdr.writer), lastGood = at;
  while (at < buf.length) {
    if (buf.subarray(at, at + MARKER.length).equals(MARKER)) { prev = resyncGenesis(hdr.writer, at + shift); at += MARKER.length; continue; }
    const rec = recordAt(buf, at);
    if (!rec || !chainOf(prev, rec.kind, rec.payload).equals(rec.chain)) {
      const next = buf.indexOf(MARKER, at + 1);
      corrupt.push({ file, offset: at + shift, reason: rec ? 'chain broken: this record and the rest until a resync are unverifiable' : 'torn or malformed record' });
      if (next < 0) { at = buf.length; break; }
      at = next; continue;
    }
    out.push({ kind: rec.kind, payload: rec.payload, offset: at + shift, end: rec.end + shift, prevChain: prev });
    prev = Buffer.from(rec.chain); at = rec.end; lastGood = at;
  }
  return { records: out, corrupt, last: { at: lastGood + shift, chain: prev }, end: lastGood + shift, writer: hdr.writer };
}
/** Walk a PHB buffer BACKWARD by each record's trailing size; frames only (S2 verifies what it reads). */
export function phbBackward(buf) {
  const hdr = headerLen(buf, null); if (!hdr) return [];
  const out = []; let end = buf.length;
  while (end > hdr.end) {
    if (end - 4 < hdr.end) break;
    const size = buf.readUInt32BE(end - 4), at = end - size;
    if (size < 13 || at < hdr.end) break;
    const rec = recordAt(buf, at); if (!rec || rec.end !== end) break;
    out.push({ kind: rec.kind, offset: at, end });
    end = buf.subarray(at - MARKER.length, at).equals(MARKER) ? at - MARKER.length : at;
  }
  return out;
}
const bytesAt = (p, from, len) => { const b = Buffer.alloc(len), fd = fs.openSync(p, 'r'); try { return b.subarray(0, fs.readSync(fd, b, 0, len, from)); } finally { fs.closeSync(fd); } };
/** textsOf(file) → the key stored at an offset of that file, read once */
export function textsOf(p) {
  const had = new Map();
  return (off) => {
    let t = had.get(off); if (t !== undefined) return t;
    const head = bytesAt(p, off, 11), n = readVarint(head, 1); if (!n) throw new Error('no text record there');
    const rec = recordAt(bytesAt(p, off, n[1] + n[0] + 12), 0); if (!rec || rec.kind !== REC.TEXT) throw new Error('no text record there');
    t = unpack(rec.payload, 0)[0]; had.set(off, t); return t;
  };
}
/** entryRecord(bytes of one whole ENTRY record, textsOf(file)) → the entry */
export function entryRecord(bytes, texts) { const rec = recordAt(bytes, 0); if (!rec || rec.kind !== REC.ENTRY) throw new Error('no entry record there'); return decodeEntry(rec.payload, texts); }
/** phbFrom(file, size, resume) — the records of a file after `resume` ({at, chain}), or all of them: only those bytes and the header are read */
export function phbFrom(p, size, resume = null) { const records = [], x = phbScan(p, size, resume, (r) => records.push(r)); return { records, ...x }; }
/** phbScan(file, size, resume, take) — the same records in the same order as phbRecords gives for the whole file, handed over one at a time, with no more of the file held than a window (or the one
 *  record that is larger). A blob comes as { hash, at, length }: its bytes are read again only when `payload` is asked for. */
export function phbScan(p, size, resume, take) {
  const file = path.basename(p), corrupt = [], fd = fs.openSync(p, 'r'); let buf = Buffer.alloc(0), base = 0;
  const need = (at, n) => { // the bytes from `at`, n of them or as many as there are, are in buf → where they begin in it
    if (at < base || Math.min(size, at + n) > base + buf.length) { const len = Math.min(size - at, Math.max(PLACE.window, n)), b = Buffer.alloc(len); let got = 0; while (got < len) { const r = fs.readSync(fd, b, got, Math.min(len - got, 1 << 30), at + got); if (!r) break; got += r; } buf = b.subarray(0, got); base = at; }
    return at - base;
  };
  const recordHere = (at) => { // null: the bytes there are not a record. A length that damage made up is found out by the size at its end, before anything of that length is read
    let i = need(at, 11); const r = readVarint(buf, i + 1); if (!r) return null; const whole = r[1] - i + r[0] + 12; if (at + whole > size) return null;
    if (whole > PLACE.window) { i = need(at + whole - 4, 4); if (buf.length < i + 4 || buf.readUInt32BE(i) !== whole) return null; }
    i = need(at, whole); return recordAt(buf, i);
  };
  const markerAfter = (at) => { for (let from = at; from < size;) { const i = need(from, MARKER.length), k = buf.indexOf(MARKER, i); if (k >= 0) return base + k; const next = base + buf.length - MARKER.length + 1; if (base + buf.length >= size || next <= from) return -1; from = next; } return -1; };
  try {
    need(0, 4 + 9 + 512); const hdr = headerLen(buf, null);
    if (!hdr) return { corrupt: [{ file, offset: 0, reason: 'not a PHB1 file' }], last: null, end: 0, writer: null };
    let at = resume ? resume.at : hdr.end, prev = resume ? resume.chain : genesisOf(hdr.writer), lastGood = at;
    while (at < size) {
      const i = need(at, MARKER.length); if (buf.subarray(i, i + MARKER.length).equals(MARKER)) { prev = resyncGenesis(hdr.writer, at); at += MARKER.length; continue; }
      const rec = recordHere(at);
      if (!rec || !chainOf(prev, rec.kind, rec.payload).equals(rec.chain)) {
        corrupt.push({ file, offset: at, reason: rec ? 'chain broken: this record and the rest until a resync are unverifiable' : 'torn or malformed record' });
        const next = markerAfter(at + 1); if (next < 0) break; at = next; continue;
      }
      const end = base + rec.end, r = { kind: rec.kind, offset: at, end, prevChain: prev };
      if (rec.kind === REC.BLOB) { const n = rec.payload.length, from = end - 12 - n; Object.assign(r, { hash: sha256b(rec.payload).toString('hex'), at: from, length: n }); Object.defineProperty(r, 'payload', { get: () => bytesAt(p, from, n) }); }
      else r.payload = Buffer.from(rec.payload); // its own copy: a piece of the window would keep all of it
      take(r); prev = Buffer.from(rec.chain); at = end; lastGood = at;
    }
    return { corrupt, last: { at: lastGood, chain: prev }, end: lastGood, writer: hdr.writer };
  } finally { fs.closeSync(fd); }
}
/** checkFile(path) — every byte of a binary log file read and its chain followed from the start, whatever place was kept → { records, blobs, end, corrupt } */
export function checkFile(p) { let records = 0, blobs = 0; const size = fs.statSync(p).size, x = phbScan(p, size, null, (r) => { records++; if (r.kind === REC.BLOB) blobs++; }); return { records, blobs, end: x.end, whole: x.end === size, corrupt: x.corrupt }; }
const keptPlace = (p, st) => (sealedAt(path.dirname(path.resolve(p))) ? null : loadPlace(p, st, lastBytes));
// what a writer needs to know of the file it appends to: where its chain stands, and where each key it already holds begins
const TAILS = new Map();
const textHash = (payload) => sha256b(payload).toString('hex').slice(0, 32);
/** knownTail(file, {ino, end, chain, known}) — for a caller that keeps these itself (scoped.mjs), so that appending reads nothing again */
export function knownTail(file, tail) { TAILS.set(file, tail); }
function tailOf(file) { // only under the lock
  let st = null; try { st = fs.statSync(file); } catch (err) { return null; }
  if (!st.size) return null;
  let t = TAILS.get(file);
  if (!t || t.ino !== st.ino || st.size < t.end) t = null;
  if (t && st.size === t.end) return { ...t, whole: true, size: st.size };
  if (!t) { const kept = keptPlace(file, st); if (kept) t = { end: kept.end, chain: kept.chain, known: kept.known }; }
  const known = t?.known ?? new Map(); let lastEnd = 0;
  const scan = phbScan(file, st.size, t ? { at: t.end, chain: t.chain } : null, (r) => { lastEnd = r.end; if (r.kind === REC.TEXT) known.set(textHash(r.payload), r.offset); });
  const whole = scan.end === st.size && !scan.corrupt.some((c) => c.offset >= lastEnd);
  return { ino: st.ino, end: scan.end, chain: scan.last?.chain, known, whole, size: st.size };
}
function appendRecords(file, writer, recs) { // recs: [REC.ENTRY, entry, chained] or [kind, payload]
  if (!recs.length) return;
  withLock(file, () => appendFramed(file, writer, recs));
}
function appendFramed(file, writer, recs) { // only under the lock: the chain starts from what is the end of the file NOW
  const t = tailOf(file), parts = [], known = t?.known ?? new Map();
  let prev, at = t?.size ?? 0;
  const put = (bytes) => { parts.push(bytes); at += bytes.length; };
  const frame = (kind, payload) => { const r = frameRecord(kind, payload, prev); put(r.bytes); prev = r.chain; };
  if (!t) { put(Buffer.concat([MAGIC, str(writer)])); prev = genesisOf(writer); }
  else if (t.whole) prev = t.chain;
  else { prev = resyncGenesis(writer, at); put(MARKER); frame(REC.RESYNC, Buffer.alloc(0)); }
  for (const [kind, what, chained] of recs) {
    if (kind !== REC.ENTRY) { frame(kind, what); continue; }
    const key = keyOf(what); let keyAt = null;
    if (key !== null) {
      const payload = packed(key), h = textHash(payload);
      keyAt = known.get(h) ?? null;
      if (keyAt === null) { keyAt = at; frame(REC.TEXT, payload); known.set(h, keyAt); }
    }
    frame(kind, encodeEntry(what, chained, keyAt));
  }
  fs.appendFileSync(file, Buffer.concat(parts));
  TAILS.set(file, { ino: fs.statSync(file).ino, end: at, chain: prev, known });
}
// Where a blob stands: the first file, by name, that holds it. Each file keeps its own list, followed as it grows; no entry is looked at. (Before 2026-12-26 every file's
// entries and blobs were gathered anew for each blob put or fetched: 12 ms a blob on a log of 25,000 entries.)
function blobAt(h, hash) {
  for (const f of logFiles(h.dir)) { let at; try { at = rowsOf(h.dir, f).blobs.get(hash); } catch (err) {
    if (err.code !== 'PLACE_GONE') continue; // vanished
    letGo(h.dir, f); try { at = rowsOf(h.dir, f).blobs.get(hash); } catch (again) { if (again.code !== 'PLACE_GONE') continue; letGo(h.dir, f); at = rowsOf(h.dir, f, { place: false }).blobs.get(hash); } // another process made a newer place, or it is damaged
  } if (at) return at; }
  return null;
}
export function putBlob(h, bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const hash = sha256b(b).toString('hex');
  if (blobAt(h, hash)) return hash;
  appendRecords(h.blobFile, h.writer, [[REC.BLOB, b]]);
  return hash;
}
export function getBlob(h, hash) {
  const at = blobAt(h, hash); if (!at) return pieceAt(placeOf(h.dir), hash);
  const buf = bytesAt(path.join(h.dir, at.file), at.offset, at.length); // its own bytes only: the whole writer file was read here for each blob, and a file in use grows
  return sha256b(buf).toString('hex') === hash ? buf : null;
}

/** putMade(h, bytes) — as putBlob, for what the caller made and would make the very same again: kept once for all the logs of an instance (pieces.mjs), or in this log where there is no such place */
export function putMade(h, bytes) { const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), place = placeOf(h.dir); return place ? putPiece(place, b) : putBlob(h, b); }

/** fileEntries(path) → { entries, corrupt }: the valid entries of one writer file, either format */
export function fileEntries(p) { const c = parseFile(path.dirname(path.resolve(p)), path.basename(p)); return { entries: c.ents, corrupt: c.corrupt }; }

// One parsed file, cached by path. Files are append-only, so when only the tail grew (and the cached
// part ended on a newline) just the new bytes are read and checked; otherwise the file is re-parsed.
const CACHE = new Map();
// Did the file only GROW since it was read? Its inode and size cannot say so alone: a file written again in place, longer, has both. The last bytes read must still stand where they stood.
const LAST = 1024; // DECLARED, typed in: how many of them are looked at. An entry's line ends in its id and causes, a record in its chain; each stands for everything before it.
const lastBytes = (p, size) => sha256b(bytesAt(p, Math.max(0, size - LAST), Math.min(size, LAST))).toString('hex');
const onlyGrew = (p, st, c) => c && c.ino === st.ino && c.complete && st.size > c.size && lastBytes(p, c.size) === c.last;
function parseFile(dir, f, { place = true } = {}) {
  const p = path.join(dir, f);
  const st = fs.statSync(p);
  let c = CACHE.get(p);
  if (c && c.ino === st.ino && c.size === st.size && c.mtimeMs === st.mtimeMs) return c;
  if (f.endsWith('.phb')) return parsePhb(p, f, st, c, place);
  const tail = onlyGrew(p, st, c);
  if (!tail) c = { ents: [], corrupt: [], lines: 0, frames: false, blobs: new Map() };
  const from = tail ? c.size : 0;
  const buf = Buffer.alloc(st.size - from);
  const fd = fs.openSync(p, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const parts = buf.toString('utf8').split('\n');
  parts.forEach((line, i) => {
    if (!line.trim()) return;
    const at = c.lines + i + 1;
    let e;
    try { e = JSON.parse(line); } catch (err) { c.corrupt.push({ file: f, line: at, reason: 'unparseable JSON' }); return; }
    const why = invalid(e);
    if (why) { c.corrupt.push({ file: f, line: at, reason: why }); return; }
    if (e.kind === 'frame') c.frames = true;
    c.ents.push(e);
  });
  c.lines += parts.length - 1;
  Object.assign(c, { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, complete: parts[parts.length - 1] === '', last: lastBytes(p, st.size) });
  CACHE.set(p, c);
  return c;
}

const newPhb = (p, f) => ({ ents: [], corrupt: [], lines: 0, frames: false, blobs: new Blobs(f), resume: null, texts: textsOf(p), entAt: [], kinds: [], known: new Map(), placed: 0 });
/** the file as it stood at its kept place: its entries read from where they lie, each id computed again. null: none, or something there is not what the place says */
function fromPlace(p, f, st, rows) {
  const kept = keptPlace(p, st); if (!kept || (rows && !kept.kinds)) return null;
  const c = Object.assign(newPhb(p, f), { blobs: kept.blobs, known: kept.known, entAt: kept.ents, resume: { at: kept.end, chain: kept.chain }, placed: kept.end });
  if (rows) return Object.assign(c, { ents: null, kinds: kept.kinds, frames: kept.kinds.includes('frame') });
  for (let i = 0; i < kept.ents.length;) { // entries lying close together are read together
    const from = kept.ents[i][0]; let j = i, end = from; while (j < kept.ents.length && kept.ents[j][0] - end <= 65536 && kept.ents[j][0] + kept.ents[j][1] - from <= PLACE.window) { end = kept.ents[j][0] + kept.ents[j][1]; j++; }
    if (j === i) end = from + kept.ents[j++][1];
    const b = bytesAt(p, from, end - from);
    for (; i < j; i++) { let e; try { e = entryRecord(b.subarray(kept.ents[i][0] - from, kept.ents[i][0] - from + kept.ents[i][1]), c.texts); } catch (err) { return null; } if (invalid(e)) return null; if (e.kind === 'frame') c.frames = true; c.ents.push(e); c.kinds.push(e.kind); }
  }
  return c;
}
function parsePhb(p, f, st, c, place = true, rows = false) { // rows: what each entry is and where it lies, and no entry held
  if (!onlyGrew(p, st, c)) c = (place && fromPlace(p, f, st, rows)) || Object.assign(newPhb(p, f), rows ? { ents: null } : {});
  const scan = phbScan(p, st.size, c.resume, (r) => {
    if (r.kind === REC.BLOB) { c.blobs.set(r.hash, { file: f, offset: r.at, length: r.length }); return; }
    if (r.kind === REC.TEXT) c.known.set(textHash(r.payload), r.offset);
    if (r.kind !== REC.ENTRY) return;
    let e;
    try { e = decodeEntry(r.payload, c.texts); } catch (err) { c.corrupt.push({ file: f, offset: r.offset, reason: 'undecodable entry' }); return; }
    const why = invalid(e);
    if (why) { c.corrupt.push({ file: f, offset: r.offset, reason: why }); return; }
    if (e.kind === 'frame') c.frames = true;
    c.ents?.push(e); c.entAt.push([r.offset, r.end - r.offset]); c.kinds.push(oneName(e.kind));
  });
  c.corrupt.push(...scan.corrupt);
  Object.assign(c, { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, complete: scan.end === st.size && !scan.corrupt.length, resume: scan.last, last: lastBytes(p, st.size) });
  if (c.complete && !c.corrupt.length && st.size - c.placed >= dueAt(c.placed) && !sealedAt(path.dirname(path.resolve(p)))) { // only a file with nothing wrong in it is given a place
    c.placed = st.size; const kept = savePlace(p, st, { end: st.size, chain: scan.last.chain, last: c.last, ents: c.entAt, kinds: c.kinds, known: c.known, blobs: c.blobs }); if (kept) c.blobs = kept;
  }
  if (rows) ROWS.set(p, c); else { CACHE.set(p, c); ROWS.delete(p); }
  return c;
}
// A name of a kind is held once, not once an entry.
const NAMES = new Map(), oneName = (k) => NAMES.get(k) ?? (NAMES.set(k, k), k);
// WHAT A FILE HOLDS, WITHOUT HOLDING IT (2027-01-01): each helper on a log of 143,000 entries kept all of them, some 190 MB and 500 in use, to answer asks of two kinds. Here a file is its entries' kinds and
// where they lie, and its blobs; an entry is read when it is wanted, and its id computed again. Where the whole is already held, that is used. A file is read on from its place, never from its start again.
const ROWS = new Map(), letGo = (dir, f) => { const p = path.join(dir, f); CACHE.delete(p); ROWS.delete(p); };
function rowsOf(dir, f, { place = true } = {}) {
  const p = path.join(dir, f); if (!f.endsWith('.phb') || CACHE.has(p)) return parseFile(dir, f, { place });
  const st = fs.statSync(p), c = ROWS.get(p); if (c && c.ino === st.ino && c.size === st.size && c.mtimeMs === st.mtimeMs) return c;
  return parsePhb(p, f, st, c, place, true);
}
/** the entries of c from its `from`th on whose kind is wanted, in their order; null: what lies there is not what was written down */
function wantedOf(p, c, want, from = 0) {
  if (c.ents) return c.ents.slice(from).filter((e) => want(e.kind));
  const at = [], out = []; for (let i = from; i < c.kinds.length; i++) if (want(c.kinds[i])) at.push(c.entAt[i]);
  for (let i = 0; i < at.length;) { // those lying close together are read together
    const start = at[i][0]; let j = i + 1, end = start + at[i][1]; while (j < at.length && at[j][0] - end <= 65536 && at[j][0] + at[j][1] - start <= PLACE.window) { end = at[j][0] + at[j][1]; j++; }
    const b = bytesAt(p, start, end - start);
    for (; i < j; i++) { let e; try { e = entryRecord(b.subarray(at[i][0] - start, at[i][0] - start + at[i][1]), c.texts); } catch (err) { return null; } if (invalid(e)) return null; out.push(e); }
  }
  return out;
}
/** → { c, got }: as wantedOf, and where a place misled, the file itself is read */
function wantedIn(dir, f, want, had = null) {
  const p = path.join(dir, f); let c = rowsOf(dir, f), on = had?.c === c, got = wantedOf(p, c, want, on ? had.n : 0);
  if (!got) { letGo(dir, f); c = parseFile(dir, f, { place: false }); on = false; got = wantedOf(p, c, want); }
  return { c, n: (c.ents ?? c.entAt).length, got: on ? (got.length ? had.got.concat(got) : had.got) : got };
}
const kindsIn = (dir, f, want) => wantedIn(dir, f, want).got;

// A HANDLE THAT NEEDS SOME KINDS ONLY: open(name, { only: (kind) => true | false }). entries(h) gives those, and the frame, the declared kinds and every retraction with them, each after what it rests on and
// otherwise by its time; weave(h) ties what it writes to what it names and to the last of its own kind. Nothing else of the log is read or held. A pharos without this gives the whole log: the caller filters as before.
const SOUGHT = new WeakMap(), ALWAYS = new Set(['frame', 'kind', 'retract']);
function sought(h) {
  let T = SOUGHT.get(h); if (!T) SOUGHT.set(h, T = { stamp: new Map(), files: new Map(), list: [] });
  const stamp = logStamp(h.dir); if (sameStamp(T.stamp, stamp)) return T.list;
  const want = (k) => ALWAYS.has(k) || h.only(k), files = new Map(); let same = true;
  for (const f of [...stamp.keys()].sort()) { const had = T.files.get(f); if (had && T.stamp.get(f) === stamp.get(f)) { files.set(f, had); continue; } let x; try { x = wantedIn(h.dir, f, want, had); } catch (err) { stamp.delete(f); same = false; continue; } files.set(f, x); if (x.got !== had?.got) same = false; }
  if (files.size !== T.files.size) same = false;
  if (!same) T.list = eachAfter([...files.values()].flatMap((x) => x.got)); Object.assign(T, { files, stamp }); return T.list;
}
/** once each, by time and then by id, and none before what it rests on or had seen */
function eachAfter(list) {
  const by = new Map(); for (const e of list) if (!by.has(e.id)) by.set(e.id, e);
  const out = [], begun = new Set();
  for (const first of [...by.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))) {
    const st = [[first, false]]; while (st.length) { const [e, ready] = st.pop(); if (ready) { out.push(e); continue; } if (begun.has(e.id)) continue; begun.add(e.id); st.push([e, true]); for (const id of [...e.of, ...e.seen]) if (by.has(id) && !begun.has(id)) st.push([by.get(id), false]); }
  }
  return out;
}
function weaveSought(h, { cell, kind, addr, body, of, basis }) { // under the lock
  const all = sought(h), gone = takenBack(all), live = all.filter((e) => !gone.has(e.id)), decl = live.find((e) => e.kind === 'kind' && e.body?.name === kind)?.body ?? (BOOT[kind] ? { cell: BOOT[kind] } : null);
  if (!all.some((e) => e.kind === 'frame')) throw new PharosError('NO_FRAME', 'the first entry of a pharos is its frame');
  if (!decl) throw new PharosError('UNDECLARED_KIND', `kind ${kind} is not declared in this pharos`);
  if (decl.cell !== cell) throw new PharosError('KIND_CELL_MISMATCH', `kind ${kind} is declared at ${decl.cell}, not ${cell}`);
  const ofSorted = [...new Set(of)].sort(), key = canonical({ cell, kind, addr, body, of: ofSorted, basis, by: h.by }), mine = canonical(body); let last = null;
  for (let i = live.length - 1; i >= 0; i--) { const e = live[i]; if (e.addr !== addr || e.cell !== cell) continue; if (canonical({ cell: e.cell, kind: e.kind, addr: e.addr, body: e.body, of: e.of, basis: e.basis, by: e.by }) === key) return e; if (canonical(e.body) !== mine) break; }
  for (let i = live.length - 1; i >= 0 && !last; i--) if (live[i].kind === kind) last = live[i].id;
  const entry = { v: 1, cell, kind, addr, body, of: ofSorted, basis, seen: last && !ofSorted.includes(last) ? [last] : [], by: h.by, at: new Date().toISOString() }; entry.id = entryId(entry);
  govern(h, [entry]); appendEntries(h, [entry], { chained: false }); return entry;
}

const writerOf = (f, c) => ({ writer: f.replace(/\.(jsonl|phb)$/, ''), file: f, entries: c.ents.length }); // regex-ok: a file name
// Union of every *.jsonl in the directory, deduped by id. Corrupt lines are reported, never fatal.
function load(h, withBlobs = false) { // withBlobs: also where every blob of every file lies, which only a merge asks
  const entries = new Map();
  const corrupt = [];
  const writers = [];
  let frames = false;
  const blobs = new Map(), parsed = new Map();
  const files = fs.existsSync(h.dir) ? fs.readdirSync(h.dir).filter((f) => f.endsWith('.jsonl') || f.endsWith('.phb')).sort() : [];
  for (const f of files) {
    let c;
    try { c = parseFile(h.dir, f); } catch (err) { continue; } // vanished between listing and reading
    for (const e of c.ents) if (!entries.has(e.id)) entries.set(e.id, e);
    corrupt.push(...c.corrupt.map((x) => ({ ...x })));
    if (c.frames) frames = true;
    if (withBlobs) for (const [k, v] of c.blobs ?? []) if (!blobs.has(k)) blobs.set(k, v);
    writers.push(writerOf(f, c));
    parsed.set(f, { c, n: c.ents.length });
  }
  return { entries, corrupt, writers, frames, blobs, parsed };
}

// ---- causal order, retraction, conflicts -----------------------------------

// WHAT WAS FORGOTTEN IN SLEEP (lib/allyo.mjs) is gone from the log, and what it tied together is still tied: for each forgotten entry that a standing one names, the entries it came
// after are kept with it. A path that ran through it runs on. Every walk over causes goes through caused().
export const SLEPT = Object.freeze({ kind: 'pharos.slept', cell: 'NUL·Pattern', writer: 'pharos-sleep' });
const TIES = new WeakMap();
/** tiesOf(dir) → Map(forgotten id → the standing entries it came after), or null for a log that never slept */
export function tiesOf(dir) {
  if (!fs.existsSync(path.join(dir, SLEPT.writer + '.phb'))) return null;
  const c = parseFile(dir, SLEPT.writer + '.phb'), had = TIES.get(c); if (had?.n === c.ents.length) return had.ties;
  const ties = new Map(); for (const e of c.ents) if (e.kind === SLEPT.kind) for (const [id, after] of Object.entries(e.body.ties)) ties.set(id, after);
  TIES.set(c, { n: c.ents.length, ties }); return ties;
}
/** caused(e, has, ties) → the ids of what this entry came directly after, a forgotten one replaced by what it came after itself. One that stands is never replaced */
export function caused(e, has, ties) { const out = new Set(); for (const id of [...e.seen, ...e.of]) { const t = ties && !has(id) ? ties.get(id) : null; if (t) for (const x of t) out.add(x); else out.add(id); } return out; }
const preds = (e, entries, ties) => [...caused(e, (id) => entries.has(id), ties)].filter((id) => entries.has(id));
const cmp = (a, b) => RANK.get(a.cell) - RANK.get(b.cell) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function pushReady(ready, e) { // kept sorted by (cell rank, id)
  let lo = 0, hi = ready.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cmp(ready[m], e) < 0) lo = m + 1; else hi = m; }
  ready.splice(lo, 0, e);
}

function causalOrder(entries, ties = null) {
  const indeg = new Map();
  const succ = new Map();
  for (const e of entries.values()) {
    const ps = preds(e, entries, ties);
    indeg.set(e.id, ps.length);
    for (const p of ps) (succ.get(p) || succ.set(p, []).get(p)).push(e.id);
  }
  // What is ready stands in a heap, the smallest on top: a sorted list moved everything behind it for each entry put in or taken out, and tens of thousands can be ready at once
  // (weaveMany writes entries with no cause). No two entries compare equal, so the order that comes out is the same.
  const ready = [];
  const push = (e) => { let i = ready.length; ready.push(e); while (i) { const up = (i - 1) >> 1; if (cmp(ready[up], e) < 0) break; ready[i] = ready[up]; i = up; } ready[i] = e; };
  const pop = () => {
    const top = ready[0], e = ready.pop(), n = ready.length; if (!n) return top;
    let i = 0; for (let k = 1; k < n; k = 2 * i + 1) { if (k + 1 < n && cmp(ready[k + 1], ready[k]) < 0) k++; if (cmp(e, ready[k]) < 0) break; ready[i] = ready[k]; i = k; }
    ready[i] = e; return top;
  };
  for (const e of entries.values()) if (indeg.get(e.id) === 0) push(e);
  const out = [];
  while (ready.length) {
    const e = pop();
    out.push(e);
    for (const s of succ.get(e.id) || []) {
      indeg.set(s, indeg.get(s) - 1);
      if (indeg.get(s) === 0) push(entries.get(s));
    }
  }
  return out;
}

// THE VIEW IS KEPT, AND FOLLOWED. Building it (every file's entries gathered, put in causal order) grows with the log. It is kept while no log file changes (name, inode, size,
// time); when files grew, whoever wrote, only their new entries are folded into it (follow, below), and the result is what building it from nothing gives. What cannot be followed
// exactly is built from nothing: a file gone, replaced, shortened or damaged, an entry held already that comes again, an entry a held one named before it was there.
// The kept view is never handed out: entries() and the like return copies of its lists.
const KEPT = new Map();
const logStamp = (dir) => { if (!fs.existsSync(dir)) return new Map(); const out = new Map(); for (const f of fs.readdirSync(dir)) { if (!f.endsWith('.jsonl') && !f.endsWith('.phb')) continue; try { const st = fs.statSync(path.join(dir, f)); out.set(f, `${st.ino}:${st.size}:${st.mtimeMs}`); } catch (err) { /* gone between listing and looking */ } } return out; };
const sameStamp = (a, b) => a.size === b.size && [...a].every(([f, s]) => b.get(f) === s);
function view(h) {
  const stamp = logStamp(h.dir), kept = KEPT.get(h.dir);
  if (kept && sameStamp(kept.stamp, stamp)) return kept;
  if (kept && follow(h, kept, stamp)) { VIEWS.followed++; return kept; }
  const built = builtView(h); built.stamp = stamp; built.again = [...(kept?.folds?.keys() ?? kept?.again ?? [])]; KEPT.set(h.dir, built); VIEWS.built++; return built;
}
/** how many views this process built from nothing, and how many times it folded only new entries into the one it held */
export const VIEWS = { built: 0, followed: 0 };
/** follow(h, v, stamp) — fold into the view held what the files gained since; false, with nothing changed, when that cannot be done exactly */
function follow(h, v, stamp) {
  for (const f of v.parsed.keys()) if (!stamp.has(f)) return false; // a file is gone
  if (v.stamp.get(SLEPT.writer + '.phb') !== stamp.get(SLEPT.writer + '.phb')) return false; // something was forgotten: the ties are others
  const grown = [], fresh = new Map();
  for (const f of [...stamp.keys()].sort()) {
    if (v.stamp.get(f) === stamp.get(f)) continue;
    let c; try { c = parseFile(h.dir, f); } catch (err) { return false; }
    const had = v.parsed.get(f);
    if (had && had.c !== c) return false; // read again from its start: replaced, shortened or damaged
    for (let i = had?.n ?? 0; i < c.ents.length; i++) {
      const e = c.ents[i];
      if (v.entries.has(e.id) || v.missing.has(e.id) || v.ties?.has(e.id)) return false; // (a forgotten one that is there again: put together with a log that did not sleep)
      if (!fresh.has(e.id)) fresh.set(e.id, e);
    }
    grown.push([f, c]);
  }
  const first = placeNew(v, fresh);
  for (const [id, e] of fresh) v.entries.set(id, e);
  const frontier = new Set(v.frontier); for (const id of fresh.keys()) frontier.add(id);
  let retracts = false, kinds = false;
  for (const e of fresh.values()) {
    for (const id of caused(e, (x) => v.entries.has(x), v.ties)) if (v.entries.has(id)) frontier.delete(id); else { v.missing.add(id); v.dangling++; }
    if (e.kind === 'retract') retracts = true; else if (e.kind === 'kind') kinds = true; else if (e.kind === 'frame') v.framed = true;
  }
  if (fresh.size) v.frontier = [...frontier].sort(); // a new list: an entry woven earlier holds the old one as its `seen`
  if (retracts) { Object.assign(v, retractionsOf(v.order)); v.folds = null; } // something was taken back: what was made of it is forgotten, and made again when asked for
  else if (v.folds && fresh.size) { const news = [...fresh.values()].sort((a, b) => v.idx.get(a.id) - v.idx.get(b.id)); for (const s of v.folds.values()) for (const e of news) s.take(e); }
  if (v.kinds && (retracts || (kinds && first < v.order.length - fresh.size))) v.kinds = null; // the first declaration of a name counts, in causal order
  else if (v.kinds && kinds) for (let i = first; i < v.order.length; i++) declare(v.kinds, v.order[i]);
  for (const [f, c] of grown) { if (v.byAddr) addrsOf(v, f, c, v.parsed.get(f)?.n ?? 0); v.parsed.set(f, { c, n: c.ents.length }); }
  const files = [...v.parsed].sort(([a], [b]) => (a < b ? -1 : 1));
  v.writers = files.map(([f, { c }]) => writerOf(f, c));
  v.corrupt = files.flatMap(([, { c }]) => c.corrupt.map((x) => ({ ...x })));
  v.stamp = stamp;
  return true;
}
/** placeNew(v, fresh) — the new entries put where causalOrder puts them → the first place that changed. causalOrder takes, over and over, the smallest entry whose causes are out. No held
 *  entry waits for a new one, so what is ready among the held stays as it was and its smallest is the next of the held order: the two are merged. */
function placeNew(v, fresh) {
  const held = v.order, n = held.length; if (!fresh.size) return n;
  const waits = new Map(), opens = new Map(), after = new Map(), at = new Map(), ready = []; // after: the place of its last held cause; at: place → the entries that wait for it alone
  const wait = (e) => (at.get(after.get(e.id)) || at.set(after.get(e.id), []).get(after.get(e.id))).push(e);
  for (const e of fresh.values()) {
    let last = -1, k = 0;
    for (const p of caused(e, (x) => fresh.has(x) || v.idx.has(x), v.ties)) if (fresh.has(p)) { k++; (opens.get(p) || opens.set(p, []).get(p)).push(e); } else if (v.idx.has(p)) last = Math.max(last, v.idx.get(p));
    waits.set(e.id, k); after.set(e.id, last);
  }
  for (const e of fresh.values()) if (!waits.get(e.id)) wait(e);
  const out = []; let first = -1, left = fresh.size, t = n; for (const p of at.keys()) t = Math.min(t, p + 1);
  for (; left; t++) { // held[0 … t-1] are out
    for (const e of at.get(t - 1) || []) pushReady(ready, e);
    while (ready.length && (t === n || cmp(ready[0], held[t]) < 0)) {
      const e = ready.shift(); if (first < 0) first = t; out.push(e); left--;
      for (const s of opens.get(e.id) || []) { waits.set(s.id, waits.get(s.id) - 1); if (!waits.get(s.id)) { if (after.get(s.id) < t) pushReady(ready, s); else wait(s); } }
    }
    if (left && first >= 0) out.push(held[t]);
  }
  t--; // held[t …] follow, as they stood
  const rest = held.slice(t); held.length = first;
  for (const e of out) held.push(e); for (const e of rest) held.push(e);
  for (let i = first; i < held.length; i++) v.idx.set(held[i].id, i);
  return first;
}
const kindsOf = (v) => (v.kinds ||= declaredKinds(v));
const framedOf = (v) => (v.framed ??= v.order.some((e) => e.kind === 'frame'));
// the entries at an address, in the order of the files and of the lines in them, whichever came to this process first
const atAddr = (v, addr) => { if (!v.byAddr) { v.byAddr = new Map(); for (const [f, { c }] of v.parsed) addrsOf(v, f, c, 0); } return [...v.byAddr.keys()].sort().flatMap((f) => v.byAddr.get(f).get(addr) || []); };
function addrsOf(v, f, c, from) {
  const m = v.byAddr.get(f) || v.byAddr.set(f, new Map()).get(f);
  for (let i = from; i < c.ents.length; i++) { const e = c.ents[i]; if (v.entries.get(e.id) === e) (m.get(e.addr) || m.set(e.addr, []).get(e.addr)).push(e); }
}
function builtView(h) {
  const { entries, corrupt, writers, parsed } = load(h);
  const ties = tiesOf(h.dir), order = causalOrder(entries, ties), has = (id) => entries.has(id);
  const referenced = new Set(), missing = new Set();
  let dangling = 0;
  for (const e of entries.values()) for (const id of caused(e, has, ties)) {
    if (entries.has(id)) referenced.add(id); else { missing.add(id); dangling++; }
  }
  const idx = new Map(order.map((e, i) => [e.id, i]));
  const frontier = order.filter((e) => !referenced.has(e.id)).map((e) => e.id).sort();
  return { entries, order, idx, frontier, ...retractionsOf(order), corrupt, writers, dangling, missing, parsed, ties };
}
// A retract is effective unless a later effective retract retracts it; retractors are causally later.
function retractionsOf(order) {
  const retracted = new Set();
  const retractions = [];
  for (let i = order.length - 1; i >= 0; i--) {
    const e = order[i];
    if (e.kind === 'retract' && !retracted.has(e.id)) {
      retractions.push({ id: e.id, of: e.of, by: e.by });
      for (const t of e.of) retracted.add(t);
    }
  }
  retractions.reverse();
  return { retracted, retractions };
}

// Marks every ancestor of `from` (stopping below topological index `lo`) in `seen`. Iterative: chains are long.
function walkBack(v, from, lo, seen) {
  const st = [from];
  while (st.length) for (const p of preds(v.entries.get(st.pop()), v.entries, v.ties)) if (!seen.has(p) && v.idx.get(p) >= lo) { seen.add(p); st.push(p); }
}

// Per addr+cell group, only the causally maximal entries can conflict: older ones were updated, not contradicted.
// Multiple frames are not conflicts (frame() reports them as merged).
function findConflicts(v, live) {
  const groups = new Map();
  for (const e of live) {
    if (e.kind === 'frame') continue;
    const k = e.addr + '\u0000' + e.cell;
    (groups.get(k) || groups.set(k, []).get(k)).push(e);
  }
  const conflicts = [];
  for (const g of groups.values()) {
    const body = new Map(g.map((e) => [e.id, canonical(e.body)]));
    if (g.every((e) => body.get(e.id) === body.get(g[0].id))) continue;
    const lo = v.idx.get(g[0].id); // g is in causal order
    const seen = new Set(), heads = [];
    for (let n = g.length - 1; n >= 0; n--) { // latest first: a head's ancestors are marked, so covered entries are skipped
      if (seen.has(g[n].id)) continue;
      heads.push(g[n]);
      walkBack(v, g[n].id, lo, seen);
    }
    for (let i = 0; i < heads.length; i++) for (let j = i + 1; j < heads.length; j++) {
      const [a, b] = heads[i].id < heads[j].id ? [heads[i], heads[j]] : [heads[j], heads[i]];
      if (body.get(a.id) !== body.get(b.id)) conflicts.push({ addr: a.addr, cell: a.cell, a: a.id, b: b.id, by: [a.by, b.by] });
    }
  }
  return conflicts;
}

function declaredKinds(v) {
  const kinds = new Map();
  for (const e of v.order) if (!v.retracted.has(e.id)) declare(kinds, e);
  return kinds;
}
function declare(kinds, e) {
  if (e.kind !== 'kind' || !isObj(e.body) || typeof e.body.name !== 'string' || kinds.has(e.body.name)) return;
  kinds.set(e.body.name, { name: e.body.name, cell: e.body.cell, schema: e.body.schema, id: e.id });
}

// ---- API --------------------------------------------------------------------

export function weave(h, input) {
  if (!isObj(input)) throw new PharosError('BAD_ENTRY', 'weave needs an object');
  for (const k of Object.keys(input)) {
    if (COMPUTED.has(k)) throw new PharosError('COMPUTED_FIELD', `${k} is computed by weave and cannot be supplied`);
    if (!ALLOWED.has(k)) throw new PharosError('UNKNOWN_FIELD', `unknown field ${k}`);
  }
  const { cell, kind, addr, body } = input;
  if (!RANK.has(cell)) throw new PharosError('UNKNOWN_CELL', `unknown cell ${String(cell)}`);
  if (typeof kind !== 'string' || !kind) throw new PharosError('BAD_ENTRY', 'kind must be a non-empty string');
  if (typeof addr !== 'string' || !addr) throw new PharosError('BAD_ENTRY', 'addr must be a non-empty string');
  if (!('body' in input) || body === undefined) throw new PharosError('BAD_ENTRY', 'body is required (use null for none)');
  const of = input.of === undefined ? [] : input.of;
  const basis = input.basis === undefined ? {} : input.basis;
  if (!isStrArr(of)) throw new PharosError('BAD_ENTRY', 'of must be an array of ids');
  if (!isObj(basis)) throw new PharosError('BAD_ENTRY', 'basis must be an object');
  canonical(body); canonical(basis); // reject non-JSON early

  // the view and the append are one act: `chained` below says the entry descends from every earlier record of its file,
  // which is true only if no other process of this writer appends between the two.
  if (h.only?.(kind) && !BOOT[kind]) return withLock(h.file, () => weaveSought(h, { cell, kind, addr, body, of, basis }));
  return withLock(h.file, () => weaveLocked(h, input, { cell, kind, addr, body, of, basis }));
}
function weaveLocked(h, input, { cell, kind, addr, body, of, basis }) {
  const v = view(h);
  const kinds = kindsOf(v);
  const decl = kinds.get(kind) || (BOOT[kind] ? { name: kind, cell: BOOT[kind] } : null);
  if (!decl) throw new PharosError('UNDECLARED_KIND', `kind ${kind} is not declared in this pharos`);
  if (decl.cell !== cell) throw new PharosError('KIND_CELL_MISMATCH', `kind ${kind} is declared at ${decl.cell}, not ${cell}`);
  const hasFrame = framedOf(v);
  if (kind === 'frame' && hasFrame) throw new PharosError('FRAME_EXISTS', 'this pharos already has a frame');
  if (kind !== 'frame' && !hasFrame) throw new PharosError('NO_FRAME', 'the first entry of a pharos is its frame');
  for (const id of of) if (!v.entries.has(id)) throw new PharosError('UNKNOWN_OF', `of references unknown entry ${id}`);
  if (kind === 'retract' && !of.length) throw new PharosError('BAD_ENTRY', 'retract needs of: the ids it retracts');
  if (kind === 'kind') {
    if (!isObj(body) || typeof body.name !== 'string' || !RANK.has(body.cell)) throw new PharosError('BAD_KIND', 'kind body needs {name, cell} with a known cell');
    const prior = kinds.get(body.name) || (BOOT[body.name] && { cell: BOOT[body.name] });
    if (prior && prior.cell !== body.cell) throw new PharosError('KIND_REDECLARED', `kind ${body.name} is already declared at ${prior.cell}`);
  }
  if (kind === 'holon') {
    if (!isObj(body) || typeof body.name !== 'string') throw new PharosError('BAD_HOLON', 'holon body needs a name');
    for (const k of ['ground', 'figure', 'pattern', 'out']) if (k in body && !isStrArr(body[k])) throw new PharosError('BAD_HOLON', `holon ${k} must be an array of kind names`);
  }

  const ofSorted = [...new Set(of)].sort();
  // Identical content from the same writer is the same weft: re-weaving is a no-op (unless it was retracted).
  const key = canonical({ cell, kind, addr, body, of: ofSorted, basis, by: h.by });
  // Not a no-op once a later live entry at the same addr+cell has changed the value (x=1, x=2, x=1 is a revert).
  const superseded = (e) => {
    const lo = v.idx.get(e.id), mine = canonical(e.body);
    for (let i = lo + 1; i < v.order.length; i++) {
      const c = v.order[i];
      if (c.addr !== e.addr || c.cell !== e.cell || c.kind === 'retract' || v.retracted.has(c.id) || canonical(c.body) === mine) continue;
      const anc = new Set();
      walkBack(v, c.id, lo, anc);
      if (anc.has(e.id)) return true;
    }
    return false;
  };
  for (const e of atAddr(v, addr)) {
    if (e.cell !== cell || e.kind !== kind || e.by !== h.by || v.retracted.has(e.id)) continue;
    if (canonical({ cell: e.cell, kind: e.kind, addr: e.addr, body: e.body, of: e.of, basis: e.basis, by: e.by }) === key && !superseded(e)) return e;
  }
  const entry = { v: 1, cell, kind, addr, body, of: ofSorted, basis, seen: v.frontier, by: h.by, at: new Date().toISOString() };
  entry.id = entryId(entry);
  govern(h, [entry]);
  // S2: a woven entry's `seen` is the frontier of everything this writer could see, its own file included, so it
  // descends from every earlier valid record of that file: the chained bit is true by construction (checked in S2-4).
  appendEntries(h, [entry], { chained: true });
  return entry;
}

// weaveMany(h, inputs) — the BULK path for a giver that writes many unrelated entries at once (a
// dictionary, a lexicon, a corpus). Validates the essentials (cell/kind/addr/body) like weave, but
// skips the causal frontier: a dictionary's definitions are not causally ordered, so `seen` is empty
// and the entries are appended UNCHAINED in one batch (a merge or a conversion writes version 1, and
// a reader never early-stops inside an unchained stretch). One append, not N weaves — weave is O(n^2)
// for a bulk write because it re-reads the log for each frontier.
export function weaveMany(h, inputs) {
  if (!Array.isArray(inputs) || !inputs.length) return 0;
  const ents = bulkEntries(h, inputs);
  govern(h, ents);
  appendEntries(h, ents, { chained: false });
  return ents.length;
}

// weaveUnchained(h, input) — ONE entry by the bulk path: validated like weaveMany, appended unchained, NO view of the log (weave builds the whole view, load + causal order,
// for its frontier on every call: 26 s per write on a log of 214,481 entries), and the entry returned as weave returns it. For acts that are facts of their own (a read
// recorded at the gate), not claims in a causal chain: `seen` is empty and an identical entry written twice is two entries (each read is its own act).
export function weaveUnchained(h, input) {
  const ents = bulkEntries(h, [input]);
  govern(h, ents);
  appendEntries(h, ents, { chained: false });
  return ents[0];
}

// THE COMMONS (lib/commons.mjs): every write path passes here before it appends. A log nobody has proposed a rule in has no marker and pays nothing.
function govern(h, fresh) {
  if (!fs.existsSync(path.join(h.dir, 'commons.on'))) return;
  const v = view(h), found = judge(v.order.filter((e) => !v.retracted.has(e.id)), fresh);
  if (!found.length) return;
  appendEntries(h, bulkEntries(h, found.map((f, i) => ({ cell: COMMONS_KINDS['commons.violation'], kind: 'commons.violation', addr: `violation:${f.rule}:${f.offender}:${Date.now()}:${process.pid}:${i}`, body: f, of: [f.ruleId] }))), { chained: false });
  const stop = found.filter((f) => f.action === 'refuse');
  if (stop.length) throw new PharosError('COMMONS_REFUSED', `refused by the commons: ${stop.map((f) => `${f.why} (rule ${f.rule})`).join('; ')}. Nothing of this write was appended; the violation is in the log and may be contested (commons.contest).`);
}

// propose a rule, or answer one. The first proposal turns the commons on for this log.
export function propose(h, rule) { declareCommons(h); const e = weave(h, { cell: COMMONS_KINDS['commons.rule'], kind: 'commons.rule', addr: `rule:${rule.name}`, body: rule }); fs.writeFileSync(path.join(h.dir, 'commons.on'), 'lib/commons.mjs\n'); return e; }
export function answer(h, kind, id, note = '') { declareCommons(h); return weave(h, { cell: COMMONS_KINDS[`commons.${kind}`], kind: `commons.${kind}`, addr: `${kind}:${id}:${h.by}`, body: { about: id, note }, of: [id] }); }
function declareCommons(h) { const have = new Set(view(h).order.filter((e) => e.kind === 'kind').map((e) => e.body?.name)); for (const [name, cell] of Object.entries(COMMONS_KINDS)) if (!have.has(name)) weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } }); }

function bulkEntries(h, inputs) {
  const ents = [];
  for (const input of inputs) {
    if (!isObj(input)) throw new PharosError('BAD_ENTRY', 'weaveMany needs objects');
    const { cell, kind, addr, body } = input;
    if (!RANK.has(cell)) throw new PharosError('UNKNOWN_CELL', `unknown cell ${String(cell)}`);
    if (typeof kind !== 'string' || !kind) throw new PharosError('BAD_ENTRY', 'kind must be a non-empty string');
    if (typeof addr !== 'string' || !addr) throw new PharosError('BAD_ENTRY', 'addr must be a non-empty string');
    if (!('body' in input) || body === undefined) throw new PharosError('BAD_ENTRY', 'body is required');
    const of = [...new Set(input.of ?? [])].sort();
    const basis = input.basis ?? {};
    canonical(body); canonical(basis);
    const entry = { v: 1, cell, kind, addr, body, of, basis, seen: [], by: h.by, at: new Date().toISOString() };
    entry.id = entryId(entry);
    ents.push(entry);
  }
  return ents;
}

export function entries(h) { return (h.only ? sought(h) : view(h).order).slice(); }

/** followed(h, make) -> what `make` has made of the log so far. `make()` gives an object with `take(entry)`; it is handed every entry that stands once, the held ones first and from then on ONLY THE NEW ONES,
 *  each after its causes. So whoever asks again reads what came since, not the log (the owner, 2026-12-29: "she only needs to read the latest thing on the log").
 *  IT IS MADE, SO IT MAY BE FORGOTTEN (same day: "anything that can be reproduced mechanically between frames can be forgotten"). It is in no file and no entry. It is let go when an entry is taken back or the
 *  log cannot be followed, and made again from the log. THE LAW: letting it go at any moment changes no answer. For that `take` must not lean on the order in which entries without a tie between them come:
 *  of two at one address the newer is told by `at`. One is kept for each `make` (the function itself is its name: hand over the same one each time). */
export function followed(h, make) {
  const v = view(h); v.folds ||= new Map(); let s = v.folds.get(make);
  if (!s) { s = make(); for (const e of v.order) if (!v.retracted.has(e.id)) s.take(e); v.folds.set(make, s); }
  return s;
}

/** warm(h) -> the log is looked at afresh and what was made of it before is made again now, so the next to ask does not wait for it. For a moment when nobody asks */
export function warm(h) { const v = view(h); for (const make of v.again ?? []) followed(h, make); }

/** forget(h) -> lets go of all that was made of this log (followed, above). Nothing is lost by it: whoever asks makes it again */
export function forget(h) { const v = KEPT.get(h.dir); if (v) v.folds = null; }

export function fold(h, filter = {}) {
  const v = view(h);
  const ok = (x) => (!filter.cell || x.cell === filter.cell) && (!filter.kind || x.kind === filter.kind) && (!filter.addr || x.addr === filter.addr);
  const live = v.order.filter((e) => e.kind !== 'retract' && !v.retracted.has(e.id));
  return {
    entries: live.filter(ok),
    retractions: v.retractions.slice(),
    conflicts: findConflicts(v, live).filter((c) => (!filter.cell || c.cell === filter.cell) && (!filter.addr || c.addr === filter.addr)),
    corrupt: v.corrupt.slice(),
    frontier: v.frontier.slice(),
  };
}

export function frame(h) { return frameIn(view(h)); }
function frameIn(v) {
  const fs_ = v.order.filter((e) => e.kind === 'frame' && !v.retracted.has(e.id));
  if (!fs_.length) return null;
  const [f, ...rest] = fs_;
  const one = (e) => { const b = isObj(e.body) ? e.body : {}; return { id: e.id, name: b.name, writer: e.by, epoch: b.epoch, assumed: b.assumed || [] }; };
  return { ...one(f), merged: rest.map(one) };
}

export function ground(h) {
  const v = view(h);
  const live = v.order.filter((e) => !v.retracted.has(e.id));
  return {
    frame: frameIn(v),
    kinds: [...declaredKinds(v).values()],
    holons: live.filter((e) => e.kind === 'holon').map((e) => ({ id: e.id, ...e.body })),
    frontier: v.frontier.slice(),
  };
}

/** takenBack(entries) -> the ids retracted among these entries (given in an order where a retraction follows what it retracts, as every read here gives them).
 *  A retraction can be taken back too. The one definition for whoever reads entries() rather than fold(). */
export function takenBack(list) {
  const gone = new Set();
  for (let i = list.length - 1; i >= 0; i--) if (list[i].kind === 'retract' && !gone.has(list[i].id)) for (const t of list[i].of ?? []) gone.add(t);
  return gone;
}

/** unsupported(h) -> [{ entry, lost: [ids] }]: entries that still stand though something they cite (`of`), directly or through other entries, was taken back. Nothing is removed:
 *  `of` also means "about", so whether an entry falls with what it cites is its holder's to say. This is the log telling the holder to look. */
export function unsupported(h) {
  const v = view(h), lost = new Map(), out = [];
  for (const e of v.order) { // causal order: what is cited comes first
    if (e.kind === 'retract') continue;
    const l = new Set(); for (const t of e.of) { if (v.retracted.has(t)) l.add(t); for (const x of lost.get(t) ?? []) l.add(x); }
    if (l.size) { lost.set(e.id, l); if (!v.retracted.has(e.id)) out.push({ entry: e, lost: [...l] }); }
  }
  return out;
}

export function status(h) {
  const v = view(h);
  const live = v.order.filter((e) => e.kind !== 'retract' && !v.retracted.has(e.id));
  return {
    name: h.name, dir: h.dir, entries: v.entries.size, live: live.length, retracted: v.retracted.size,
    writers: v.writers.map((w) => ({ ...w })), frontier: v.frontier.slice(), conflicts: findConflicts(v, live).length,
    corrupt: v.corrupt.length, dangling: v.dangling,
    frames: v.order.filter((e) => e.kind === 'frame').length,
  };
}

// Calls fn(entry) for entries this watcher has not yet seen. Starts from now unless since is
// 'beginning' (replay all) or an array of ids to treat as already seen. No daemon: fs.watch + poll().
export function watch(h, opts, fn) {
  const { cell, kind, since } = opts || {};
  const seen = new Set(Array.isArray(since) ? since : since === 'beginning' ? [] : load(h).entries.keys());
  const poll = () => {
    let n = 0;
    for (const e of view(h).order.slice()) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      if ((cell && e.cell !== cell) || (kind && e.kind !== kind)) continue;
      fn(e); n++;
    }
    return n;
  };
  let timer = null, w = null;
  try { w = fs.watch(h.dir, { persistent: false }, () => { clearTimeout(timer); timer = setTimeout(poll, 25); }); } catch (err) { /* poll() still works */ }
  return { poll, stop() { clearTimeout(timer); if (w) w.close(); } };
}

// Union of B into A, appended verbatim to A's own writer file. Grow-only, so idempotent,
// commutative and associative on the set of entries.
export function merge(hA, hB) {
  const A = load(hA, true), B = load(hB, true);
  const add = [];
  for (const [id, e] of B.entries) if (!A.entries.has(id)) add.push(e);
  appendEntries(hA, add.filter((e) => e.kind !== SLEPT.kind)); const slept = add.filter((e) => e.kind === SLEPT.kind); // what B forgot stays tied: its ties go where they are looked for
  if (slept.length) { appendRecords(path.join(hA.dir, SLEPT.writer + '.phb'), SLEPT.writer, slept.map((e) => [REC.ENTRY, e])); appended(hA); }
  let blobs = 0;
  for (const [hash] of B.blobs) if (!A.blobs.has(hash)) { const b = getBlob(hB, hash); if (b) { putBlob(hA, b); blobs += 1; } }
  return { added: add.length, ...(blobs ? { blobs } : {}) };
}

/** convertFile(src, dst): one writer file to the other format, entries in their file order; corrupt input is reported,
 *  never carried. JSONL -> PHB -> JSONL reproduces every valid line byte for byte (PREREG-S1 B1). */
export function convertFile(src, dst) {
  const dir = path.dirname(path.resolve(src)), f = path.basename(src);
  CACHE.delete(path.join(dir, f));
  const c = parseFile(dir, f);
  if (!dst.endsWith('.phb') && !dst.endsWith('.jsonl')) throw new PharosError('BAD_FORMAT', 'destination must end .jsonl or .phb');
  return withLock(dst, () => writeConverted(dir, c, dst));
}
function writeConverted(dir, c, dst) {
  if (fs.existsSync(dst)) throw new PharosError('EXISTS', `${dst} exists; convert never overwrites`);
  if (dst.endsWith('.phb')) appendRecords(dst, path.basename(dst, '.phb'), [...c.ents.map((e) => [REC.ENTRY, e]), ...[...c.blobs.keys()].map((k) => [REC.BLOB, getBlobFrom(dir, c.blobs.get(k))])]);
  else fs.writeFileSync(dst, c.ents.length ? c.ents.map((e) => canonical(e)).join('\n') + '\n' : '', { flag: 'wx' });
  return { entries: c.ents.length, blobs: c.blobs.size, corrupt: c.corrupt.length };
}
const getBlobFrom = (dir, at) => bytesAt(path.join(dir, at.file), at.offset, at.length);

/** without(src, dst, gone, more) — for sleep (lib/allyo.mjs): the log files of folder `src` written into the new folder `dst` as they are, entry for entry and blob for blob, but for
 *  the entries whose id is in `gone`, and the blobs that stand in the folder `place` (pieces.mjs). `src` is only read. → how many blobs were left out */
export function without(src, dst, gone, place = null) {
  let shed = 0;
  for (const f of logFiles(src)) {
    const p = path.join(src, f), to = path.join(dst, f), had = parseFile(src, f); if (had.corrupt.length) throw new PharosError('DAMAGED', `${f} is damaged: nothing is forgotten in a log that cannot be read whole`);
    if (f.endsWith('.jsonl')) { fs.writeFileSync(to, had.ents.filter((e) => !gone.has(e.id)).map((e) => canonical(e) + '\n').join(''), { flag: 'wx' }); continue; }
    const texts = textsOf(p); let recs = [], heavy = 0; const lay = () => { if (recs.length) appendRecords(to, f.replace(/\.phb$/, ''), recs); recs = []; heavy = 0; }; // regex-ok: a file name
    phbScan(p, had.size, null, (r) => { if (r.kind === REC.BLOB) { if (place && pieceAt(place, r.hash)) shed++; else { recs.push([REC.BLOB, r.payload]); if ((heavy += r.length) >= PLACE.most) lay(); } } else if (r.kind === REC.ENTRY) { const e = decodeEntry(r.payload, texts); if (!gone.has(e.id)) recs.push([REC.ENTRY, e, chainedCoding(r.payload)]); } });
    lay(); // a stretch at a time, so a large log is never held whole
  }
  return shed;
}
/** laid(dir, entries) — finished entries, each in the file of whoever it is by */
export function laid(dir, list) { for (const e of list) appendRecords(path.join(dir, `${e.by}.phb`), e.by, [[REC.ENTRY, e, false]]); }

// ---- S2: heads at one address, the full way and the backward way --------------------------------------------------
// PREREG-S2 (ledgers/pharos-binary). heads(addr, cell) = the live entries at (addr, cell) that no other live entry at the
// same (addr, cell) descends from, retractions applied as fold applies them.
function headsIn(entries, order, addr, cell, ties = null) {
  const retracted = new Set();
  for (let i = order.length - 1; i >= 0; i--) { const e = order[i]; if (e.kind === 'retract' && !retracted.has(e.id)) for (const t of e.of) retracted.add(t); }
  const group = order.filter((e) => e.addr === addr && e.cell === cell && e.kind !== 'retract' && !retracted.has(e.id));
  const ancOf = (id) => { const seen = new Set(), st = [id]; while (st.length) for (const q of preds(entries.get(st.pop()), entries, ties)) if (!seen.has(q)) { seen.add(q); st.push(q); } return seen; };
  const below = new Set(); for (const g of group) for (const a of ancOf(g.id)) below.add(a);
  return group.filter((g) => !below.has(g.id));
}
/** The reference: heads from the full view. */
export function heads(h, addr, cell) { const v = view(h); return headsIn(v.entries, v.order, addr, cell, v.ties).map((e) => e.id).sort(); }

/** askHeads: read every writer file BACKWARD, a record at a time, and stop only on proof (PREREG-S2):
 *  exactly one live head candidate at (addr, cell) among what was read, and in EVERY file not yet read to its start,
 *  the oldest record read is CHAINED (it attests that it descends from every earlier entry record of its file: weave
 *  writes it true by construction; this reader trusts the attestation, it does not re-derive it) and is a provable
 *  ancestor of that head. Then every unread entry is an ancestor of the head: superseded, unable to retract it, and
 *  not a rival head. JSONL files are read whole. Any damage met on the way: the answer falls back to the full view.
 *  Cost: ancestry of the head is kept incrementally; the heads are recomputed when a record at (addr, cell) or a
 *  retraction aimed at one is read, and once per round while more than one candidate stands (a record elsewhere can
 *  complete the path between two of them). */
export function askHeads(h, addr, cell) {
  const files = fs.existsSync(h.dir) ? fs.readdirSync(h.dir).filter((f) => f.endsWith('.jsonl') || f.endsWith('.phb')).sort() : [];
  const ties = tiesOf(h.dir), next = (e) => caused(e, () => false, ties); // what is forgotten is in `ties`, what is not has none there
  const read = new Map(), group = [], groupIds = new Set(), retracts = [], st = [];
  let touched = 0, total = 0, dirty = false, hcId = null, anc = new Set(), cands = [];
  const closeAll = () => { for (const s0 of st) if (s0.fd != null) { try { fs.closeSync(s0.fd); } catch (err) { /* already closed */ } s0.fd = null; } };
  const fallback = (why) => { closeAll(); const ids = heads(h, addr, cell), v = view(h); return { heads: ids, entries: ids.map((id) => v.entries.get(id)), touched: total, total, early: false, fallback: why }; };
  const expand = (id0) => { const stk = [id0]; while (stk.length) { const e = read.get(stk.pop()); if (!e) continue; for (const q of next(e)) if (!anc.has(q)) { anc.add(q); stk.push(q); } } };
  const admit = (e) => {
    if (read.has(e.id)) return;
    read.set(e.id, e);
    if (anc.size && anc.has(e.id)) expand(e.id);
    if (e.kind === 'retract') { retracts.push(e); if (e.of.some((t) => groupIds.has(t) || retracts.some((r) => r.id === t))) dirty = true; }
    else if (e.addr === addr && e.cell === cell) { group.push(e); groupIds.add(e.id); dirty = true; }
  };
  // a retraction is effective unless an effective retraction retracts it (retractors are causally later)
  const gone = () => {
    const memo = new Map(), eff = (r) => { if (memo.has(r.id)) return memo.get(r.id); memo.set(r.id, false); const v = !retracts.some((r2) => r2 !== r && r2.of.includes(r.id) && eff(r2)); memo.set(r.id, v); return v; };
    const out = new Set(); for (const r of retracts) if (eff(r)) for (const t of r.of) out.add(t); return out;
  };
  const recompute = () => {
    dirty = false;
    const dead = gone(), live = group.filter((g) => !dead.has(g.id));
    if (live.length <= 1) return live;
    const ancOf = new Map();
    for (const o of live) { const a = new Set(), stk = [o.id]; while (stk.length) { const e = read.get(stk.pop()); if (!e) continue; for (const q of next(e)) if (!a.has(q)) { a.add(q); stk.push(q); } } ancOf.set(o.id, a); }
    return live.filter((g) => !live.some((o) => o !== g && ancOf.get(o.id).has(g.id)));
  };
  const proven = (force = false) => {
    // while several candidates stand, reading ANY record can complete the path between two of them (re-checked on a schedule)
    if (dirty || force) { cands = recompute(); if (cands.length === 1) { if (cands[0].id !== hcId) { hcId = cands[0].id; anc = new Set([hcId]); expand(hcId); } } else { hcId = null; anc = new Set(); } }
    return cands.length === 1 && st.every((s0) => s0.done || (s0.oldest && s0.oldestChained && anc.has(s0.oldest.id)));
  };
  for (const f of files) {
    const p = path.join(h.dir, f), size = fs.statSync(p).size; total += size;
    if (f.endsWith('.jsonl')) { const c = parseFile(h.dir, f); touched += size; for (const e of c.ents) admit(e); continue; }
    const fd = fs.openSync(p, 'r'), head = Buffer.alloc(Math.min(size, 4 + 9 + 64)); fs.readSync(fd, head, 0, head.length, 0);
    const hdr = headerLen(head, null); if (!hdr) { fs.closeSync(fd); return fallback(`${f}: not PHB1`); }
    touched += hdr.end;
    st.push({ f, fd, size, end: size, hdrEnd: hdr.end, writer: hdr.writer, done: size <= hdr.end, oldest: null, oldestChained: false });
  }
  // touched = DISTINCT bytes: per PHB file the header plus the suffix read so far (reads overlap by a few bytes)
  const readAt = (s0, from, len) => { const b = Buffer.alloc(len); fs.readSync(s0.fd, b, 0, len, from); s0.low = Math.min(s0.low ?? s0.size, from); return b; };
  const distinct = () => touched + st.reduce((n, s0) => n + (s0.size - Math.max(s0.hdrEnd, s0.low ?? s0.size)), 0);
  const result = (heads, early) => { closeAll(); return { heads, entries: heads.map((id) => read.get(id)), touched: distinct(), total, early }; };
  // peek: decode the next ENTRY record of a file, backward, without admitting it (blobs and resyncs are skipped). Returns a reason on damage.
  const peek = (s0) => {
    s0.peeked = null;
    while (!s0.done) {
      const size = readAt(s0, s0.end - 4, 4).readUInt32BE(0), at = s0.end - size;
      if (size < 13 || at < s0.hdrEnd) return `${s0.f}: bad record size at ${s0.end}`;
      const lead = Math.min(at - s0.hdrEnd, MARKER.length + 12), buf = readAt(s0, at - lead, lead + size);
      const rec = recordAt(buf, lead); if (!rec || rec.end !== buf.length) return `${s0.f}: malformed record at ${at}`;
      const marker = lead >= MARKER.length && buf.subarray(lead - MARKER.length, lead).equals(MARKER);
      const prev = at === s0.hdrEnd ? genesisOf(s0.writer) : marker ? resyncGenesis(s0.writer, at - MARKER.length) : buf.subarray(lead - 12, lead - 4);
      if (!chainOf(prev, rec.kind, rec.payload).equals(rec.chain)) return `${s0.f}: chain broken at ${at}`;
      const newEnd = marker ? at - MARKER.length : at;
      if (rec.kind === REC.ENTRY) {
        let e; try { e = decodeEntry(rec.payload, s0.texts ??= textsOf(path.join(h.dir, s0.f))); } catch (err) { return `${s0.f}: undecodable at ${at}`; }
        if (invalid(e)) return `${s0.f}: invalid entry at ${at}`;
        s0.peeked = { e, chained: chainedCoding(rec.payload), newEnd }; return null;
      }
      s0.end = newEnd; if (s0.end <= s0.hdrEnd) s0.done = true;
    }
    return null;
  };
  if (proven()) return result([hcId], st.some((s0) => !s0.done));
  for (const s0 of st) { const why = peek(s0); if (why) return fallback(why); }
  let since = 0;
  for (;;) {
    // newest first across files: advance the file whose next record has the latest `at` (an ordering hint only; the stop proof is structural)
    let pick = null;
    for (const s0 of st) if (s0.peeked && (!pick || s0.peeked.e.at > pick.peeked.e.at)) pick = s0;
    if (!pick) { cands = recompute(); return result(cands.map((e) => e.id).sort(), false); }
    const { e, chained, newEnd } = pick.peeked;
    admit(e); pick.oldest = e; pick.oldestChained = chained; pick.end = newEnd; if (pick.end <= pick.hdrEnd) pick.done = true;
    const why = peek(pick); if (why) return fallback(why);
    since++;
    const force = cands.length > 1 && since >= Math.max(st.length, Math.ceil(read.size * 0.05));
    if (force) since = 0;
    if (proven(force)) return result([hcId], st.some((s0) => !s0.done));
  }
}

// ---- written voids (ledgers/written-voids, PREREG V1) -----------------------
// Absence cannot be proved without reading everything (S2-3), so the reader that has proved it writes it down: an `absence` entry at NUL·Ground, at the asked
// address, naming the asked cell and, for every log file, how far had been searched: the end of the last complete record, and a hash of the bytes just before
// it. A later ask reads only what lies above those offsets. It works in both formats and whether or not the newer entries are chained, because it rests on the
// log being append-only: nothing below an offset can have changed unless the check bytes say so, and then the whole log is read.

export const ABSENCE = Object.freeze({ kind: 'absence', cell: 'NUL·Ground' });
const CHECK_BYTES = 64;
const LINE_CHUNK = 4096;

const readSlice = (p, from, len) => { const b = Buffer.alloc(len); const fd = fs.openSync(p, 'r'); try { fs.readSync(fd, b, 0, len, from); } finally { fs.closeSync(fd); } return b; };
const checkAt = (p, off) => { const n = Math.min(CHECK_BYTES, off); return n ? sha256b(readSlice(p, off - n, n)).toString('hex').slice(0, 16) : ''; };
const phbHeader = (p, size) => headerLen(readSlice(p, 0, Math.min(size, 4 + 9 + 64)), null);

/** The end of the last complete record of a file at or below `size`: after the last newline (JSONL), or after the last whole record (PHB). */
function endOfRecords(p, size) {
  if (p.endsWith('.phb')) {
    const hdr = phbHeader(p, size); if (!hdr) return 0;
    if (size <= hdr.end) return hdr.end;
    if (size - hdr.end >= 13) {
      const n = readSlice(p, size - 4, 4).readUInt32BE(0);
      if (n >= 13 && size - n >= hdr.end) { const r = recordAt(readSlice(p, size - n, n), 0); if (r && r.end === n) return size; }
    }
    return phbRecords(readSlice(p, 0, size)).end; // a torn tail: find the last whole record the slow way
  }
  for (let end = size; end > 0;) {
    const from = Math.max(0, end - LINE_CHUNK), b = readSlice(p, from, end - from), nl = b.lastIndexOf(10);
    if (nl >= 0) return from + nl + 1;
    end = from;
  }
  return 0;
}

/** One file's entries from its end backward: next() -> { e, start } | { damage } | null. `low` is the lowest byte read. Lines and records that are not valid entries are skipped, as load() skips them. */
function backwardEntries(p, size) {
  const end = endOfRecords(p, size);
  const st = { low: end < size ? end : size, next: null };
  if (p.endsWith('.phb')) {
    const hdr = phbHeader(p, size), texts = textsOf(p); let cursor = end;
    st.next = () => {
      while (hdr && cursor > hdr.end) {
        const n = readSlice(p, cursor - 4, 4).readUInt32BE(0), at = cursor - n;
        if (n < 13 || at < hdr.end) return { damage: `${path.basename(p)}: bad record size at ${cursor}` };
        const lead = Math.min(at - hdr.end, MARKER.length + 12), buf = readSlice(p, at - lead, lead + n), rec = recordAt(buf, lead);
        st.low = Math.min(st.low, at - lead);
        if (!rec || rec.end !== buf.length) return { damage: `${path.basename(p)}: malformed record at ${at}` };
        const marker = lead >= MARKER.length && buf.subarray(lead - MARKER.length, lead).equals(MARKER);
        const prev = at === hdr.end ? genesisOf(hdr.writer) : marker ? resyncGenesis(hdr.writer, at - MARKER.length) : buf.subarray(lead - 12, lead - 4);
        if (!chainOf(prev, rec.kind, rec.payload).equals(rec.chain)) return { damage: `${path.basename(p)}: chain broken at ${at}` };
        cursor = marker ? at - MARKER.length : at;
        if (rec.kind !== REC.ENTRY) continue;
        let e; try { e = decodeEntry(rec.payload, texts); } catch (err) { continue; }
        if (!invalid(e)) return { e, start: at };
      }
      return null;
    };
    return st;
  }
  let from = end, held = Buffer.alloc(0), cursor = end; // held = the file's bytes [from, cursor)
  st.next = () => {
    while (cursor > 0) {
      // the line ending at `cursor` starts after the newest newline before its own closing one
      let nl = held.length >= 2 ? held.lastIndexOf(10, held.length - 2) : -1;
      for (let step = LINE_CHUNK; nl < 0 && from > 0; step *= 2) {
        const lo = Math.max(0, from - step); held = Buffer.concat([readSlice(p, lo, from - lo), held]); from = lo; st.low = Math.min(st.low, lo);
        nl = held.length >= 2 ? held.lastIndexOf(10, held.length - 2) : -1;
      }
      const start = nl < 0 ? from : from + nl + 1, text = held.subarray(start - from).toString('utf8').trim();
      held = held.subarray(0, start - from); cursor = start;
      if (!text) continue;
      let e; try { e = JSON.parse(text); } catch (err) { continue; }
      if (!invalid(e)) return { e, start };
    }
    return null;
  };
  return st;
}

/** weaveVoid: write "nothing is at (addr, cell)", only if that is true of the log as read now. Returns { written, heads }: nothing is written when something is there. */
export function weaveVoid(h, { addr, cell, basis = {} } = {}) {
  if (typeof addr !== 'string' || !addr) throw new PharosError('BAD_ENTRY', 'addr must be a non-empty string');
  if (!RANK.has(cell)) throw new PharosError('UNKNOWN_CELL', `unknown cell ${String(cell)}`);
  if (cell === ABSENCE.cell) throw new PharosError('BAD_ENTRY', `${ABSENCE.cell} is the cell voids are written in; its absence is not asked this way`);
  return withLock(h.file, () => weaveVoidLocked(h, { addr, cell, basis })); // chained, as in weave
}
function weaveVoidLocked(h, { addr, cell, basis }) {
  if (!hasKind(h, ABSENCE.kind)) weave(h, { cell: BOOT.kind, kind: 'kind', addr: `kind:${ABSENCE.kind}`, body: { name: ABSENCE.kind, cell: ABSENCE.cell, why: 'an address that was searched and held nothing, with how far the search went' } });
  // the offsets are taken BEFORE the view is loaded, so whatever is appended meanwhile lies above them and is read again later
  const upTo = {};
  for (const f of logFiles(h.dir)) { const p = path.join(h.dir, f), off = endOfRecords(p, fs.statSync(p).size); upTo[f] = [off, checkAt(p, off)]; }
  const v = view(h), decl = declaredKinds(v).get(ABSENCE.kind);
  if (!decl || decl.cell !== ABSENCE.cell) throw new PharosError('KIND_CELL_MISMATCH', `kind ${ABSENCE.kind} is declared at ${decl?.cell}, not ${ABSENCE.cell}`);
  const there = headsIn(v.entries, v.order, addr, cell, v.ties).map((e) => e.id).sort();
  if (there.length) return { written: null, heads: there };
  // An address can hold only retracted entries. Whether one of them returns depends on its chain of retractions alone (those that retract it, those that retract
  // those, and so on), so the void records that chain: only retracting a link of it, or the void, can make the address present again below the offsets.
  const chain = new Set(v.order.filter((e) => e.addr === addr && e.cell === cell && e.kind !== 'retract').map((e) => e.id)), retracts = [];
  for (const e of v.order) if (e.kind === 'retract' && e.of.some((t) => chain.has(t))) { chain.add(e.id); retracts.push(e.id.slice(0, 16)); } // causal order: a retractor follows what it retracts
  const entry = { v: 1, cell: ABSENCE.cell, kind: ABSENCE.kind, addr, body: { cell, upTo, retracts }, of: [], basis, seen: v.frontier, by: h.by, at: new Date().toISOString() };
  entry.id = entryId(entry);
  appendEntries(h, [entry], { chained: true });
  return { written: entry, heads: [] };
}

/** askAbsent: is nothing at (addr, cell)? Reads backward until it meets a void for the address, then only what lies above that void's offsets. `proof` is 'void' when the void settled it, else 'full' (the whole log was read; the answer is heads()). */
export function askAbsent(h, { addr, cell } = {}) {
  if (cell === ABSENCE.cell) throw new PharosError('BAD_ENTRY', `${ABSENCE.cell} is the cell voids are written in; its absence is not asked this way`);
  const files = logFiles(h.dir).map((f) => { const p = path.join(h.dir, f), size = fs.statSync(p).size, r = backwardEntries(p, size); return { f, p, size, r, head: null, above: [] }; });
  const total = files.reduce((n, s) => n + s.size, 0);
  let checked = 0;
  const full = (reason) => { const found = heads(h, addr, cell); return { absent: !found.length, proof: 'full', reason, heads: found, touched: total, total }; };
  const isHit = (e) => e.addr === addr && e.cell === cell && e.kind !== 'retract';
  // parseFile keeps what it read and, when a file grew, reads only the tail. A file rewritten in place (same inode, longer) would be answered from the old
  // copy, so whenever this reader has itself seen that a file holds the address, or changed below an offset, the full read starts that file afresh.
  const afresh = (s, reason) => { CACHE.delete(s.p); return full(reason); };
  const isVoid = (e) => e.kind === ABSENCE.kind && e.cell === ABSENCE.cell && e.addr === addr && e.body && e.body.cell === cell && e.body.upTo && Array.isArray(e.body.retracts);
  const advance = (s) => { const x = s.r.next(); if (x && x.damage) return x.damage; s.head = x; return null; };
  for (const s of files) { const why = advance(s); if (why) return full(why); }
  let found = null;
  while (!found) { // newest first across files, until a void for this address is met
    let pick = null; for (const s of files) if (s.head && (!pick || s.head.e.at > pick.head.e.at)) pick = s;
    if (!pick) return full('no void for this address');
    const { e } = pick.head;
    if (isHit(e)) return afresh(pick, 'an entry at the address was read before any void');
    pick.above.push(pick.head);
    if (isVoid(e)) found = e;
    const why = advance(pick); if (why) return full(why);
  }
  const upTo = found.body.upTo, have = new Set(files.map((s) => s.f));
  for (const f of Object.keys(upTo)) if (!have.has(f)) return full(`${f}: listed by the void and gone`);
  const retracts = [];
  for (const s of files) {
    const mark = upTo[s.f], off = mark ? mark[0] : 0; // a file the void does not list is read whole
    if (mark) { if (s.size < off || checkAt(s.p, off) !== mark[1]) return afresh(s, `${s.f}: the bytes below the void's offset changed`); checked += Math.min(CHECK_BYTES, off); }
    while (s.head && s.head.start >= off) { s.above.push(s.head); const why = advance(s); if (why) return full(why); }
    for (const { e, start } of s.above) {
      if (start < off) continue;
      if (isHit(e)) return afresh(s, 'an entry at the address lies above the offsets of the void');
      if (e.kind === 'retract') retracts.push(e);
    }
  }
  // a retraction written since can bring an entry back only by retracting a link of the chain the void recorded; it can also retract the void. Both need the whole log.
  const seenThen = new Set(found.body.retracts);
  for (const r of retracts) for (const t of r.of) if (t === found.id || seenThen.has(t.slice(0, 16))) return full('a retraction since the void retracts it, or a link of its chain');
  const touched = checked + files.reduce((n, s) => n + (s.size - Math.min(s.r.low, s.size)), 0);
  return { absent: true, proof: 'void', void: found.id, heads: [], touched: Math.min(touched, total), total };
}

// ---- WHAT COUNTS AS LATEST IS DECLARED BY THE KIND (2026-11-28) -----------------------------------------------------
// "We only need the latest definition of a node, but we do need the schema that defines what counts as latest." Before this, three
// readers meant three different things by latest: heads() the causal one (no live entry at the address descends from it), current()
// the newest by the entry's own `at`, and the callers that fold forward and let the last line win. A kind now SAYS which it is, in
// its own declaration (the schema is entries, read first):   { name, cell, schema: { latest: "descent" | "at" | "all" } }
//   descent  the head or heads by causal descent, read BACKWARD with askHeads: it stops only on proof, so the one risk is reading
//            more than was needed, never a wrong or a missing head. Two heads are a contested node and both are returned.
//   at       the newest by the entry's own `at` (then id), for entries written with no causal frontier (weaveMany, weaveUnchained).
//            A wall clock carries no proof that nothing newer lies further back, so EVERY file is searched for the address: sound,
//            and never early. (recent() with a limit stops on a file's mtime, which is a clock too; current() reads every file.)
//   all      there is no latest: every live entry at the address stands (an act: each read is its own).
// latestOf(h, { kind, addr }) -> { rule, entries, contested, early, touched, total } or a typed gap
//   { gap: "kind_undeclared" | "no_latest_rule" | "unknown_latest_rule" }: a kind that has not said what latest means is not guessed for.
export const LATEST_RULES = Object.freeze(['descent', 'at', 'all']);
export function latestRuleOf(h, kind) {
  const k = schema(h).kinds.get(kind) ?? (BOOT[kind] ? { name: kind, cell: BOOT[kind], schema: undefined, id: null } : null);
  if (!k) return { gap: 'kind_undeclared', kind };
  const rule = isObj(k.schema) ? k.schema.latest : undefined;
  if (rule === undefined) return { gap: 'no_latest_rule', kind, cell: k.cell, declaration: k.id };
  if (!LATEST_RULES.includes(rule)) return { gap: 'unknown_latest_rule', kind, rule, declaration: k.id };
  return { rule, kind, cell: k.cell, declaration: k.id };
}
export function latestOf(h, { kind, addr } = {}) {
  if (typeof kind !== 'string' || typeof addr !== 'string') throw new PharosError('BAD_ENTRY', 'latestOf needs { kind, addr }');
  const r = latestRuleOf(h, kind); if (r.gap) return r;
  if (r.rule === 'descent') {
    const g = askHeads(h, addr, r.cell), es = g.entries.filter((e) => e && e.kind === kind);
    return { rule: r.rule, entries: es, contested: es.length > 1, early: g.early, touched: g.touched, total: g.total, ...(g.fallback ? { fallback: g.fallback } : {}) };
  }
  const retracted = retractedIds(h), got = []; let total = 0; for (const f of logFiles(h.dir)) { try { total += fs.statSync(path.join(h.dir, f)).size; } catch (err) { /* vanished */ } }
  scanLines(h, [`"addr":${JSON.stringify(addr)}`], new Set([kind]), (es) => { for (const e of es) if (e.kind === kind && e.addr === addr && !retracted.has(e.id) && !got.some((x) => x.id === e.id)) got.push(e); return true; });
  got.sort(newer);
  const es = r.rule === 'all' ? got : got.slice(0, 1);
  return { rule: r.rule, entries: es, contested: false, early: false, touched: total, total };
}

/** The JSONL fold of a pharos: every live entry in causal order, one canonical line each. A projection, never the source. */
export function exportJsonl(h) { return view(h).order.map((e) => canonical(e)).join('\n') + '\n'; }

// ---- install / undo ---------------------------------------------------------

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const libHash = () => sha(fs.readFileSync(fileURLToPath(import.meta.url)));

const present = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined; // a dangling symlink is present

export function install(dir) {
  const target = path.resolve(dir);
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new PharosError('NO_TARGET', `${target} is not a directory`);
  const pj = path.join(target, 'pharos.json'), hj = path.join(target, 'holon.json');
  if (present(pj)) throw new PharosError('ALREADY_INSTALLED', 'pharos.json already exists');
  const written = {}, skipped = [];
  const stub = JSON.stringify({ name: path.basename(target), ground: [], figure: [], pattern: [], out: [] }, null, 2) + '\n';
  const wroteHj = !present(hj);
  if (wroteHj) written['holon.json'] = sha(stub); else skipped.push('holon.json');
  const pointer = JSON.stringify({ v: 1, kind: 'pharos-pointer', lib: fileURLToPath(import.meta.url), sha256: libHash(), wrote: written }, null, 2) + '\n';
  try {
    if (wroteHj) fs.writeFileSync(hj, stub, { flag: 'wx' });
    fs.writeFileSync(pj, pointer, { flag: 'wx' });
  } catch (err) { // all or nothing: never leave a file that undo cannot find
    if (wroteHj) fs.rmSync(hj, { force: true });
    throw err;
  }
  return { written: [...Object.keys(written), 'pharos.json'], skipped };
}

export function undo(dir) {
  const target = path.resolve(dir);
  const pj = path.join(target, 'pharos.json');
  let pointer;
  try { pointer = JSON.parse(fs.readFileSync(pj, 'utf8')); } catch (err) { throw new PharosError('NOT_INSTALLED', 'no readable pharos.json here'); }
  if (!isObj(pointer) || pointer.kind !== 'pharos-pointer' || !isObj(pointer.wrote)) throw new PharosError('NOT_INSTALLED', 'pharos.json is not a pharos pointer');
  const removed = [], kept = [];
  for (const [name, hash] of Object.entries(pointer.wrote)) {
    const p = path.join(target, path.basename(name));
    if (!fs.existsSync(p)) continue;
    if (sha(fs.readFileSync(p)) === hash) { fs.unlinkSync(p); removed.push(name); } else kept.push(name); // edited since: no longer ours
  }
  fs.unlinkSync(pj);
  removed.push('pharos.json');
  return { removed, kept };
}

export { sealDir, sealedRoot } from './disk.mjs';
export { givePieces } from './pieces.mjs';
// stages of work taken up off a log, with no director: whoever is handed this library has it, and loads nothing else
export { tend, reading, declareMarks, MARKS, claim, spare, LEARN, speaking, giveWay } from './tend.mjs';
export { allyo, night, tired, back } from './allyo.mjs';
export { where };
// what an entry is bound by: the terms of its sources (licence, credit, the hash of the bytes), its own and those of everything it rests on, and what a part may use in each mode (terms.mjs)
export { mode, bound, usable, credits, allows, tainted, MODES } from './terms.mjs';
// what the first thing laid demands of whoever stands on it, held whole and beyond anything a log says (demands.mjs)
export { firstDemands, editionLanguages, firstEditions, layDemands } from './demands.mjs';
// the texts held beside it, at one level with it (core-texts.mjs)
export { coreTexts, coreEdition, coreLanguages, layCore } from './core-texts.mjs';
