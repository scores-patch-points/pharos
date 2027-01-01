// standing.mjs — WHAT A PART DOES WHEN NOBODY IS SPEAKING (owner, 2026-12-30). A part may answer what other parts ask on the instance's log: read this, cut that, weigh this. Until now nothing here started such a step, so a
// language she had not met was asked to be learnt and nobody was there to learn it. A part now declares it (instance.json `standing`), and the instance starts it on its own log, with nobody named or imported here.
//   standing: [{ name, file, args?, given?, env?, answers?, wakes?, rest? }]     run as `node <file> <log folder> --stay <args>`, with a pipe on its input: when that closes, it goes
//     answers  { ending of an ask's kind: kind of its answer }    it is wanted while an ask stands that has no answer (one that was taken back asks nothing)
//     wakes    [kind]        it is wanted when an entry of such a kind was written since it last had nothing to do
//     rest     seconds (REST) with nothing wanted and nothing new on the log, and it is sent home, and its memory with it. It is started again when it is wanted
// EACH IS STARTED ONCE WHEN THE INSTANCE OPENS, wanted or not: it says on the log that it is here (which reader reads, by which tables), and takes up what was left.
// ONE SET FOR ONE LOG: whoever opens the log first claims it (`.claim-standing`, lib/tend.mjs claim) and keeps it until it is gone; then the next door open on it takes over. They end with the process that started them.
// One that stops while it is wanted is started again, TRIES times for the same want, and that it stopped is said each time. What it was asked then stands open on the log: the next instance takes it up.
// SOMEBODY SPEAKING GOES FIRST: the door marks the log while a saying is under way (lib/tend.mjs speaking), a step lets it go by before its next piece of work (giveWay), and all of them run at the lowest priority.
// NOTHING IS LEARNT TWICE: a step writes each piece of its work on the log as it is done, so whatever stopped it, the next start goes on from the last piece.
// The log is followed a stretch at a time and only the kinds, ids and answers are kept, so that watching costs next to nothing beside the log's size.
// LEARNING WAITS FOR ROOM (2027-01-01: a machine shared with others ran out of memory while a language was being learnt, and everybody's work stopped). Where less than LEARN is free (lib/tend.mjs spare), a step is started only for an
// ask somebody waits for; one that says `later: true`, or a wake, stands on the log until there is room; where less than half of that is free, one that only learns is sent home until then. Where free memory is not told, it is as it was.
// NOT TWICE ON ONE LOG: a door may keep steps of its own here, and says so by a file `.served-<pid>` holding { step: the file run, leaves: whether it leaves what is asked for later }. While that process lives, the same step is not
// started here, or, if it leaves what is for later, only for that.
// TYPED GAPS: LEARN, REST and TRIES are typed in, not measured. A door that says one thing and closes (say.mjs) may close before a new language is learnt; each piece done by then is kept, but a piece longer than that door stands open is begun again each time (the longest, over the whole dictionary, takes some 15 s).
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn } from "node:child_process";
import { claim, spare, LEARN } from "../lib/tend.mjs"; import { entryRecord, fileEntries, frameRecord, phbFrom, textsOf } from "../lib/pharos.mjs"; import { parts } from "./place.mjs";
export const REST = 60, TRIES = 3, STRETCH = 1 << 24, ENTRY = 1;
export const standingSteps = (all = parts()) => all.flatMap((p) => (p.standing ?? []).map((s) => ({ ...s, part: p.name, dir: p.dir }))).filter((s) => fs.existsSync(path.join(s.dir, s.file)));

/** follow(dir, take) → { more() → how many entries were new }: every entry of the folder's files, once, a stretch of a file at a time. A file that is another one now (the log slept) is read from its start */
export function follow(dir, take) {
  const at = new Map();
  function more() {
    let n = 0; const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".phb") || f.endsWith(".jsonl")).sort() : [];
    for (const f of files) { const p = path.join(dir, f); let st; try { st = fs.statSync(p); } catch { continue; } let a = at.get(f);
      if (!a || a.ino !== st.ino || st.size < a.size) at.set(f, (a = { ino: st.ino, size: 0, resume: null, n: 0, texts: textsOf(p) })); if (a.size === st.size) continue;
      if (f.endsWith(".jsonl")) { const all = fileEntries(p).entries; for (; a.n < all.length; a.n++, n++) take(all[a.n]); a.size = st.size; continue; }
      for (let wide = STRETCH; ;) { const from = a.resume?.at ?? 0, to = Math.min(st.size, from + wide), got = phbFrom(p, to, a.resume);
        for (const r of got.records) if (r.kind === ENTRY) { let e; try { e = entryRecord(frameRecord(r.kind, r.payload, r.prevChain).bytes, a.texts); } catch { continue; } take(e); n++; }
        const went = got.records.length > 0; if (went) a.resume = got.last; if (to === st.size) { a.size = went || !got.corrupt.length ? st.size : a.size; break; } wide = went ? STRETCH : wide * 2; } }
    return n;
  }
  return { more };
}

/** openStanding({ dir, steps, envFor, note, say }) → { quiet(), wait(ms) → whether it went quiet, running(), close() }. envFor(step) → what the step is handed; note(name, env): that this was so */
export function openStanding({ dir, steps, envFor, note = () => {}, say = (t) => process.stderr.write(`${t}\n`), every = 500, free = spare }) {
  const roomy = () => (free() ?? Infinity) >= LEARN, short = () => (free() ?? Infinity) < LEARN / 2, real = (f) => { try { return fs.realpathSync(f); } catch { return f; } };
  const served = () => { const m = new Map(); for (const f of fs.readdirSync(dir)) if (f.startsWith(".served-")) { const pid = Number(f.slice(8)); try { process.kill(pid, 0); const o = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); m.set(real(o.step), !!o.leaves); } catch (e) { if (e.code === "ESRCH") fs.rmSync(path.join(dir, f), { force: true }); } } return m; };
  const S = steps.map((s) => ({ s, child: null, open: new Map(), live: new Set(), held: false, woken: false, said: false, still: Date.now(), tries: 0, gone: false })), answered = new Set(); let release = null, over = false, timer = null, watcher = null, first = true, looked = false;
  const F = follow(dir, (e) => {
    for (const x of S) { const { answers = {}, wakes = [] } = x.s; for (const [ask, ans] of Object.entries(answers)) { if (e.kind.endsWith(ask) && !answered.has(e.id)) { x.open.set(e.id, ans); if (e.body?.later !== true) x.live.add(e.id); x.tries = 0; } if (e.kind === ans && typeof e.body?.ask === "string") { answered.add(e.body.ask); x.open.delete(e.body.ask); x.live.delete(e.body.ask); } } if (wakes.includes(e.kind)) { x.woken = true; x.tries = 0; } }
    if (e.kind === "retract") for (const id of e.of ?? []) for (const x of S) { x.open.delete(id); x.live.delete(id); }
  });
  const busy = () => fs.readdirSync(dir).some((f) => { if (!f.startsWith(".claim-") || f === ".claim-standing" || f.startsWith(".claim-speaking-")) return false; try { process.kill(Number(fs.readFileSync(path.join(dir, f), "utf8")), 0); return true; } catch (e) { return e.code === "EPERM"; } });
  const wanted = (x) => x.open.size > 0 || x.woken;
  function start(x) {
    const { s } = x, env = envFor(s); note(`${s.part}.${s.name}`, env); const c = spawn(process.execPath, ["--max-semi-space-size=4", path.join(s.dir, s.file), dir, "--stay", ...(s.args ?? [])], { cwd: s.dir, env, stdio: ["pipe", "pipe", "pipe"] }); x.child = c; x.still = Date.now(); x.sent = false; x.said = false; let err = "";
    try { os.setPriority(c.pid, 19); } catch { /* whoever is speaking goes first; where the machine does not allow it, giveWay alone sees to that */ }
    c.stdout.on("data", () => { x.said = true; }); /* its first line: it is here, and has looked at the log once */ c.stderr.on("data", (d) => { err = (err + d).slice(-400); }); c.stdin.on("error", () => {});
    const end = (why) => { if (x.child !== c) return; x.child = null; if (over || x.sent) return; x.tries++; say(`${s.part}: its standing step "${s.name}" stopped (${why})${err.trim() ? `: ${err.trim().split("\n").at(-1)}` : ""}${x.tries >= TRIES ? "; it is not started again until something new is asked" : ""}`); };
    c.on("error", (e) => end(e.message)); c.on("exit", (code, sig) => end(`exit ${code ?? sig}`)); c.unref(); for (const io of [c.stdin, c.stdout, c.stderr]) io.unref?.();
  }
  function look() {
    if (over) return; if (!fs.existsSync(dir)) return close(); release ??= claim(path.join(dir, ".claim-standing")); if (!release) return; // another door has them on this log
    const n = F.more(), by = served(); looked = true; for (const x of S) { const leaves = by.get(real(path.join(x.s.dir, x.s.file))), live = leaves === undefined && x.live.size > 0; if (leaves === false) { x.held = true; if (x.child && x.said && !x.sent) { x.sent = true; x.child.stdin.end(); } continue; } /* a door's own does all of this one's work */ if (n) x.still = Date.now(); x.held = false; if (!x.child && (first || x.late || (wanted(x) && x.tries < TRIES))) { if (live || roomy()) { x.late = false; start(x); } else { x.held = true; x.late ||= first; if (!x.told) { x.told = true; say(`${x.s.part}: its standing step "${x.s.name}" waits until this machine has memory to spare`); } } }
      else if (x.child && x.said && !x.sent && !live && short()) { x.sent = true; x.child.stdin.end(); } /* what it was at stays open, and it is started again when there is room */
      else if (x.child && x.said && !x.sent && !x.open.size && Date.now() - x.still > (x.s.rest ?? REST) * 1000 && !busy()) { x.sent = true; x.woken = false; x.child.stdin.end(); } } first = false;
  }
  const turn = () => { try { look(); } catch (e) { if (e.code !== "ENOENT") say(`the standing steps: ${e.message}`); } }, tick = () => { turn(); if (!over) { timer = setTimeout(tick, every); timer.unref(); } };
  function close() { if (over) return; over = true; clearTimeout(timer); for (const x of S) if (x.child) { try { x.child.stdin.end(); x.child.kill("SIGKILL"); } catch { /* gone */ } } release?.(); process.off("exit", close); }
  process.on("exit", close); if (S.length) tick();
  // quiet: none of them has anything to do. A step holds a claim in the folder while it works (lib/tend.mjs claim), and one that was just woken has had CALM to take it
  const CALM = 1500, quiet = () => looked && !busy() && S.every((x) => x.held || !x.open.size && (x.child ? x.sent || (x.said && Date.now() - x.still > CALM) : !x.woken));
  return { quiet, async wait(ms) { for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 200))) if (quiet()) return true; return quiet(); }, running: () => Object.fromEntries(S.filter((x) => x.child).map((x) => [`${x.s.part}.${x.s.name}`, x.child.pid])), close };
}
