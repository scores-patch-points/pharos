// pharos: the one shared log. Node entry point. See SPEC.md.
// The log itself is lib/core.mjs: portable (no Node built-ins, no Buffer), so it can run in a browser tab or a worker.
// This file configures it for Node, supplies the folder store, and adds what needs a folder: install/undo,
// migrate, and exportAll to a folder. The public API is unchanged.
//
// Doors pin the sha256 of THIS file. So this file embeds the sha256 of core.mjs (CORE_SHA) and refuses to load if the
// two disagree: a pinned door still covers all of the code, and a core that changed without being re-sealed fails loudly.
// After editing core.mjs run `node tools/seal-core.mjs`.
import fs from './disk.mjs'; // node:fs, except that a sealed folder is read and written encrypted
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as core from './core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const CORE_SHA = 'c71244992be707b6a88b6ebe09660781a8f52dab37ab8ab57ac22868e1cd6984';
if (sha(fs.readFileSync(path.join(HERE, 'core.mjs'))) !== CORE_SHA) {
  throw new core.PharosError('CORE_DRIFT', 'lib/core.mjs does not match the sha256 sealed into lib/pharos.mjs. If you changed core.mjs on purpose, run: node tools/seal-core.mjs');
}
core.configure({
  cells: JSON.parse(fs.readFileSync(path.join(HERE, '..', 'cells.json'), 'utf8')),
  sha256: (u8) => crypto.createHash('sha256').update(u8).digest(), // Node's is faster than the portable one; the same bytes come out
  bytes: (u8) => Buffer.from(u8),                                  // raw bytes in a body come back as Buffers, as they always did
});

export const { PharosError, canonical, entryId, invalidEntry, jsonSafe, memoryStore, weave, entries, fold, toJSON, toJSONL, frame, ground, status, watch, merge, streamInfo, appendTo, grainOf } = core;
export * from './compat.mjs';
export { sealDir, sealedRoot } from './disk.mjs';
export const encode = (v) => Buffer.from(core.encode(v));
export const decode = (buf) => core.decode(buf);

const EXT = '.phr';
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Uint8Array);

// ---- the folder store: one <writer>.phr file per writer under a directory ------------------

export function fsStore(dir) {
  const d = path.resolve(dir);
  return {
    id: 'fs:' + d, dir: d,
    ensure() { fs.mkdirSync(d, { recursive: true }); },
    list() { return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(EXT)).sort() : []; },
    stat(name) { const st = fs.statSync(path.join(d, name)); return { size: st.size, gen: st.ino, stamp: st.mtimeMs }; },
    read(name, from, to) {
      const buf = Buffer.alloc(to - from);
      const fd = fs.openSync(path.join(d, name), 'r');
      try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
      return buf;
    },
    append(name, bytes) { fs.appendFileSync(path.join(d, name), bytes); },
    watch(cb) { const w = fs.watch(d, { persistent: false }, cb); return () => w.close(); },
  };
}

// ---- handle -----------------------------------------------------------------

export function open(name = 'default', opts = {}) {
  const writer = opts.writer || `${os.hostname().split('.')[0]}-${process.pid}`;
  const store = opts.store || fsStore(opts.dir || process.env.PHAROS || path.join(os.homedir(), '.pharos', name));
  const h = core.open(name, { ...opts, writer, store });
  if (store.dir) h.file = path.join(store.dir, writer + EXT);
  return h;
}

// ---- tools that need a folder -----------------------------------------------

// Lossless export: every entry the log holds, retractions and retracted entries included, as canonical JSON
// (one entry per line, ids and of/seen untouched). Unlike toJSONL it does not fold. With outDir, one
// <writer>.jsonl per source .phr stream, in order, so migrate() on the result reproduces the same log.
// Raw bytes in a body come out as {"$bytes":"<base64>"}; the id is unchanged, the type on re-import is an object.
export function exportAll(h, outDir) {
  if (!outDir) return core.exportLines(h);
  fs.mkdirSync(outDir, { recursive: true });
  const report = [];
  for (const f of h.store.list()) {
    let c; try { c = core.streamInfo(h, f); } catch (err) { continue; }
    const out = path.join(outDir, f.slice(0, -EXT.length) + '.jsonl');
    if (fs.existsSync(out)) throw new PharosError('EXISTS', `${out} already exists; export never overwrites`);
    fs.writeFileSync(out, c.ents.map((e) => canonical(e) + '\n').join(''), { flag: 'wx' });
    report.push({ file: f, to: path.basename(out), entries: c.ents.length, skippedCorrupt: c.corrupt.length + (c.pending ? 1 : 0) });
  }
  return { files: report };
}

// One-shot, non-destructive import of legacy <writer>.jsonl files into <writer>.phr in the same directory.
// Entries are carried verbatim, so ids and every of/seen reference stay valid. The .jsonl files are left in
// place and ignored afterwards; running it again imports nothing new.
export function migrate(h) {
  if (!h.dir) throw new PharosError('NEEDS_DIR', 'migrate reads legacy .jsonl files from the pharos folder; this pharos has none (its store is not a folder)');
  const files = fs.existsSync(h.dir) ? fs.readdirSync(h.dir).filter((f) => f.endsWith('.jsonl')).sort() : [];
  const report = [];
  for (const f of files) {
    const target = f.slice(0, -'.jsonl'.length) + EXT;
    const have = new Set();
    try { for (const e of core.streamInfo(h, target).ents) have.add(e.id); } catch (err) { /* absent or unreadable: treated as empty */ }
    let imported = 0, skipped = 0, corrupt = 0;
    const fresh = [];
    for (const line of fs.readFileSync(path.join(h.dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let e;
      try { e = JSON.parse(line); } catch (err) { corrupt++; continue; }
      if (core.invalidEntry(e)) { corrupt++; continue; }
      if (have.has(e.id)) { skipped++; continue; }
      have.add(e.id); fresh.push(e); imported++;
    }
    core.appendTo(h, target, fresh);
    report.push({ file: f, to: target, imported, skipped, corrupt });
  }
  return { files: report };
}

// ---- install / undo ---------------------------------------------------------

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
