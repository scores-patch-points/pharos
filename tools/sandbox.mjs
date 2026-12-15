// Run one script on a set of files, able to see nothing else. Two sandboxes, never an unsandboxed run:
//  portable (the default for JavaScript): an engine built to WebAssembly (lib/sandbox-quickjs.mjs), the same on
//    every operating system, in its own process. Not real Node.
//  native: real Node or Python under macOS Seatbelt (sandbox-exec): no network, no other files, no other programs
//    or system services, a bare environment, and a watch on time, output and memory. A host without it gets a
//    refusal. Not covered: the clock and randomness (a repeat that differs shows it), and disk use.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SEATBELT = '/usr/bin/sandbox-exec';
const LIMIT = 1024 * 1024; // typed in, not measured: bytes kept of printed output, and of the files a script wrote
const MEMORY = 512 * 1024 * 1024; // typed in: resident memory a native run may take, its runtime included
const WATCH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sandbox-watch.mjs');

// Deny everything, then allow: this one interpreter, reading installed software and the run's own folder, writing
// only that folder. No fork or spawn (nothing outlives the run). The preferences service is named because the
// system profile would otherwise let it be reached.
const PROFILE = `(version 1)
(deny default)
(import "system.sb")
(allow process-exec (literal (param "BIN")))
(allow file-read* (subpath (param "PREFIX")) (subpath (param "WORK")) (subpath "/opt/homebrew/opt") (subpath "/opt/homebrew/lib") (subpath "/opt/homebrew/Cellar") (subpath "/opt/homebrew/etc/openssl@3"))
(allow file-write* (subpath (param "WORK")))
(allow sysctl-read)
(deny process-fork)
(deny mach-lookup (global-name "com.apple.cfprefsd.agent") (global-name "com.apple.cfprefsd.daemon"))
`;

export const available = () => process.platform === 'darwin' && fs.existsSync(SEATBELT);

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib');
const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sandbox-wasm-child.mjs');
const javascript = (script) => /\.(js|mjs|cjs)$/.test(script); // regex-ok: file extension

/** the engine in its own process. Node's permission model, where there is one, also keeps that process to reading
 *  pharos itself; the engine is what contains the script. */
export function runPortable({ files, script, timeoutMs }) {
  if (!javascript(script)) return { refused: `the portable sandbox runs JavaScript only (.js, .mjs, .cjs); there is no portable Python yet` };
  const guard = process.allowedNodeEnvironmentFlags.has('--permission') ? ['--permission', `--allow-fs-read=${LIB}`, `--allow-fs-read=${CHILD}`] : [];
  const r = spawnSync(process.execPath, [...guard, CHILD], {
    input: JSON.stringify({ files, script, timeoutMs }),
    cwd: LIB,
    env: { TZ: 'UTC', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
    timeout: timeoutMs + 15000, killSignal: 'SIGKILL', maxBuffer: 16 * LIMIT, // room to start the engine, and for the reply
  });
  try {
    if (r.status === 0) return JSON.parse(r.stdout.toString('utf8'));
  } catch { /* fall through to the refusal */ }
  return { refused: `the portable sandbox failed: ${(r.error?.message || r.stderr?.toString('utf8') || `exit ${r.status}`).trim().slice(-400)}` };
}

/** what `run` calls: JavaScript goes to the portable sandbox unless the native one is asked for */
export function exec(job) {
  if (!job.native && javascript(job.script)) return runPortable(job);
  if (!available()) return { refused: job.native ? 'no native sandbox on this host (it needs macOS sandbox-exec)' : 'Python needs the native sandbox (macOS sandbox-exec), and there is no portable Python yet' };
  return runSandboxed(job);
}

// Resolving a path needs to stat each folder above it, and no more: a script cannot ask after other files.
const above = (p) => { const parts = p.split(path.sep).filter(Boolean); return parts.map((_, i) => path.sep + parts.slice(0, i + 1).join(path.sep)); };
const profileFor = (work, prefix) => `${PROFILE}(allow file-read-metadata (subpath "/opt/homebrew") (subpath (param "PREFIX")) (subpath (param "WORK")) ${[...new Set(['/', ...above(work), ...above(prefix)])].map((p) => `(literal ${JSON.stringify(p)})`).join(' ')})
`;

function runtimeFor(script) {
  if (/\.(js|mjs|cjs)$/.test(script)) { // regex-ok: file extension
    const bin = fs.realpathSync(process.execPath);
    return { name: `node-${process.versions.node}`, bin, prefix: path.dirname(path.dirname(bin)), flags: [] };
  }
  if (/\.py$/.test(script)) { // regex-ok: file extension
    const q = spawnSync('python3', ['-c', 'import os, sys, platform; print(os.path.realpath(sys.executable)); print(os.path.realpath(sys.base_prefix)); print(platform.python_version())'], { encoding: 'utf8' });
    if (q.status !== 0) return null;
    const [exe, prefix, version] = q.stdout.split('\n');
    // a framework build's `python3` only re-launches this binary, which the sandbox would not allow
    const app = path.join(prefix, 'Resources', 'Python.app', 'Contents', 'MacOS', 'Python');
    return { name: `python-${version}`, bin: fs.existsSync(app) ? app : exe, prefix, flags: ['-s', '-B'] };
  }
  return null;
}

const asText = (buf) => { try { return buf.includes(0) ? null : new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return null; } };

// What the script created, changed or removed. Read after it has ended, and never through a link: a script may make
// a link to a file it cannot read, and this process could.
function leftBehind(work, files) {
  const given = new Map(files.map((f) => [f.path, f.text]));
  const wrote = {};
  let room = LIMIT;
  const walk = (dir, rel) => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { wrote[rel || '.'] = { unread: 'folder cannot be listed' }; return; }
    for (const d of list) {
      const name = rel ? `${rel}/${d.name}` : d.name, full = path.join(dir, d.name);
      if (d.isDirectory()) { walk(full, name); continue; }
      if (!d.isFile()) { wrote[name] = { unread: 'a link or special file' }; continue; }
      try {
        const size = fs.lstatSync(full).size;
        if (size > room) { wrote[name] = { unread: 'over the size limit', bytes: size }; continue; }
        const buf = fs.readFileSync(full), text = asText(buf);
        if (text !== null && given.get(name) === text) continue;
        room -= size;
        wrote[name] = text !== null ? text : { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
      } catch { wrote[name] = { unread: 'cannot be read' }; }
    }
  };
  walk(work, '');
  for (const name of given.keys()) if (!fs.existsSync(path.join(work, name))) wrote[name] = null; // removed
  return wrote;
}

/**
 * files: [{path, text}] laid out in a fresh folder; script: one of those paths.
 * Returns { refused } and runs nothing, or
 * { runtime, sandbox, exit, stdout, stderr, wrote, timedOut, truncated }.
 */
export function runSandboxed({ files, script, timeoutMs }) {
  if (!available()) return { refused: 'no sandbox on this host (this needs macOS sandbox-exec), so nothing was run' };
  const rt = runtimeFor(script);
  if (!rt) return { refused: `no runtime for ${script} (scripts are .js, .mjs, .cjs or .py, with node or python3 installed)` };
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-run-')));
  try {
    for (const f of files) {
      const at = path.join(work, f.path);
      if (!at.startsWith(work + path.sep)) return { refused: `${f.path} would be written outside the run's folder` };
      // 'wx': two names this disk takes for one (by case, or a file where a folder must be) stop the run
      try { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, f.text, { flag: 'wx' }); }
      catch { return { refused: `${f.path} cannot sit beside the other files: this disk takes it for the same name as one of them` }; }
    }
    // no process of the script's outlives this one: it cannot fork, and the watcher takes it along when stopped
    const r = spawnSync(process.execPath, [WATCH], {
      input: JSON.stringify({
        bin: SEATBELT,
        args: ['-D', `BIN=${rt.bin}`, '-D', `WORK=${work}`, '-D', `PREFIX=${rt.prefix}`, '-p', profileFor(work, rt.prefix), rt.bin, ...rt.flags, `./${script}`],
        cwd: work,
        env: { HOME: work, TMPDIR: work, LANG: 'en_US.UTF-8', PYTHONHASHSEED: '0' },
        timeoutMs, maxOutput: LIMIT, maxMemory: MEMORY,
      }),
      timeout: timeoutMs + 15000, killSignal: 'SIGTERM', maxBuffer: 4 * LIMIT,
    });
    let done;
    try { done = JSON.parse(r.stdout.toString('utf8')); } catch { return { refused: `the sandbox could not be watched: ${(r.error?.message || r.stderr?.toString('utf8') || 'no reply').trim().slice(-400)}` }; }
    if (done.error) return { refused: `could not start the sandbox: ${done.error}` };
    const timedOut = done.why === 'timedOut', truncated = done.why === 'truncated', overMemory = done.why === 'memory';
    // the folder's name is new each time: left in an error message it would make equal failures look different
    const out = (b64) => Buffer.from(b64, 'base64').toString('utf8').split(work).join('.');
    let stderr = out(done.stderr);
    if (done.status !== 0 && stderr.startsWith('sandbox-exec:')) return { refused: `the sandbox did not apply, so nothing was run: ${stderr.trim()}` };
    if (overMemory) stderr += `stopped: it used more than ${MEMORY / 1048576} MB of memory\n`;
    const exit = overMemory ? 137 : done.status; // 137: killed, as a shell reports it
    return { runtime: rt.name, sandbox: 'macos-seatbelt', exit, stdout: out(done.stdout), stderr, wrote: leftBehind(work, files), timedOut, truncated };
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* a script can lock its own folder; the OS clears tmp */ }
  }
}
