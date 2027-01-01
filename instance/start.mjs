#!/usr/bin/env node
// start.mjs — AN INSTANCE STARTS WHOLE OR NOT AT ALL (owner, 2026-12-22). Each part brings its own start step (its instance.json, `start`), a process of its own that asks
// its part a real question and says what it found. A step runs when what it needs has been made; nobody here sets an order or names a part. Then one sentence goes through
// all of them by the log, and each step that needs it looks on the log for what its own part wrote. A part that is missing, silent, wrong or at another version stops the
// start. There is no flag to go on without one.
//   node start.mjs            start, and write run/instance.json (what a read must show)      node start.mjs --lock   name today's versions as the ones to hold to
// A step is handed the instance's settings in its environment, INSTANCE_ROOT, and STARTED_LOCK (what is held to), and prints one JSON line last:
//   { "said": "…", "lock": { … held to from one start to the next }, "env": { … handed to every later step }, "record": { … written on run/instance.json } }
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import { execFileSync, spawn } from "node:child_process"; import { pathToFileURL, fileURLToPath } from "node:url";
import { ROOT, RUN, config, offer, parts, envOf, byNeed, holdings, readJson } from "./place.mjs"; import { lacking, tendersFor } from "./tenders.mjs";
const LOCK = path.join(ROOT, "lock.json"), HUB = path.join(RUN, "hub"), relock = process.argv.includes("--lock"), T0 = Date.now(); fs.mkdirSync(RUN, { recursive: true });
const all = parts(), cfg = config(), lib = fileURLToPath(new URL("../lib/pharos.mjs", import.meta.url));
const env = { ...envOf(ROOT, cfg), PHAROS_LIB: pathToFileURL(lib).href, PHAROS: HUB, PHAROS_CHATTER: path.join(HUB, "chatter") }; fs.mkdirSync(env.PHAROS_CHATTER, { recursive: true }); delete process.env.PHAROS_MEMBERS;
const lock = !relock ? readJson(LOCK, null) : null, seen = {}, failed = [], record = {}; if (!lock && !relock) { console.error("refused: no lock.json says which versions belong together (start.mjs --lock)"); process.exit(1); }
const same = (what, got) => { seen[what] = got; if (lock && lock[what] !== got) throw new Error(`the lock names ${lock[what] ?? "nothing"}, this is ${got}`); }, must = (ok, why) => { if (!ok) throw new Error(why); };
const git = (d, ...a) => execFileSync("git", ["-C", d, ...a], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const version = (p) => { same(p.name, git(p.dir, "rev-parse", "HEAD")); const dirt = git(p.dir, "status", "--porcelain", "--untracked-files=no"); same(`${p.name}.changed`, dirt ? crypto.createHash("sha256").update(git(p.dir, "diff", "HEAD")).digest("hex").slice(0, 12) : "no"); };
let P; const VOIDS = all.map((p) => p.name), voids = {}, filled = [], down = new Set();
const say = (ok, name, does, said, t) => console.log(`  ${ok ? "up  " : "DOWN"}  ${name.padEnd(13)} ${does}: ${String(said).split("\n")[0].slice(0, 220)}${ok ? ` (${Date.now() - t} ms)` : ""}`);
console.log(`starting ${relock ? "and writing the lock" : "against lock.json"}`);
try { const t = Date.now(); P = await import(env.PHAROS_LIB); const h = P.open("start", { dir: HUB, writer: "start" }); if (!P.hasKind(h, "start.note")) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: "kind:start.note", body: { name: "start.note", cell: "INS·Figure" } });
  const mark = crypto.randomUUID(), e = P.weave(h, { cell: "INS·Figure", kind: "start.note", addr: `start:${mark}`, body: { mark } }); must(P.entries(P.open("start", { dir: HUB, writer: "start" })).some((x) => x.id === e.id && x.body.mark === mark), "an entry written was not read back");
  // THE VOIDS ARE DEFINED BEFORE ANYTHING FILLS THEM: one for each repo that declares a step, and the center, which admits nothing
  if (!P.hasKind(h, "start.void")) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: "kind:start.void", body: { name: "start.void", cell: "DEF·Ground" } });
  for (const v of ["center", ...VOIDS]) voids[v] = P.weave(h, { cell: "DEF·Ground", kind: "start.void", addr: `void:${mark}:${v}`, body: { void: v, admits: v === "center" ? [] : [v], joins: v === "center" ? VOIDS : ["center"] }, of: [e.id] }).id;
  must(P.entries(P.open("start", { dir: HUB, writer: "start" })).filter((x) => x.kind === "start.void" && x.addr.startsWith(`void:${mark}:`)).length === VOIDS.length + 1, "the voids were not all defined");
  say(true, "the log", "one log", "wrote an entry and read it back", t); } catch (e) { say(false, "the log", "one log", e.message ?? e); console.log("\nNOT STARTED: the log. Nothing may be read."); process.exit(1); }
for (const p of all) try { version(p); } catch (e) { down.add(p.name); failed.push(p.name); say(false, p.name, "its version", e.message); }

let more = {}, stopped = null, steps = null;
const step = (p, s) => new Promise((done) => { const t = Date.now(), c = spawn(process.execPath, [path.join(p.dir, s.run)], { cwd: p.dir, env: { ...process.env, ...env, ...more, INSTANCE_ROOT: ROOT, INSTANCE_CONFIG_JSON: JSON.stringify(cfg), STARTED_LOCK: JSON.stringify(lock ?? {}) }, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = "";
  c.stdout.on("data", (b) => (out += b)); c.stderr.on("data", (b) => { err = (err + b).slice(-4000); }); c.on("error", (e) => { err = e.message; }); c.on("close", (code) => {
    try { must(code === 0, err.trim().split("\n").findLast((l) => /Error:|^refused/.test(l)) /* regex-ok: an error line of node's own format */ ?? err.trim().split("\n").at(-1) ?? `exit ${code}`); const got = JSON.parse(out.trim().split("\n").at(-1)); for (const [k, v] of Object.entries(got.lock ?? {})) same(k, v); Object.assign(env, got.env ?? {}); Object.assign(record, got.record ?? {}); say(true, s.name, s.does, `${(seen[p.name] ?? "").slice(0, 7)}, ${got.said}`, t); done(true); }
    catch (e) { down.add(p.name); failed.push(s.name); say(false, s.name, s.does, e.message); done(false); } }); });
// ONE SENTENCE GOES THROUGH EVERY PART BY THE LOG, as a saying does (door.mjs): it is written there once, each part's own process takes up its stages with nobody telling it
// when. It waits for what the parts' saying steps need
const sentence = { name: "sentence", needs: [...new Set(all.flatMap((p) => p.saying?.needs ?? []))], makes: ["sentence"], run: async () => {
  try { const t = Date.now(), dir = path.join(HUB, "chain"); const gone = lacking(); must(!gone.length, `not every part here has its saying step: ${gone.join(", ")}`); must(cfg.sentence, "no repo here says which sentence to try");
    fs.writeFileSync(path.join(RUN, "env.json"), JSON.stringify(env, null, 1)); steps = await tendersFor(dir, HUB);
    const h = P.open("khora", { dir, writer: "elinor", members: false }); for (const k of ["instance.record", "instance.saying"]) if (!P.hasKind(h, k)) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${k}`, body: { name: k, cell: "INS·Figure" } });
    const source = `start:${Date.now()}`, r = P.weave(h, { cell: "INS·Figure", kind: "instance.record", addr: `record:${source}`, body: { name: null, id: null, started: null, parts: Object.fromEntries(Object.entries(seen).filter(([k]) => !k.includes("."))), can: null, language: "eng" } }), saying = P.weave(h, { cell: "INS·Figure", kind: "instance.saying", addr: `saying:${source}`, of: [r.id], body: { source, who: null, text: cfg.sentence, language: "eng", by_log: true, asker: process.pid } }).id;
    try { await steps.settle(h, P.entries(h).find((x) => x.id === saying)); } catch (e) { stopped = e.message; }
    more = { STARTED_CHAIN: dir, STARTED_SOURCE: source, STARTED_SAYING: saying, STARTED_STOPPED: stopped ?? "" }; say(true, "one sentence", "through every part", stopped ?? "settled", t); return true;
  } catch (e) { failed.push("the steps"); say(false, "the steps", "one sentence", e.message ?? e); return false; } } };
const work = [sentence, ...all.flatMap((p) => (p.start ?? []).map((s) => ({ ...s, part: p, run: () => (down.has(p.name) ? Promise.resolve(false) : step(p, s)) })))];
for (const left of await byNeed(work, (s) => s.run())) if (!failed.includes(left.split(" (")[0])) { failed.push(left); console.log(`  DOWN  ${left}`); const w = work.find((s) => left.startsWith(s.name + " (")); if (w?.part) down.add(w.part.name); }
steps?.close();
if (voids.center) { const h = P.open("start", { dir: HUB, writer: "start" }); if (!P.hasKind(h, "start.filled")) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: "kind:start.filled", body: { name: "start.filled", cell: "REC·Ground" } });
  for (const p of all) if (!down.has(p.name)) { P.weave(h, { cell: "REC·Ground", kind: "start.filled", addr: `filled:${voids[p.name]}`, body: { void: p.name, by: seen[p.name] }, of: [voids[p.name]] }); filled.push(p.name); } }
console.log(`  void  center        ${voids.center ? `defined, ${filled.length} joined to it, nothing in it` : "never defined"}`);
if (filled.length !== all.length && !failed.length) failed.push(...VOIDS.filter((v) => !filled.includes(v)));
// WHICH EDITION THIS IS (owner, 2026-12-29). A repo's version is a plain number: how many commits it holds at the one in use. An edition is the instance's name and those numbers, in
// the order a repo's config says (`edition`): Elinor:37.108.120. The list is the repos that make what is said; one not listed (a screen, a map) is no part of the name. With no list, all. A checkout with its history counts them itself; one without asks
// its origin once and keeps the answer in its own git config. "?" is not known (no network yet); "+" is a repo changed since its commit
const numberOf = (p) => { const try_ = (f) => { try { return f(); } catch { return ""; } }, sha = seen[p.name]; let n = try_(() => git(p.dir, "config", "--get", "elinor.version"));
  if (n.split(" ")[1] === sha) n = n.split(" ")[0];
  else if (try_(() => git(p.dir, "rev-parse", "--is-shallow-repository")) === "false") n = try_(() => git(p.dir, "rev-list", "--count", "HEAD"));
  else { const at = /github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/.exec(try_(() => git(p.dir, "remote", "get-url", "origin")))?.[1]; // regex-ok: a remote's own format
    n = at ? try_(() => { const r = execFileSync("gh", ["api", "-i", `repos/${at}/commits?sha=${sha}&per_page=1`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }); return /[?&]page=(\d+)>; rel="last"/.exec(r)?.[1] ?? "1"; }) : ""; // regex-ok: the Link header's own format
    if (n) try_(() => git(p.dir, "config", "elinor.version", `${n} ${sha}`)); }
  return n ? Number(n) : null; };
const order = (cfg.edition ?? all.map((p) => p.name)).filter((n) => all.some((p) => p.name === n)), versions = failed.length ? {} : Object.fromEntries(order.map((n) => [n, numberOf(all.find((p) => p.name === n))]));
const edition = `${cfg.name ?? "instance"}:${order.map((n) => `${versions[n] ?? "?"}${seen[`${n}.changed`] === "no" ? "" : "+"}`).join(".")}`;
const pass = path.join(RUN, "instance.json"); if (failed.length) { fs.rmSync(pass, { force: true }); console.log(`\nNOT STARTED: ${failed.join(", ")}. Nothing may be read.`); process.exit(1); }
fs.writeFileSync(path.join(RUN, "env.json"), JSON.stringify(env, null, 1));
// what a door beside the parts reads: the settings as merged, and each file a part offers, by role
fs.writeFileSync(path.join(RUN, "config.json"), JSON.stringify(cfg, null, 1));
fs.writeFileSync(path.join(RUN, "offers.json"), JSON.stringify(Object.fromEntries(all.flatMap((p) => Object.keys(p.offers ?? {}).map((role) => [role, offer(role)]))), null, 1));
if (relock) fs.writeFileSync(LOCK, JSON.stringify(seen, null, 1));
fs.writeFileSync(pass, JSON.stringify({ schema: "Instance@1", id: crypto.createHash("sha256").update(JSON.stringify([seen, record.words])).digest("hex").slice(0, 16), at: new Date().toISOString(), parts: seen, ...record, edition, versions, held: Object.fromEntries(holdings(ROOT, cfg)().map((x) => [x.name, x.state])), door: "log" }, null, 1)); console.log(`\nSTARTED, all parts together, in ${((Date.now() - T0) / 1000).toFixed(1)} s\n${edition} (${order.join(".")})`);
process.exit(0);
