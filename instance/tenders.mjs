// tenders.mjs — THE INSTANCE STARTS EACH PART'S OWN STEP AND LEAVES IT TO TAKE UP ITS WORK OFF THE LOG (owner, 2026-12-25: "repos should never call each other and all just
// write to an instances shared pharos"). One process for each part that declares a saying step (its instance.json), each started from its own repo with `--watch <log folder>`
// and kept open, because starting is what costs. NOTHING HERE TELLS A PART WHEN TO RUN, NAMES A STAGE OR NAMES A PART: each part says on the log what its stages need
// (`step.stages`) and takes each up when the log holds it (lib/tend.mjs). No part's code is imported, and nothing a part made passes through here.
// WHAT EACH PROCESS IS HANDED (its own `given` and `env`) is written out when it starts (run/parts-env.json: the names only), so anyone can see that none is handed another part.
// What is done here besides starting them: waiting until a saying is settled, and noticing when a part has stopped or does not answer in time. That is written on the log
// (`step.silent`, which also closes the saying so no part goes on with it) and said by name; nothing falls back to another way of answering.
// TYPED GAP, NOT MENDED HERE: the reader still asks the dictionary's door over HTTP (HL_DOOR), which is code in janus; that is to go by the log too, as a step of its own.
import fs from "node:fs"; import path from "node:path"; import { spawn } from "node:child_process"; import { ROOT, RUN, config, parts, readJson } from "./place.mjs";
/** the parts that take a saying up, by the name each gives its step: { name: { part, dir, file, given, env, env_shell } } */
const stepsOf = () => Object.fromEntries(parts().filter((p) => p.saying).map((p) => [p.saying.name, { part: p.name, dir: p.dir, ...p.saying }]));
/** why a saying cannot go by the log here: [] when it can */
export const lacking = () => { const S = Object.values(stepsOf()); return [...S.filter((s) => !fs.existsSync(path.join(s.dir, s.file))).map((s) => `${s.part} (no ${s.file})`), ...(S.length ? [] : ["no repo here declares a saying step"])]; };
const SHELL = ["PATH", "HOME", "TMPDIR", "TRACE_OUT", "TRACE_BASE", "STEP_JITTER_MS", "STEP_JITTER_SEED", "PHAROS_NO_SLEEP"];
// each step is handed the names it declares (`given`), the log library, this shell's few, and those of the shell it asks for (`shell`). {hub} is the folder of the instance's log
export function envFor(s, hub) {
  const all = readJson(path.join(RUN, "env.json")), cfg = config(), env = { PHAROS_LIB: all.PHAROS_LIB };
  for (const k of [...SHELL, ...(s.shell ?? [])]) if (process.env[k]) env[k] = process.env[k]; for (const k of s.given ?? []) if (all[k]) env[k] = all[k];
  for (const [k, v] of Object.entries(s.env ?? {})) env[k] = String(v).replaceAll("{hub}", hub).replaceAll("{run}", RUN).replace(/\{config:([\w.]+)\}/g, (_, key) => key.split(".").reduce((o, x) => o?.[x], cfg)); // regex-ok: a placeholder of the manifest's own format
  return env;
}
export const noted = (name, env) => { const f = path.join(RUN, "parts-env.json"); let all = {}; try { all = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* first */ } all[name] = Object.keys(env).sort(); fs.writeFileSync(f, JSON.stringify(all, null, 1)); };
const quiet = (text) => text.split("\n").filter((l) => l && !l.startsWith("pharos: members_not_given")).join("\n"); // no roster is named on purpose: the instance starts every step itself
// each part is run lean: what is new is kept in little room (4 MB a half). Until 2027-01-01 this was --optimize-for-size, which took twice the processor's time for the same work. Means of three, in turn: a talk's log of 20,054
// entries opened at 2.7 s of it and 259 MB, now 1.2 s and 283 MB, with no flag 1.2 s and 392 MB; the English reader at 4.2 s and 547 MB, now 2.0 s and 669 MB, with no flag 1.9 s and 808 MB
const LEAN = ["--max-semi-space-size=4"];

// how a part keeps its room is LEAN's to say: a door started with a setting of its own for that handed it to every part, where it undid this one (the live door, 2027-01-01)
const ROOM = /^--(no-)?(optimize|max|min|initial|semi)[-_](for[-_]size|(semi[-_]space|old[-_]space|heap)[-_].*)|^--(no-)?(lite|memory[-_]saver)[-_]mode/; // regex-ok: the names of node's own flags
// node's other flags go on to a part; a script handed on the command line (-e, -p, --input-type) never does, or every part would run it again instead of its own file
export const passedOn = (argv) => argv.filter((a, i) => !ROOM.test(a) && !["-e", "--eval", "-p", "--print", "-pe"].includes(a) && !["-e", "--eval", "-p", "--print", "-pe"].includes(argv[i - 1]) && !a.startsWith("--eval=") && !a.startsWith("--print=") && !a.startsWith("--input-type"));
const LIMIT = +(process.env.ELINOR_STAGE_LIMIT_MS ?? 120000), rest = (ms) => new Promise((yes) => setTimeout(yes, ms));
const SETS = new Map(); // one set of part processes for each log folder this process talks on; every door opened on that folder shares it
const kill = (procs) => { for (const p of procs.values()) try { p.child.stdin.end(); p.child.kill("SIGKILL"); } catch { /* gone */ } procs.clear(); };
process.on("exit", () => { for (const procs of SETS.values()) kill(procs); }); // no part outlives the instance's process

/** tendersFor(dir, front) → { P, settle(handle, saying), ready(), pids(), close() }. `dir`: the folder of the talk's log; `front`: the one the reader's front door writes to.
 *  The four processes are started and have each said on the log what their stages are. settle() resolves when the saying is settled, with its stages and their states. */
export async function tendersFor(dir, front) {
  if (process.argv.includes("--watch")) throw new Error("refused: a part starts no parts"); // whatever a part was made to run by mistake, it goes no further
  const gone = lacking(); if (gone.length) throw new Error(`refused: not every part here has its saying step: ${gone.join(", ")}`);
  const STEPS = stepsOf(), env = readJson(path.join(RUN, "env.json")), P = await import(env.PHAROS_LIB); // the log library, and nothing of any part
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(front, "chatter"), { recursive: true });
  P.givePieces?.(dir, path.join(RUN, "pieces")); // what a part made and can make again is kept once for all talks
  P.declareMarks(P, P.open("khora", { dir, writer: "elinor", members: false })); // the kinds stand before any part looks
  const R = P.reading(P, dir); if (!SETS.has(dir)) SETS.set(dir, new Map()); const procs = SETS.get(dir);
  // a set whose words about its stages are not on this log was started for a folder since replaced
  R.refresh(); { const said = new Set(R.of("step.stages").map((e) => e.body.pid)); if ([...procs.values()].some((p) => !said.has(p.child.pid))) kill(procs); }

  function start(name) {
    const s = STEPS[name], e = envFor(s, front); noted(name, e);
    const c = spawn(process.execPath, [...LEAN, ...passedOn(process.execArgv), path.join(s.dir, s.file), "--watch", dir, front], { env: e, cwd: s.dir, stdio: ["pipe", "ignore", "pipe"] });
    const p = { child: c, gone: null, slow: false };
    c.stderr.on("data", (d) => { const t = quiet(String(d)); if (t) process.stderr.write(`${name}: ${t}\n`); });
    c.on("exit", (code, sig) => { p.gone = `has stopped (exit ${code ?? sig}): start the instance again`; }); c.on("error", (err) => { p.gone = `did not start: ${err.message}`; });
    c.unref(); c.stdin.unref?.(); c.stderr.unref?.(); procs.set(name, p);
  }
  /** every part has said on the log what its stages are, from the process that is running now */
  async function declared() {
    for (const t0 = Date.now(); ; await rest(10)) {
      R.refresh();
      const said = new Set(R.of("step.stages").map((e) => e.body.pid)), missing = Object.keys(STEPS).filter((n) => !procs.get(n).gone && !said.has(procs.get(n).child.pid));
      const dead = Object.keys(STEPS).filter((n) => procs.get(n).gone && !R.decls.get(n));
      if (dead.length) throw new Error(`${dead[0]} never said what it does: it ${procs.get(dead[0]).gone}`);
      if (!missing.length) return;
      if (Date.now() - t0 > LIMIT) throw new Error(`${missing.join(", ")} did not say what it does in ${LIMIT} ms`);
    }
  }
  for (const name of Object.keys(STEPS)) if (!procs.has(name) || procs.get(name).slow) start(name);
  await declared();

  // a mark can be read a moment before the part that wrote it has let go: the folder is handed back only once no part of this set still holds its claim
  const working = () => [...procs].some(([name, p]) => { try { const pid = fs.readFileSync(path.join(dir, `.claim-${name}`), "utf8"); return !p.gone && (pid === "" || +pid === p.child.pid); } catch { return false; } });
  /** the oldest saying not settled is named as silent on the log, which closes it */
  function silent(h, s, part, stage, why) {
    P.weave(h, { cell: P.MARKS["step.silent"], kind: "step.silent", addr: `step.silent:${s.id}:${part}.${stage}`, of: [s.id], body: { saying: s.id, part, stage, why } });
    R.refresh();
  }
  async function settle(h, mine) {
    for (let last = Date.now(), wait = 2; ; await rest(wait)) {
      if (R.refresh()) { last = Date.now(); wait = 2; } else wait = Math.min(wait * 2, 25);
      const s = R.sayings.find((x) => !R.settled(x)) ?? null;
      const all = R.stages(mine), bad = [...R.refused].find(([k]) => k.startsWith(`${mine.id}|`) && !all.some((x) => `${mine.id}|${x.part}.${x.stage}` === k && x.optional));
      if (bad) { const [part, stage] = bad[0].slice(mine.id.length + 1).split("."); if (!R.closed.has(mine.id)) silent(h, mine, part, stage, `refused: ${bad[1]}`); throw new Error(`${part} refused "${stage}": ${bad[1]}`); }
      if (!s && R.settled(mine) && !working()) return { stages: all, refused: (x) => R.refused.get(`${mine.id}|${x.part}.${x.stage}`) };
      if (!s) continue;
      const open = R.stages(s).filter((x) => !["done", "skipped", "refused", "blocked"].includes(x.state));
      const dead = open.find((x) => procs.get(x.part)?.gone), stuck = dead ?? (Date.now() - last > LIMIT ? open.find((x) => x.state === "ready") ?? open[0] : null);
      if (!stuck) continue;
      const why = dead ? procs.get(dead.part).gone : `did not answer in ${LIMIT} ms`;
      if (!dead) { const p = procs.get(stuck.part); p.slow = true; p.child.kill("SIGKILL"); }
      silent(h, s, stuck.part, stuck.stage, why); const err = new Error(dead ? `${stuck.part} ${why} (it did not do "${stuck.stage}")` : `${stuck.part} did not answer stage "${stuck.stage}" in ${LIMIT} ms`); if (s.id === mine.id) throw err; process.stderr.write(`an earlier saying: ${err.message}\n`); last = Date.now();
    }
  }

  /** a part that was too slow for one saying is started afresh for the next; one that stopped by itself stays named */
  async function ready() { let again = false; for (const [name, p] of procs) if (p.slow) { start(name); again = true; } if (again) await declared(); }
  return { P, settle, ready, pids: () => Object.fromEntries([...procs].map(([n, p]) => [n, p.child.pid])), close: () => kill(procs) };
}
