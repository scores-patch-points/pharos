#!/usr/bin/env node
// update.mjs — THE INSTANCE CHANGES ALL AT ONCE OR NOT AT ALL. The repos as they stand today and the most current data are put together in a folder beside this one
// (next/), installed, started and tested there. Only if every step comes up and every test passes does it take this one's place; what stood before is kept whole in was/.
//   node update.mjs            try today's, take it if it holds          node update.mjs --words      the same commits, newer words
//   node update.mjs --back     put the last one back                     (INSTANCE_ROOT: the instance; else the folder it is run in, or the one this file is inside)
import fs from "node:fs"; import path from "node:path"; import { spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
const inside = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
process.env.INSTANCE_ROOT ??= fs.existsSync(path.join(process.cwd(), "instance.config.json")) ? process.cwd() : inside;
const { ROOT, config, offer, readJson } = await import("./place.mjs"), { fetchParts, fetchData, install, ownerOf } = await import("./build.mjs");
const flag = (f) => process.argv.includes(f), opt = (f) => { const i = process.argv.indexOf(f); return i < 0 ? null : process.argv[i + 1]; };
const NEXT = path.join(ROOT, "next"), WAS = path.join(ROOT, "was"), MOVES = ["parts", "wiktionary", "lock.json"], die = (m) => { console.error(m); process.exit(1); };
if (!fs.existsSync(path.join(ROOT, "instance.config.json"))) die(`no instance at ${ROOT}`);
if (flag("--back")) { const last = fs.existsSync(WAS) ? fs.readdirSync(WAS).sort().at(-1) : null; if (!last) die("nothing to go back to"); const from = path.join(WAS, last), away = path.join(ROOT, `undone-${Date.now()}`); fs.mkdirSync(away); for (const m of MOVES) { if (fs.existsSync(path.join(ROOT, m))) fs.renameSync(path.join(ROOT, m), path.join(away, m)); if (fs.existsSync(path.join(from, m))) fs.renameSync(path.join(from, m), path.join(ROOT, m)); } fs.rmdirSync(from); fs.rmSync(path.join(ROOT, "run/instance.json"), { force: true }); console.log(`back to the one of ${last}; what was undone is in ${path.basename(away)}. Now start it`); process.exit(0); }
const lock = readJson(path.join(ROOT, "lock.json")), raw = readJson(path.join(ROOT, "instance.config.json"));
if (!raw.from) die('instance.config.json says no "from": whose repos these are');
fs.rmSync(NEXT, { recursive: true, force: true }); fs.mkdirSync(NEXT, { recursive: true });
// the trial has its own door, so the one in use goes on answering with the words it was started with; the data folder is shared, and only new files are put in it
fs.copyFileSync(path.join(ROOT, "instance.config.json"), path.join(NEXT, "instance.config.json")); fs.mkdirSync(path.join(ROOT, "data"), { recursive: true }); fs.symlinkSync(path.join(ROOT, "data"), path.join(NEXT, "data"));
// files are only ever replaced whole, never written into, so the trial can share the ones it does not change
const share = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const f of fs.readdirSync(a, { withFileTypes: true })) f.isDirectory() ? share(path.join(a, f.name), path.join(b, f.name)) : fs.linkSync(path.join(a, f.name), path.join(b, f.name)); }; if (fs.existsSync(path.join(ROOT, "wiktionary"))) share(path.join(ROOT, "wiktionary"), path.join(NEXT, "wiktionary"));
const stopDoor = () => { const f = path.join(NEXT, "run/door.pid"); if (fs.existsSync(f)) { try { process.kill(+fs.readFileSync(f, "utf8")); } catch { /* gone */ } fs.rmSync(f); } };
const stay = (why) => { stopDoor(); die(`NOT TAKEN: ${why}. The one in use is untouched; the trial is in next/.`); };
try {
  fetchParts(NEXT, ownerOf(raw.from), { had: ROOT, ref: opt("--ref"), lock: flag("--words") ? lock : null });
  const u = new URL(config(NEXT).door); u.port = String(+u.port + 1); process.env.ELINOR_DOOR = u.origin;
  await fetchData(NEXT); await install(NEXT);
  if (!flag("--words")) { const test = offer("whole.test", NEXT); if (!test) stay("no repo offers a test of the whole"); if (spawnSync(process.execPath, [test], { stdio: "inherit", env: { ...process.env, INSTANCE_ROOT: NEXT } }).status !== 0) stay("a test fails"); }
} catch (e) { stay(e.message); }
stopDoor();
const when = new Date().toISOString().slice(0, 19).replaceAll(":", ""), keep = path.join(WAS, when), now = readJson(path.join(NEXT, "lock.json")); fs.mkdirSync(keep, { recursive: true });
for (const m of MOVES) { if (fs.existsSync(path.join(ROOT, m))) fs.renameSync(path.join(ROOT, m), path.join(keep, m)); fs.renameSync(path.join(NEXT, m), path.join(ROOT, m)); } fs.rmSync(NEXT, { recursive: true }); fs.rmSync(path.join(ROOT, "run/instance.json"), { force: true });
const moved = Object.keys(now).filter((k) => !k.includes(".") && /^[0-9a-f]{40}$/.test(now[k]) && now[k] !== lock[k]).map((k) => `${k} ${lock[k]?.slice(0, 7) ?? "new"} → ${now[k].slice(0, 7)}`); // regex-ok: a commit's own format
console.log(`TAKEN: ${moved.join(", ") || "the same code"}. The one before is in was/${when}. Now: node parts/pharos/instance/start.mjs`);
