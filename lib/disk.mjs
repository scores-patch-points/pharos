// disk.mjs — THE ONE PLACE PHAROS MEETS ITS LOG FILES, and where a folder can be kept ENCRYPTED AT REST. pharos.mjs and scoped.mjs use this in place of
// node:fs; for any folder that is not sealed it is node:fs. Portable: node:crypto only, no platform tool. Follows eodb (app/vendor/pharos/browser-store.mjs,
// facade/vault.mjs): AES-256-GCM, every append its own sealed chunk bound to the folder, the stream and its place so chunks cannot be moved or swapped,
// NO PLAINTEXT FALLBACK (a sealed folder without its key reads and writes nothing), the key never inside the folder.
//
// A folder is sealed by the marker pharos.sealed.json in it or in a folder above. Offsets and sizes seen by the rest of pharos are those of the PLAIN bytes,
// so chains, indexes and citations are unchanged. NOT hidden: file names (writer names), how many chunks, their sizes and times. NOT covered: files that
// are not logs (.phb, .jsonl).
//
// THE KEY, with no password to type: PHAROS_KEY_CMD, if set, is a command that prints it (a system keystore); else a key file made once under the user's own
// configuration folder (PHAROS_KEY_DIR to choose). Like eodb's device key, a key file protects the log when it is copied or shared without that folder, not
// from someone who has the whole account. DECLARED, typed in: the sizes of the cipher's parts and how many opened chunks are held.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { packOf, plainSize, readPacked, whole } from './pack.mjs'; // and a file can be kept small: packed in sleep, seen as it was. Never both: a sealed folder is not packed (typed gap)

export const MARKER_FILE = 'pharos.sealed.json';
const MAGIC = Buffer.from('PSL1'), IV = 12, TAG = 16, HELD = 256;
const fail = (code, msg) => Object.assign(new Error(msg), { name: 'PharosError', code });

const ROOTS = new Map(), KEYS = new Map(), FILES = new Map(), OPENED = new Map();
// "not sealed" is remembered for NOT_SEALED_MS and then asked again: a folder may be sealed later (by this process: sealDir forgets it at once; by another: within the interval).
// Without this every read and append of a plain log walked up the whole path throwing a not-found error at each level (measured 2026-12-06: 12 of 27 seconds of one document read).
const NOT_SEALED = new Map(), NOT_SEALED_MS = 1000;
/** sealedRoot(dir) → { dir, id, check } of the nearest sealed folder, or null */
export function sealedRoot(dir) {
  const at = path.resolve(dir); if (ROOTS.has(at)) return ROOTS.get(at);
  const asked = NOT_SEALED.get(at); if (asked !== undefined && Date.now() - asked < NOT_SEALED_MS) return null;
  let found = null;
  try { found = { dir: at, ...JSON.parse(fs.readFileSync(path.join(at, MARKER_FILE), 'utf8')) }; }
  catch (err) { if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw fail('BAD_SEAL', `${path.join(at, MARKER_FILE)} cannot be read`); const up = path.dirname(at); found = up === at ? null : sealedRoot(up); }
  if (found) ROOTS.set(at, found); else NOT_SEALED.set(at, Date.now());
  return found;
}

export const keyDir = () => process.env.PHAROS_KEY_DIR || path.join(process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming') : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'pharos', 'keys');
const asKey = (text) => { const h = String(text).trim(); if (h.length !== 64 || Buffer.from(h, 'hex').length !== 32) throw fail('BAD_KEY', 'a key is 32 bytes written as 64 hex digits'); return Buffer.from(h, 'hex'); };
const fromCommand = () => asKey(execSync(process.env.PHAROS_KEY_CMD, { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const seal = (key, aad, plain) => { const iv = crypto.randomBytes(IV), c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]); };
const unseal = (key, aad, box) => { const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, IV)); d.setAAD(Buffer.from(aad)); d.setAuthTag(box.subarray(box.length - TAG)); return Buffer.concat([d.update(box.subarray(IV, box.length - TAG)), d.final()]); };
function keyOf(root) {
  let key = KEYS.get(root.id); if (key) return key;
  try { key = process.env.PHAROS_KEY_CMD ? fromCommand() : asKey(fs.readFileSync(path.join(keyDir(), `${root.id}.key`), 'utf8')); }
  catch (err) { throw fail('NO_KEY', `the key for the sealed folder ${root.dir} cannot be had: nothing is read or written`); }
  try { unseal(key, `${root.id}|check`, Buffer.from(root.check, 'hex')); } catch (err) { throw fail('WRONG_KEY', `that key does not open ${root.dir}`); }
  KEYS.set(root.id, key); return key;
}

/** sealDir(dir) — make a folder sealed. Only a folder with no logs yet: plain and sealed files are never mixed (copy a log in to convert it). */
export function sealDir(dir) {
  const at = path.resolve(dir);
  if (sealedRoot(at)) return sealedRoot(at);
  fs.mkdirSync(at, { recursive: true, mode: 0o700 });
  const logs = fs.readdirSync(at, { recursive: true }).filter((f) => String(f).endsWith('.phb') || String(f).endsWith('.jsonl'));
  if (logs.length) throw fail('HAS_PLAIN', `${at} already holds plain logs`);
  const id = crypto.randomBytes(16).toString('hex');
  let key;
  if (process.env.PHAROS_KEY_CMD) key = fromCommand();
  else { key = crypto.randomBytes(32); fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(keyDir(), `${id}.key`), key.toString('hex'), { flag: 'wx', mode: 0o600 }); }
  NOT_SEALED.clear();
  fs.writeFileSync(path.join(at, MARKER_FILE), JSON.stringify({ v: 1, alg: 'AES-256-GCM', id, check: seal(key, `${id}|check`, Buffer.from('pharos-ok')).toString('hex') }), { flag: 'wx' });
  return sealedRoot(at);
}

const isLog = (p) => typeof p === 'string' && (p.endsWith('.phb') || p.endsWith('.jsonl'));
const sized = (st, size) => Object.assign(Object.create(Object.getPrototypeOf(st)), st, { size });
const packed = (p, st = fs.statSync(p, { throwIfNoEntry: false })) => (isLog(p) && st?.isFile() ? packOf(p, st) : null);
const rootFor = (p) => (isLog(p) ? sealedRoot(path.dirname(path.resolve(p))) : null);
const readRaw = (fd, len, at) => { const b = Buffer.alloc(len); return b.subarray(0, fs.readSync(fd, b, 0, len, at)); };
/** the chunks of a sealed file, scanned once and then only as it grows; an unfinished chunk at the end is not there yet */
function chunks(p) {
  const st = fs.statSync(p);
  let f = FILES.get(p);
  if (!f || f.ino !== st.ino || st.size < f.end) f = { ino: st.ino, end: 0, plain: 0, list: [] };
  if (st.size > f.end) {
    const fd = fs.openSync(p, 'r');
    try {
      if (!f.end) { if (st.size < MAGIC.length) return { f, st }; if (!readRaw(fd, MAGIC.length, 0).equals(MAGIC)) throw fail('NOT_SEALED', `${p} is not a sealed log, in a sealed folder`); f.end = MAGIC.length; }
      while (f.end + 4 <= st.size) { const n = readRaw(fd, 4, f.end).readUInt32BE(0); if (n < IV + TAG || f.end + 4 + n > st.size) break; f.list.push({ at: f.end + 4, n, from: f.plain, len: n - IV - TAG }); f.end += 4 + n; f.plain += n - IV - TAG; }
    } finally { fs.closeSync(fd); }
  }
  FILES.set(p, f); return { f, st };
}
function open(root, p, f, i, fd) {
  const k = `${p}|${f.ino}|${i}`; let plain = OPENED.get(k); if (plain) return plain;
  const c = f.list[i];
  try { plain = unseal(keyOf(root), `${root.id}|${path.basename(p)}|${i}`, readRaw(fd, c.n, c.at)); }
  catch (err) { if (err.code) throw err; throw fail('TAMPERED', `${p}: chunk ${i} does not open (changed, moved, or another key)`); }
  OPENED.set(k, plain); if (OPENED.size > HELD) OPENED.delete(OPENED.keys().next().value);
  return plain;
}
/** the plain bytes [from, from+len) of a sealed file */
function plainBytes(root, p, from, len) {
  const { f } = chunks(p), want = Math.max(0, Math.min(len, f.plain - from)), out = Buffer.alloc(want); if (!want) return out;
  let lo = 0, hi = f.list.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (f.list[m].from <= from) lo = m; else hi = m - 1; }
  const fd = fs.openSync(p, 'r');
  try { for (let i = lo, done = 0; done < want; i++) { const b = open(root, p, f, i, fd), skip = from + done - f.list[i].from; done += b.copy(out, done, skip, Math.min(b.length, skip + want - done)); } }
  finally { fs.closeSync(fd); }
  return out;
}
function append(root, p, data) {
  const key = keyOf(root), plain = Buffer.from(data); if (!plain.length) return;
  let end = 0, n = 0;
  if (fs.existsSync(p)) { const { f, st } = chunks(p); end = f.end; n = f.list.length; if (st.size > end) fs.truncateSync(p, end); }   // a chunk cut off mid-write was never a record; callers hold the file's lock
  const box = seal(key, `${root.id}|${path.basename(p)}|${n}`, plain), size = Buffer.alloc(4); size.writeUInt32BE(box.length);
  fs.appendFileSync(p, Buffer.concat(end ? [size, box] : [MAGIC, size, box]), { mode: 0o600 });
}

const disk = {
  ...fs,
  statSync(p, ...rest) { const root = rootFor(p); const st = fs.statSync(p, ...rest); if (!st?.isFile()) return st; if (!root) { const k = packed(p, st); return k ? sized(st, plainSize(k, st)) : st; } return sized(st, chunks(p).f.plain); },
  openSync(p, flags, ...rest) { const root = rootFor(p); if (!root) { const k = flags === 'r' ? packed(p) : null, fd = fs.openSync(p, flags, ...rest); return k ? { packed: p, k, fd } : fd; } if (flags !== 'r') throw fail('SEALED', 'a sealed log is only appended to or read'); fs.statSync(p); return { sealed: p, root }; },
  readSync(fd, buf, off, len, pos) { if (typeof fd !== 'object') return fs.readSync(fd, buf, off, len, pos); if (fd.packed) return readPacked(fd.packed, fs.fstatSync(fd.fd), fd.k, fd.fd, pos ?? 0, len).copy(buf, off); return plainBytes(fd.root, fd.sealed, pos ?? 0, len).copy(buf, off); },
  closeSync(fd) { if (typeof fd !== 'object') fs.closeSync(fd); else if (fd.packed) fs.closeSync(fd.fd); },
  readFileSync(p, opts) { const root = rootFor(p); if (!root && !packed(p)) return fs.readFileSync(p, opts); const b = root ? plainBytes(root, p, 0, Infinity) : whole(p); const enc = typeof opts === 'string' ? opts : opts?.encoding; return enc ? b.toString(enc) : b; },
  appendFileSync(p, data, opts) { const root = rootFor(p); if (!root) return fs.appendFileSync(p, data, opts); append(root, p, data); },
  writeFileSync(p, data, opts) { const root = rootFor(p); if (!root) return fs.writeFileSync(p, data, opts); if (opts?.flag !== 'wx' || fs.existsSync(p)) throw fail('SEALED', 'a sealed log is never rewritten'); append(root, p, data); if (!fs.existsSync(p)) fs.writeFileSync(p, MAGIC, { flag: 'wx', mode: 0o600 }); },
};
export default disk;
