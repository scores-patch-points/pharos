#!/usr/bin/env node
// update.mjs — THE INSTANCE CHANGES ALL AT ONCE OR NOT AT ALL. The repos as they stand today and the most current data are put together in a folder beside this one
// (next/), installed, started and tested there. Only if every step comes up and every test passes does it take this one's place; what stood before is kept whole in was/.
//   node update.mjs            try today's, take it if it holds          node update.mjs --words      the same commits, newer words
//   node update.mjs --part janus [--at <commit>]   put back ONE part, to the version before the one in use or to the one named; every other part stays. It has to start whole; the tests are not
//                              run, since an older part's own tests know only its own time. The next update takes the newest again
//   node update.mjs --back     put the last one back                     (INSTANCE_ROOT: the instance; else the folder it is run in, or the one this file is inside)
import fs from "node:fs"; import path from "node:path"; import { spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
const inside = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
process.env.INSTANCE_ROOT ??= fs.existsSync(path.join(process.cwd(), "instance.config.json")) ? process.cwd() : inside;
const { ROOT, config, offer, readJson } = await import("./place.mjs"), { fetchParts, fetchData, install, start, ownerOf } = await import("./build.mjs");
const flag = (f) => process.argv.includes(f), opt = (f) => { const i = process.argv.indexOf(f); return i < 0 ? null : process.argv[i + 1]; };
const alone = {}, NEXT = path.join(ROOT, "next"), WAS = path.join(ROOT, "was"), MOVES = ["parts", "wiktionary", "lock.json"], die = (m) => { console.error(m); process.exit(1); };
if (!fs.existsSync(path.join(ROOT, "instance.config.json"))) die(`no instance at ${ROOT}`);
// her logs are packed in sleep (pharos lib/pack.mjs). A pharos from before that would misread them: when such a one is put in place, every packed log here is made plain, by the reader sleep left beside it
const plainAgain = () => { if (fs.existsSync(path.join(ROOT, "parts/pharos/lib/pack.mjs")) || !fs.existsSync(path.join(ROOT, "run"))) return; const go = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (!e.isDirectory()) continue; const p = path.join(d, e.name), own = path.join(p, "plain.mjs"); if (e.name !== ".allyo") { go(p); continue; } if (!fs.existsSync(own)) continue; const x = spawnSync(process.execPath, [own], { encoding: "utf8" }); if (x.status !== 0) die(`the log in ${d} could not be made plain for this older pharos, do not start it: ${x.stderr}`); console.log(`${path.relative(ROOT, d)}: ${x.stdout.trim()}`); } }; go(path.join(ROOT, "run")); };
if (flag("--back")) { const last = fs.existsSync(WAS) ? fs.readdirSync(WAS).sort().at(-1) : null; if (!last) die("nothing to go back to"); const from = path.join(WAS, last), away = path.join(ROOT, `undone-${Date.now()}`); fs.mkdirSync(away); for (const m of MOVES) { if (fs.existsSync(path.join(ROOT, m))) fs.renameSync(path.join(ROOT, m), path.join(away, m)); if (fs.existsSync(path.join(from, m))) fs.renameSync(path.join(from, m), path.join(ROOT, m)); } fs.rmdirSync(from); fs.rmSync(path.join(ROOT, "run/instance.json"), { force: true }); plainAgain(); console.log(`back to the one of ${last}; what was undone is in ${path.basename(away)}. Now start it`); process.exit(0); }
const lock = readJson(path.join(ROOT, "lock.json")), raw = readJson(path.join(ROOT, "instance.config.json"));
if (!raw.from) die('instance.config.json says no "from": whose repos these are');
// ANY VERSION OF A PART WORKS WITH ANY OF ANOTHER, AND ONE CAN BE PUT BACK ALONE (owner, 2026-12-28). The version before the one in use: the last kept in was/ that differs; with none kept, the
// commit its main stood at before this one
const git = (dir, ...a) => { const r = spawnSync("git", ["-C", dir, "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...a], { encoding: "utf8" }); if (r.status !== 0) throw new Error((r.stderr ?? "").trim().split("\n").at(-1)); return r.stdout.trim(); };
const PART = flag("--part") ? opt("--part") ?? "" : null, AT = flag("--at") ? opt("--at") ?? "" : null, kept = {}; let want = flag("--words") ? lock : null;
if (PART !== null) {
  const names = Object.keys(lock).filter((k) => !k.includes(".") && fs.existsSync(path.join(ROOT, "parts", k))); if (!names.includes(PART)) die(`there is no part "${PART}" here. There are: ${names.join(", ")}`); if (AT !== null && (!AT || AT.startsWith("-"))) die("--at needs a version");
  const was = (fs.existsSync(WAS) ? fs.readdirSync(WAS).sort().reverse() : []).map((w) => ({ dir: path.join(WAS, w, "parts", PART), at: readJson(path.join(WAS, w, "lock.json"), {})[PART] })).filter((k) => k.at && fs.existsSync(k.dir)), hit = AT ? was.find((k) => k.at.startsWith(AT)) : was.find((k) => k.at !== lock[PART]), d = path.join(ROOT, "parts", PART);
  let to = hit?.at ?? null; if (hit) kept[PART] = hit.dir;
  if (!to) try { if (AT) to = AT.length === 40 ? AT : git(d, "rev-parse", "--verify", `${AT}^{commit}`); else { try { to = git(d, "rev-parse", "--verify", "-q", `${lock[PART]}^`); } catch { git(d, "fetch", "-q", "--depth", "2", "origin", lock[PART]); to = git(d, "rev-parse", `${lock[PART]}^`); } } } catch (e) { die(`NOT TAKEN: that version of ${PART} is not kept here and could not be fetched (${e.message}). Name one by its whole commit: --at <40 letters>`); }
  if (to === lock[PART]) die(`${PART} is at ${to.slice(0, 7)} already`); want = { ...lock, [PART]: to };
}
// a version from before parts said what they bring (instance.json) is started by what the one in use says of itself; lock.json names whose words those are (`<part>.instance`)
const lent = {}, lend = (root) => { for (const n of Object.keys(want ?? {}).filter((k) => !k.includes("."))) { const d = path.join(root, "parts", n), from = path.join(ROOT, "parts", n); if (!fs.existsSync(d) || fs.existsSync(path.join(d, "instance.json")) || !fs.existsSync(path.join(from, "instance.json"))) continue;
  for (const f of ["instance.json", "instance"]) if (fs.existsSync(path.join(from, f)) && !fs.existsSync(path.join(d, f))) fs.cpSync(path.join(from, f), path.join(d, f), { recursive: true }); lent[`${n}.instance`] = lock[`${n}.instance`] ?? lock[n]; } };
const addTo = (f, more) => { if (Object.keys(more).length) fs.writeFileSync(f, JSON.stringify({ ...readJson(f), ...more }, null, 1)); };
fs.rmSync(NEXT, { recursive: true, force: true }); fs.mkdirSync(NEXT, { recursive: true });
// the trial has its own door, so the one in use goes on answering with the words it was started with; the data folder is shared, and only new files are put in it
fs.copyFileSync(path.join(ROOT, "instance.config.json"), path.join(NEXT, "instance.config.json")); fs.mkdirSync(path.join(ROOT, "data"), { recursive: true }); fs.symlinkSync(path.join(ROOT, "data"), path.join(NEXT, "data"));
// files are only ever replaced whole, never written into, so the trial can share the ones it does not change
const share = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const f of fs.readdirSync(a, { withFileTypes: true })) f.isDirectory() ? share(path.join(a, f.name), path.join(b, f.name)) : f.isSymbolicLink() ? fs.symlinkSync(fs.readlinkSync(path.join(a, f.name)), path.join(b, f.name)) : fs.linkSync(path.join(a, f.name), path.join(b, f.name)); }; if (fs.existsSync(path.join(ROOT, "wiktionary"))) share(path.join(ROOT, "wiktionary"), path.join(NEXT, "wiktionary"));
const stopDoor = () => { const f = path.join(NEXT, "run/door.pid"); if (fs.existsSync(f)) { try { process.kill(+fs.readFileSync(f, "utf8")); } catch { /* gone */ } fs.rmSync(f); } };
const stay = (why) => { stopDoor(); die(`NOT TAKEN: ${why}. The one in use is untouched; the trial is in next/.`); };
try {
  if (PART !== null) for (const n of Object.keys(want).filter((k) => !k.includes(".") && k !== PART && fs.existsSync(path.join(ROOT, "parts", k)))) share(path.join(ROOT, "parts", n), path.join(NEXT, "parts", n)); // the parts that stay are not fetched or copied again
  fetchParts(NEXT, ownerOf(raw.from), { had: ROOT, ref: opt("--ref"), lock: want, kept }); lend(NEXT);
  const u = new URL(config(NEXT).door); u.port = String(+u.port + 1); process.env.ELINOR_DOOR = u.origin;
  await fetchData(NEXT); await install(NEXT);
  if (!want) { const test = offer("whole.test", NEXT); if (!test) stay("no repo offers a test of the whole"); if (spawnSync(process.execPath, [test], { stdio: "inherit", env: { ...process.env, INSTANCE_ROOT: NEXT } }).status !== 0) stay("a test fails");
    // CAN EACH PART THAT MOVED BE PUT BACK ALONE? The new set is started once more with that one part as it is in use now. Said and kept (run/alone.json); it stops nothing, or she would stay on the old.
    // Its install steps are not run again: what they made stays the new set's
    const L = path.join(NEXT, "lock.json"), whole = fs.readFileSync(L), new_ = readJson(L); for (const n of Object.keys(new_).filter((k) => !k.includes(".") && lock[k] && lock[k] !== new_[k] && fs.existsSync(path.join(NEXT, "parts", k)))) {
      const d = path.join(NEXT, "parts", n), aside = path.join(NEXT, `aside-${n}`); fs.renameSync(d, aside); fs.cpSync(path.join(ROOT, "parts", n), d, { recursive: true, mode: fs.constants.COPYFILE_FICLONE }); if (!fs.existsSync(path.join(d, "instance.json"))) for (const f of ["instance.json", "instance"]) if (fs.existsSync(path.join(aside, f))) fs.cpSync(path.join(aside, f), path.join(d, f), { recursive: true });
      alone[n] = start(NEXT, ["--lock"]); fs.rmSync(d, { recursive: true }); fs.renameSync(aside, d); console.log(alone[n] ? `  ${n} can be put back alone, to ${lock[n].slice(0, 7)}` : `  NOT BACKWARD COMPATIBLE: with ${n} at ${lock[n].slice(0, 7)} the new set does not start (the lines above say where)`); }
    fs.writeFileSync(L, whole); }
  addTo(path.join(NEXT, "lock.json"), lent);
} catch (e) { stay(e.message); }
stopDoor();
const when = new Date().toISOString().slice(0, 19).replaceAll(":", ""), keep = path.join(WAS, when), now = readJson(path.join(NEXT, "lock.json")); fs.mkdirSync(keep, { recursive: true });
for (const m of MOVES) { if (fs.existsSync(path.join(ROOT, m))) fs.renameSync(path.join(ROOT, m), path.join(keep, m)); fs.renameSync(path.join(NEXT, m), path.join(ROOT, m)); } fs.rmSync(NEXT, { recursive: true }); fs.rmSync(path.join(ROOT, "run/instance.json"), { force: true }); fs.mkdirSync(path.join(ROOT, "run"), { recursive: true }); fs.writeFileSync(path.join(ROOT, "run/alone.json"), JSON.stringify(alone)); plainAgain();
const moved = Object.keys(now).filter((k) => !k.includes(".") && /^[0-9a-f]{40}$/.test(now[k]) && now[k] !== lock[k]).map((k) => `${k} ${lock[k]?.slice(0, 7) ?? "new"} → ${now[k].slice(0, 7)}`); // regex-ok: a commit's own format
console.log(`TAKEN: ${moved.join(", ") || "the same code"}. The one before is in was/${when}. Now: node parts/pharos/instance/start.mjs`);
