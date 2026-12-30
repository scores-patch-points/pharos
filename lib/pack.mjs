// pack.mjs — A LOG FILE KEPT SMALL THAT LOOKS LIKE THE FILE IT IS. In sleep (allyo.mjs) what a file holds is laid down again compressed, a stretch at a time; what is written after that is
// added at its end as it always was, until the next night. Whoever opens it through disk.mjs sees the plain file: the same size, the same bytes at the same places, so chains, indexes and
// citations are unchanged. Taken over from Foldbase's sealed drives (tools/seal-drive.mjs: compressed in sleep, read back, and only then put in place).
//   packed file := "PPK1" size(4, big-endian: of the table) table(JSON: [[plain bytes, bytes here], ...]) stretch* tail(plain bytes)
// A stretch is deflated; one that would not shrink lies there as it is (the two numbers are the same). Beside the log lies plain.mjs, which makes every packed file here plain
// again and needs nothing but Node: an older pharos does not know this form (instance/update.mjs runs it before one is put back).
// DECLARED, typed in: how much is compressed at a time (what must be opened to read one byte of it), and how many opened stretches are held.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const MAGIC = Buffer.from('PPK1'), STRETCH = 1 << 20, HELD = 16;
const KNOWN = new Map(), OPENED = new Map();
const readAt = (fd, len, at) => { const b = Buffer.alloc(len); return b.subarray(0, fs.readSync(fd, b, 0, len, at)); };

/** packOf(file, its stat) → { list: [{ from, len, at, n }], plain, end } or null for a file that is not packed */
export function packOf(p, st) {
  const had = KNOWN.get(p); if (had && had.ino === st.ino && had.born === st.birthtimeMs) return had.pack;
  if (st.size < 8) return null; // too short to say: asked again
  const fd = fs.openSync(p, 'r'); let pack = null;
  try {
    const head = readAt(fd, 8, 0);
    if (head.subarray(0, 4).equals(MAGIC)) { const n = head.readUInt32BE(4); let at = 8 + n, from = 0; pack = { list: JSON.parse(readAt(fd, n, 8).toString('utf8')).map(([len, here]) => { const s = { from, len, at, n: here }; from += len; at += here; return s; }), plain: from, end: at }; }
  } finally { fs.closeSync(fd); }
  KNOWN.set(p, { ino: st.ino, born: st.birthtimeMs, pack }); return pack;
}
/** the size the plain file has */
export const plainSize = (pack, st) => pack.plain + st.size - pack.end;
function stretch(p, ino, pack, i, fd) {
  const k = `${p}|${ino}|${pack.end}|${i}`; let b = OPENED.get(k); if (b) return b;
  const s = pack.list[i]; b = readAt(fd, s.n, s.at); if (s.n !== s.len) b = zlib.inflateRawSync(b, { maxOutputLength: s.len }); if (b.length !== s.len) throw new Error(`${p}: a packed stretch is not as long as it was`);
  OPENED.set(k, b); if (OPENED.size > HELD) OPENED.delete(OPENED.keys().next().value); return b;
}
/** the plain bytes [from, from+len) of a packed file open at `fd` */
export function readPacked(p, st, pack, fd, from, len) {
  const want = Math.max(0, Math.min(len, plainSize(pack, st) - from)), out = Buffer.alloc(want); let done = 0;
  if (from < pack.plain && want) {
    let lo = 0, hi = pack.list.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pack.list[m].from <= from) lo = m; else hi = m - 1; }
    for (let i = lo; done < want && i < pack.list.length; i++) { const skip = from + done - pack.list[i].from; done += stretch(p, st.ino, pack, i, fd).copy(out, done, skip, skip + want - done); }
  }
  if (done < want) done += fs.readSync(fd, out, done, want - done, pack.end + from + done - pack.plain);
  return out.subarray(0, done);
}

/** pack(from, to) — the file, whatever form it is in, packed into the new file `to` and read back. → { plain, here }. A stretch at a time: what is packed is laid in `<to>.body` first, since the table
 *  that comes before it is known only at the end */
export function pack(from, to) {
  const sum = (p) => { const h = crypto.createHash('sha256'); let n = 0; for (const s of stretches(p)) { h.update(s); n += s.length; } return { n, is: h.digest('hex') }; };
  const body = `${to}.body`, table = [], h = crypto.createHash('sha256'); let plain = 0;
  try {
    const out = fs.openSync(body, 'wx'); try { for (const s of stretches(from)) { const z = zlib.deflateRawSync(s), own = z.length < s.length ? z : s; table.push([s.length, own.length]); fs.writeSync(out, own); h.update(s); plain += s.length; } } finally { fs.closeSync(out); }
    const t = Buffer.from(JSON.stringify(table)), n = Buffer.alloc(4); n.writeUInt32BE(t.length); fs.writeFileSync(to, Buffer.concat([MAGIC, n, t]), { flag: 'wx', mode: fs.statSync(from).mode });
    const a = fs.openSync(body, 'r'), b = fs.openSync(to, 'a'); try { for (let at = 0, s; (s = readAt(a, STRETCH, at)).length; at += s.length) fs.writeSync(b, s); } finally { fs.closeSync(a); fs.closeSync(b); }
  } finally { fs.rmSync(body, { force: true }); }
  const back = sum(to); if (back.n !== plain || back.is !== h.digest('hex')) { fs.rmSync(to); throw new Error(`${from}: what was packed did not come back as it was`); }
  return { plain, here: fs.statSync(to).size };
}
/** the plain file, a stretch at a time */
function* stretches(p) {
  const st = fs.statSync(p), k = packOf(p, st), size = k ? plainSize(k, st) : st.size, fd = fs.openSync(p, 'r');
  try { for (let at = 0; at < size;) { const n = Math.min(STRETCH, size - at), s = k ? readPacked(p, st, k, fd, at, n) : readAt(fd, n, at); if (!s.length) return; yield s; at += s.length; } } finally { fs.closeSync(fd); }
}
/** the whole plain file */
export function whole(p) { const st = fs.statSync(p), k = packOf(p, st); if (!k) return fs.readFileSync(p); const fd = fs.openSync(p, 'r'); try { return readPacked(p, st, k, fd, 0, Infinity); } finally { fs.closeSync(fd); } }

/** what is left beside a log that was packed: run with Node, it makes every packed file of the log plain again, whatever version of pharos there is, or none */
export const PLAIN = `// Some log files in the folder above are packed (compressed) by pharos. This makes them plain again, for a version of pharos that does not know them.
// Nobody may be writing meanwhile. node plain.mjs [folder]   (the folder and all under it; else the one above this file)
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
const top = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..')); let n = 0;
function go(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { go(p); continue; } if (!e.isFile() || !(p.endsWith('.phb') || p.endsWith('.jsonl'))) continue;
  const fd = fs.openSync(p, 'r'), h = Buffer.alloc(4); fs.readSync(fd, h, 0, 4, 0); fs.closeSync(fd); if (h.toString('latin1') !== 'PPK1') continue;
  const b = fs.readFileSync(p), size = b.readUInt32BE(4); let at = 8 + size; const out = JSON.parse(b.toString('utf8', 8, at)).map(([len, here]) => { const s = b.subarray(at, at + here); at += here; return len === here ? s : zlib.inflateRawSync(s); });
  fs.writeFileSync(p + '.plain', Buffer.concat([...out, b.subarray(at)]), { mode: fs.statSync(p).mode }); fs.renameSync(p + '.plain', p); n++; } }
go(top); console.log(n + ' made plain');
`;
