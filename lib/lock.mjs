// lock.mjs — one writer at a time per log file. Node built-ins only; synchronous, like the log.
//
// Why: an append reads the end of the file (the last chain value, the last byte) and then writes after it. Two processes
// under one writer name doing that at once broke the binary chain (observed 2026-12-02).
//
// A lock is the symlink `<file>.lock`, whose target names the holder. A symlink is created with its content in one step and
// fails if the name exists, so there is no half-written lock. Releasing removes it: nothing is left in the log directory.
// Every taking has its own token, so a token that has gone never comes back. To remove a DEAD holder's lock a waiter first
// takes the right to remove THAT token (`<file>.lock.break-<hash of the token>`, the same kind of lock), looks again, and
// only then removes. So two waiters that both found a holder dead cannot remove the next holder's lock, and a waiter
// killed while removing is itself removed the same way.
//
// A dead holder is PROVED dead, never timed out: no such pid, or a zombie, or the pid now belongs to a process that
// started at another time, or the machine has booted since. A holder on another machine cannot be checked from here:
// that is a typed refusal (LOCK_FOREIGN) naming the file, not a guess. A live holder is waited for, however long it takes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export class LockError extends Error {
  constructor(code, message) { super(message); this.name = 'PharosError'; this.code = code; }
}

// ---- who holds it ------------------------------------------------------------

const read = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch (err) { return ''; } };
const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });

/** The process table's word on a pid: { gone: true } | { state, start } | null when it cannot be asked. */
function probe(pid) {
  if (process.platform === 'linux') {
    let s;
    try { s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch (err) { return err.code === 'ENOENT' && fs.existsSync('/proc/self/stat') ? { gone: true } : null; }
    const f = s.slice(s.lastIndexOf(')') + 2).split(' '); // the command name may hold spaces; the fields follow its last ")"
    return { state: f[0], start: f[19] };
  }
  const r = run('/bin/ps', ['-o', 'state=,lstart=', '-p', String(pid)]);
  if (r.error || r.status === null) return null;
  const line = r.stdout.trim();
  if (!line) return r.status === 1 && !r.stderr.trim() ? { gone: true } : null;
  const cut = line.indexOf(' ');
  return { state: line.slice(0, cut), start: line.slice(cut).trim() };
}

let SELF = null;
export function identity() {
  if (SELF && SELF.pid === process.pid) return SELF;
  let space = '';
  if (process.platform === 'linux') {
    let ns = ''; try { ns = fs.readlinkSync('/proc/self/ns/pid'); } catch (err) { /* no namespaces to tell apart */ }
    const boot = read('/proc/sys/kernel/random/boot_id'); if (boot) space = `${boot}/${ns}`;
  } else {
    const r = run('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid']); if (r.status === 0) space = r.stdout.trim();
  }
  SELF = { pid: process.pid, start: probe(process.pid)?.start ?? '', space, host: os.hostname() };
  return SELF;
}

/** 'alive' | 'dead' | 'foreign'. `deep` also asks the process table (state and start time), which costs more than a signal. */
function liveness(who, deep) {
  const me = identity();
  if (who.space !== me.space) return who.host === me.host && who.space.split('/')[0] !== me.space.split('/')[0] ? 'dead' : 'foreign'; // same machine, booted since
  if (!me.space && who.host !== me.host) return 'foreign';
  try { process.kill(who.pid, 0); } catch (err) { if (err.code === 'ESRCH') return 'dead'; }
  if (!deep) return 'alive';
  const p = probe(who.pid);
  if (!p) return 'alive'; // cannot be asked: never take a lock on a guess
  if (p.gone || p.state.startsWith('Z')) return 'dead';
  return who.start && p.start !== who.start ? 'dead' : 'alive';
}

// ---- taking and releasing ----------------------------------------------------

function create(p, content) {
  try { fs.symlinkSync(content, p); return true; } catch (err) { if (err.code === 'EEXIST') return false; throw err; }
}
const drop = (p) => { try { fs.unlinkSync(p); } catch (err) { if (err.code !== 'ENOENT') throw err; } };
/** The token in a lock, or null when there is none. */
function holder(p) {
  for (;;) {
    try { return fs.readlinkSync(p); } catch (err) {
      if (err.code === 'ENOENT') return null;
      const st = fs.lstatSync(p, { throwIfNoEntry: false }); // macOS answers EINVAL for a link removed while being read
      if (st && !st.isSymbolicLink()) throw new LockError('LOCK_UNREADABLE', `${p} is not a pharos lock`);
    }
  }
}

const NAP = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(NAP, 0, 0, ms);

/** Take the lock at `p` (for the log file `target`), waiting as long as a live process holds it. */
function acquire(p, target) {
  const token = JSON.stringify({ ...identity(), take: crypto.randomBytes(8).toString('hex') });
  let seen = null, polls = 0;
  for (;;) {
    if (create(p, token)) return;
    const held = holder(p);
    if (held === null) continue;
    if (held !== seen) { seen = held; polls = 0; }
    polls++;
    let who; try { who = JSON.parse(held); } catch (err) { throw new LockError('LOCK_UNREADABLE', `${p} names no holder: ${held}`); }
    // the process table is asked at polls 1, 2, 4, 8 ... and then every 64th; the signal is sent on every poll
    const state = liveness(who, (polls & (polls - 1)) === 0 || polls % 64 === 0);
    if (state === 'foreign') throw new LockError('LOCK_FOREIGN', `${target} is locked by pid ${who.pid} on ${who.host}, which cannot be checked from here. If that process is gone, delete ${p}.`);
    if (state === 'dead') removeDead(p, held, target);
    else sleep(Math.min(16, polls)); // how often to look again; it decides nothing
  }
}

function removeDead(p, dead, target) {
  const right = `${target}.lock.break-${crypto.createHash('sha256').update(dead).digest('hex').slice(0, 16)}`;
  acquire(right, target);
  try { if (holder(p) === dead) drop(p); } finally { drop(right); }
}

const HELD = new Set();
/** Run fn while this process is the only writer of `file`. Re-entrant within the process: a write inside a write passes. */
export function withLock(file, fn) {
  const target = path.join(fs.realpathSync(path.dirname(path.resolve(file))), path.basename(file));
  if (HELD.has(target)) return fn();
  acquire(`${target}.lock`, target);
  HELD.add(target);
  try { return fn(); } finally { HELD.delete(target); drop(`${target}.lock`); }
}
