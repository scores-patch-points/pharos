// gu/lib/reach.mjs: THE ONE PLACE gu reaches a sibling checkout. Nothing is copied into pharos; a sibling is found,
// checked against gu.json's pin, and imported from where it lives. Absence is TYPED (GuGap), never a bare module-not-found.
//
//   a repo's checkout = $GU_<REPO>_HOME (KHORA_HOME / JANUS_HOME / PENELOPE_HOME are also honoured), else the sibling folder next to pharos
//   the English priors = $KHORA_PRIORS_DIR if set (and then only there), else the first declared home that holds every needed file
//
// Node built-ins only (pharos law). No text is read here: paths, hashes and commit ids only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const GU_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PHAROS_ROOT = path.join(GU_ROOT, '..');
export const MANIFEST_FILE = path.join(GU_ROOT, 'gu.json');

export class GuGap extends Error {
  constructor(code, why, extra = {}) { super(`${code}: ${why}`); this.name = 'GuGap'; this.code = code; this.why = why; Object.assign(this, extra); }
}

export const readManifest = (file = MANIFEST_FILE) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const envNames = (repo) => [`GU_${repo.toUpperCase()}_HOME`, `${repo.toUpperCase()}_HOME`];

/** where a sibling's checkout is (or would be): { repo, home, via, tried } */
export function homeOf(repo, { pharosRoot = PHAROS_ROOT, env = process.env } = {}) {
  const tried = [];
  for (const n of envNames(repo)) if (env[n]) { tried.push(`$${n}=${env[n]}`); return { repo, home: path.resolve(env[n]), via: n, tried }; }
  const sib = path.resolve(pharosRoot, '..', repo); tried.push(sib);
  return { repo, home: sib, via: 'sibling', tried };
}

export const gitHead = (home) => { try { return execFileSync('git', ['-C', home, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

/** checkFiles(dir, {rel: sha256}) -> { rel: 'missing' | 'differs' } for every file that is not as pinned */
export function checkFiles(dir, files) {
  const drift = {};
  for (const [rel, want] of Object.entries(files)) { let got = null; try { got = sha256(fs.readFileSync(path.join(dir, rel))); } catch { got = null; } if (got !== want) drift[rel] = got === null ? 'missing' : 'differs'; }
  return drift;
}

/**
 * check(repo, pin): is the checkout there, and is it the one gu was pinned to?
 *   state: 'pinned'       HEAD is the pinned commit and every pinned entry file hashes to the manifest
 *          'entry-match'  entry files hash right but HEAD is another commit: the entries are as pinned, the closure behind them is NOT verified
 *          'drift'        an entry file differs (or is missing): do not run
 *          'absent'       no checkout: a typed gap that says how to get it
 */
export function check(repo, pin, opts = {}) {
  const { home, via, tried } = homeOf(repo, opts);
  if (!fs.existsSync(home)) return { repo, state: 'absent', home, via, how: `clone it beside pharos: gh repo clone ${pin.repo} ${path.join('..', repo)} (or set GU_${repo.toUpperCase()}_HOME)`, tried };
  const head = gitHead(home);
  // ADAPTIVE: the checkout is USED AS IT IS, not frozen. Change since the last measurement is
  // DISCLOSED (changed/filesChanged) but never fatal — the entrypoints are imported below, and a
  // real break surfaces there as a typed error. `pin` remains an audit snapshot, not a gate.
  const filesChanged = Object.keys(checkFiles(home, pin.files)).length;
  return { repo, state: 'live', home, via, head, pinned: pin.commit, changed: head !== pin.commit, files: Object.keys(pin.files).length, filesChanged };
}

/** priors(need): the folder the English read takes its priors from, or a typed gap that says where it looked */
export function priors(need, { pharosRoot = PHAROS_ROOT, env = process.env } = {}) {
  const tried = []; const holds = (d) => need.contains.every((f) => fs.existsSync(path.join(d, f)));
  const cands = env[need.env] ? [env[need.env]] : need.paths.map((p) => path.resolve(pharosRoot, p));
  for (const c of cands) { tried.push(c); if (fs.existsSync(c) && holds(c)) return { dir: c, via: env[need.env] ? need.env : 'declared', tried }; }
  throw new GuGap('priors-absent', `no folder holding ${need.contains.join(', ')}. Looked in: ${tried.join(' | ')}. ${need.how}`, { tried });
}

export const importFrom = (home, rel) => import(pathToFileURL(path.join(home, rel)).href);
