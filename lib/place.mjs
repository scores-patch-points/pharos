// place.mjs — WHERE THE THINGS OF A LARGE LOG FILE LIE, so that opening it reads what is new and not the whole of it.
// The log stays the only record. This is made from it, may be thrown away at any moment, and is then made again. It holds no entry and no bytes of the log, only offsets.
//   <log dir>/.place/<file>.json            how far the file was checked (offset, chain, its last bytes), where its entries and its keys' texts lie, and the name of the table
//   <log dir>/.place/<file>.<n>.blobs       hash -> offset, length: rows sorted by hash, in pages that each carry their own check; one page is read for one question
//   <log dir>/.place/<file>.<n>.first       the first hash of each page (8 bytes a page), held in memory
// WHO MAY BE BELIEVED (ledgers/pharos-scale L7: a set of pointers cannot be checked for completeness, so it is sound only as the reader's own earlier work on a file that only grew):
// it is taken only for the same file on the same disk (device, inode), no shorter, whose bytes at the place still are what they were. A log that was copied or sent comes without one.
// A pointer is checked when it is followed: an entry's id is computed again, a blob's bytes are hashed. WHAT IS GIVEN UP: damage to old bytes is met when they are read, or by checkFile
// (pharos.mjs), and no longer at each opening. Never written for a sealed log (the hashes would lie there in the plain). Entries are held in memory as before: this is for much bytes, not for
// very many entries. DECLARED, typed in: the sizes.
// Since 2027-01-01 it also says the KIND of each entry, so whoever needs some kinds reads those entries and no others (pharos.mjs, `only`); one written before says none and is made again once.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PLACE = { every: 4 * 1024 * 1024, most: 64 * 1024 * 1024, window: 4 * 1024 * 1024 }; // every: a file is given a place when this much of it is beyond the last one, or a sixteenth of the file where that is more, but never more than `most`; window: how much is read at a time
/** dueAt(where the last place stands) -> how much may be written after it before a new one is made */
export const dueAt = (placed) => Math.max(PLACE.every, Math.min(PLACE.most, placed / 16));
const ROW = 44, PAGE = 4096, ROWS = 92; // a row: hash 32, offset 6, length 6. A page: rows, then how many (2 bytes) and a check (8)
const sha = (b) => crypto.createHash('sha256').update(b).digest();
const where = (p) => path.join(path.dirname(p), '.place');
// A table is never changed once written, and whoever uses one keeps it OPEN: another process that makes a newer place takes the name away, not the bytes (found by three processes writing one file: 7 of 75 fell over it)
const SHUT = new FinalizationRegistry((fd) => { try { fs.closeSync(fd); } catch (err) { /* closed */ } });
const held = (fd, first, n) => { const t = { fd, first, n }; SHUT.register(t, fd); return t; };
const gone = (why) => Object.assign(new Error(why), { code: 'PLACE_GONE' });

/** hash -> { file, offset, length }: the table on disk, and what came since in memory */
export class Blobs {
  constructor(file, table = null) { this.file = file; this.table = table; this.more = new Map(); }
  get size() { return (this.table?.n ?? 0) + this.more.size; }
  set(hash, at) { this.more.set(hash, at); return this; }
  has(hash) { return this.get(hash) !== undefined; }
  get(hash) {
    const m = this.more.get(hash); if (m || !this.table?.n) return m;
    const k = Buffer.from(hash, 'hex'); if (k.length !== 32) return undefined;
    const f = this.table.first, lead = k.subarray(0, 8); let lo = 0, hi = f.length / 8 - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (f.compare(lead, 0, 8, mid * 8, mid * 8 + 8) < 0) lo = mid; else hi = mid - 1; } // the last page that begins below it
    for (let g = lo; g < f.length / 8 && (g === lo || f.compare(lead, 0, 8, g * 8, g * 8 + 8) <= 0); g++) { // and the next, when it begins with the same eight bytes
      const page = this.page(g); let a = 0, b = page.n - 1;
      while (a <= b) { const mid = (a + b) >> 1, c = page.b.compare(k, 0, 32, mid * ROW, mid * ROW + 32); if (!c) return this.row(page.b, mid)[1]; if (c < 0) a = mid + 1; else b = mid - 1; }
    }
    return undefined;
  }
  row(b, i) { const at = i * ROW; return [b.toString('hex', at, at + 32), { file: this.file, offset: b.readUIntBE(at + 32, 6), length: b.readUIntBE(at + 38, 6) }]; }
  page(g) {
    const b = Buffer.alloc(PAGE), got = fs.readSync(this.table.fd, b, 0, PAGE, g * PAGE);
    if (got !== PAGE || !sha(b.subarray(0, PAGE - 8)).subarray(0, 8).equals(b.subarray(PAGE - 8))) throw gone('a page of the table of places is damaged');
    return { b, n: b.readUInt16BE(PAGE - 10) };
  }
  *onDisk() { for (let g = 0; g < (this.table?.first.length ?? 0) / 8; g++) { const p = this.page(g); for (let i = 0; i < p.n; i++) yield this.row(p.b, i); } }
  *[Symbol.iterator]() { for (const r of this.onDisk()) if (!this.more.has(r[0])) yield r; yield* this.more; }
  *keys() { for (const [k] of this) yield k; }
}

/** loadPlace(file, stat, lastBytes) -> what was kept of this very file, or null */
export function loadPlace(p, st, lastBytes) {
  if (st.size < PLACE.every) return null;
  const dir = where(p), name = path.basename(p);
  try {
    const { check, ...x } = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
    if (x.v !== 1 || sha(JSON.stringify(x)).toString('hex') !== check) return null;
    if (x.ino !== st.ino || x.dev !== st.dev || x.end > st.size || lastBytes(p, x.end) !== x.last) return null;
    const first = fs.readFileSync(path.join(dir, `${x.table}.first`)); if (sha(first).toString('hex') !== x.first) return null;
    const fd = fs.openSync(path.join(dir, `${x.table}.blobs`), 'r'); if (fs.fstatSync(fd).size !== first.length / 8 * PAGE) { fs.closeSync(fd); return null; }
    return { end: x.end, chain: Buffer.from(x.chain, 'hex'), ents: x.ents, kinds: x.kindAt?.length === x.ents.length ? x.kindAt.map((i) => x.kinds[i]) : null, known: new Map(x.texts), blobs: new Blobs(name, held(fd, first, x.n)) };
  } catch (err) { return null; } // none, or not readable: the log itself is read
}

/** savePlace(file, stat, …) — written beside the log, the table first and the page that names it last. What cannot be written is done without */
export function savePlace(p, st, { end, chain, last, ents, kinds, known, blobs }) {
  const dir = where(p), name = path.basename(p), mark = `${name}.${end}-${process.pid}`, tmp = path.join(dir, `${mark}.part`);
  let fd = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const fresh = [...blobs.more].sort(([a], [b]) => (a < b ? -1 : 1)), firsts = []; let n = 0, page = Buffer.alloc(PAGE), i = 0, parts = [];
    fd = fs.openSync(tmp, 'w+');
    {
      const flush = () => { if (parts.length) { fs.writeSync(fd, Buffer.concat(parts)); parts = []; } };
      const shut = () => { if (!i) return; page.writeUInt16BE(i, PAGE - 10); sha(page.subarray(0, PAGE - 8)).copy(page, PAGE - 8, 0, 8); firsts.push(Buffer.from(page.subarray(0, 8))); parts.push(page); if (parts.length >= 1024) flush(); page = Buffer.alloc(PAGE); i = 0; };
      const put = ([hash, at]) => { const o = i * ROW; page.write(hash, o, 'hex'); page.writeUIntBE(at.offset, o + 32, 6); page.writeUIntBE(at.length, o + 38, 6); n++; if (++i === ROWS) shut(); };
      let k = 0; for (const r of blobs.onDisk()) { while (k < fresh.length && fresh[k][0] < r[0]) put(fresh[k++]); if (k < fresh.length && fresh[k][0] === r[0]) continue; put(r); }
      while (k < fresh.length) put(fresh[k++]);
      shut(); flush();
    }
    const first = Buffer.concat(firsts); fs.renameSync(tmp, path.join(dir, `${mark}.blobs`)); fs.writeFileSync(path.join(dir, `${mark}.first`), first);
    const names = [...new Set(kinds)], nth = new Map(names.map((k, i) => [k, i]));
    const x = { v: 1, ino: st.ino, dev: st.dev, end, chain: chain.toString('hex'), last, ents, kinds: names, kindAt: kinds.map((k) => nth.get(k)), texts: [...known], table: mark, first: sha(first).toString('hex'), n };
    fs.writeFileSync(`${tmp}.json`, JSON.stringify({ ...x, check: sha(JSON.stringify(x)).toString('hex') })); fs.renameSync(`${tmp}.json`, path.join(dir, `${name}.json`));
    for (const f of fs.readdirSync(dir)) if (f.startsWith(`${name}.`) && (f.endsWith('.blobs') || f.endsWith('.first')) && !f.startsWith(`${mark}.`)) try { fs.unlinkSync(path.join(dir, f)); } catch (err) { /* another took it away */ }
    return new Blobs(name, held(fd, first, n));
  } catch (err) { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } try { fs.unlinkSync(tmp); } catch (e) { /* none */ } return null; }
}
