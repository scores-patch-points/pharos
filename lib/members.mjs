// members — WHO IS WOKEN WHEN A LOG IS USED (owner 2026-12-22): any tool that uses a pharos log has panini, khora, janus and penelope activated on it,
// writing to it and answering each other there. Pharos holds none of them and looks for none (nexus rule 15): whoever runs the tool hands each one in.
//
//   PHAROS_MEMBERS   a roster file, no default: { "members": { "<name>": "<absolute path of that repo's pharos-member.mjs>" }, "env": { ... } }
//                    env is what those members are handed (priors folders, tables, sibling libraries): see MEMBERS.md
// No roster: said once a process on stderr (and in the chatter trail where one is kept). A member the roster does not hand in, or that fails, is a `member.gap` in the log.
//
// The members run in their own process (members-run.mjs), so a tool is never held up or crashed by one: once when the log is first opened, again after
// entries are appended, and as the tool exits. PHAROS_MEMBERS_WAIT=1 runs them in the foreground instead (tests, short scripts that read the replies).
// A tool that must not wake them (a peek, a merge source) opens with { members: false }.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chatter } from './chatter.mjs';
import { where } from './where.mjs';

export const MEMBERS = Object.freeze(['panini', 'khora', 'janus', 'penelope']);   // the order of a turn
const RUNNER = fileURLToPath(new URL('./members-run.mjs', import.meta.url));
const LOGS = new Map();   // dir → { name, since, dirty, running, queued }
let said = false, hooked = false;

const inside = () => process.env.PHAROS_MEMBERS_CHILD === '1';

function turn(dir, st) {
  const wait = process.env.PHAROS_MEMBERS_WAIT === '1';
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const args = [RUNNER, dir, st.name, st.since];
  st.dirty = false;
  if (wait) { spawnSync(process.execPath, args, { env, stdio: ['ignore', 'ignore', 'inherit'] }); return; }
  const child = spawn(process.execPath, args, { env, detached: true, stdio: 'ignore' });
  st.running = true;
  child.on('error', (e) => { st.running = false; process.stderr.write(`pharos: members_not_started: ${e.message}\n`); });
  child.on('exit', () => { st.running = false; if (st.dirty) turn(dir, st); });
  child.unref();
}

/** open() calls this: the log is in use, so the members are woken on it */
export function activate(h) {
  if (inside() || LOGS.has(h.dir)) return;
  if (!process.env.PHAROS_MEMBERS) {
    if (!said) {
      said = true;
      const why = `PHAROS_MEMBERS is not set: ${MEMBERS.join(', ')} are NOT activated on this log (see pharos MEMBERS.md)`;
      process.stderr.write(`pharos: members_not_given: ${why}\n`);
      // the trail only where it already lives (PHAROS_CHATTER, or a log in its own default place): a folder a caller handed us gets nothing added
      if (process.env.PHAROS_CHATTER || h.dir === where(h.name)) chatter({ level: 'warn', where: 'pharos', what: 'members_not_given', detail: why }, { writer: 'pharos-members', name: h.name });
    }
    return;
  }
  const st = { name: h.name, since: new Date(Date.now() - process.uptime() * 1000).toISOString(), dirty: false, running: false, queued: false };
  LOGS.set(h.dir, st);
  if (!hooked) { hooked = true; process.on('exit', () => { for (const [dir, s] of LOGS) if (s.dirty && fs.existsSync(dir)) turn(dir, s); }); }
  turn(h.dir, st);
}

/** appendEntries() calls this: something new is there to answer */
export function appended(h) {
  const st = LOGS.get(h.dir);
  if (!st) return;
  st.dirty = true;
  if (st.queued || process.env.PHAROS_MEMBERS_WAIT === '1') return;   // in the foreground mode the turn at exit answers it
  st.queued = true;
  setImmediate(() => { st.queued = false; if (st.dirty && !st.running) turn(h.dir, st); }).unref();
}
