// sig.mjs — follow a log folder: read only what was added since last time. Of the previous
// sig, this is the follower (Tail and position); its derived shortcuts are not here.
// Everything here is derived: a rewritten file is noticed and the follower starts over.
import fs from './disk.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonical } from './core.mjs';
import { readRecords } from './core.mjs';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const logFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.phr') || f.endsWith('.jsonl')).sort() : []);
const read = (p, from, len) => { const b = Buffer.alloc(len), fd = fs.openSync(p, 'r'); try { fs.readSync(fd, b, 0, len, from); } finally { fs.closeSync(fd); } return b; };
const tailHash = (p, off) => sha(read(p, off - Math.min(32, off), Math.min(32, off)));

/** POSITION: a hash of the writer files' names and sizes. Anything derived is valid only at the position it was computed at. */
export const position = (dir) => sha(logFiles(dir).map((f) => `${f}:${fs.statSync(path.join(dir, f)).size}`).join('\n'));

/** Tail(dir, { onLine(text, file, offset, length), reset() }): advance() hands over each entry added since the last call, as canonical JSON */
export class Tail {
  constructor(dir, { onLine, reset }) { Object.assign(this, { dir, onLine, reset }); this.files = new Map(); }
  advance() {
    let scanned = 0;
    for (const f of logFiles(this.dir)) {
      const abs = path.join(this.dir, f), size = fs.statSync(abs).size, st = this.files.get(f) ?? { off: 0, tail: '' };
      this.files.set(f, st);
      if (size === st.off) continue;
      if (size < st.off || (st.off > 0 && tailHash(abs, st.off) !== st.tail)) return this.rebuild();
      const buf = read(abs, st.off, size - st.off);
      scanned += buf.length;
      let used = 0;
      if (f.endsWith('.phr')) {
        // one record at a time, so each entry comes with where it sits: marker(4) length(4) payload check(4)
        while (used + 12 <= buf.length) {
          const whole = 12 + buf.readUInt32BE(used + 4);
          if (used + whole > buf.length) break;
          const got = readRecords(buf.subarray(used, used + whole));
          if (!got.entries.length) { const next = buf.indexOf(buf.subarray(0, 4), used + 1); used = next < 0 ? buf.length : next; continue; }
          this.onLine(canonical(got.entries[0]), f, st.off + used, whole);
          used += whole;
        }
      } else {
        const last = buf.lastIndexOf(10);
        for (let start = 0; start <= last;) {
          const nl = buf.indexOf(10, start);
          if (nl > start) this.onLine(buf.subarray(start, nl).toString('utf8'), f, st.off + start, nl - start);
          start = nl + 1;
        }
        used = last + 1;
      }
      if (used) { st.off += used; st.tail = tailHash(abs, st.off); }
    }
    return { scanned };
  }
  rebuild() { this.files = new Map(); this.reset(); this.rebuilds = (this.rebuilds ?? 0) + 1; return this.advance(); }
}
