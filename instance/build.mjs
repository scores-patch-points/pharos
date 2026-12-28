// build.mjs — what making and updating an instance share: which repos there are, fetching them, their data, their install steps. No repo is named here.
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import zlib from "node:zlib"; import { spawn, spawnSync } from "node:child_process"; import { pipeline } from "node:stream/promises"; import { fileURLToPath } from "node:url";
import { parts, config, envOf, byNeed, readJson } from "./place.mjs";
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 }); return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
const git = (...a) => { const r = run("git", a); if (!r.ok) throw new Error(`git ${a.join(" ")}: ${r.err.split("\n").at(-1)}`); return r.out; };
/** an owner, from its name or its address */
export const ownerOf = (from) => String(from).split("/").filter(Boolean).at(-1);
/** the repos of an owner that declare a step, with the branch to take from each */
export function found(owner, ref = null) {
  const list = run("gh", ["repo", "list", owner, "--no-archived", "--limit", "300", "--json", "name,defaultBranchRef"]); if (!list.ok) throw new Error(`the repos of ${owner} could not be listed: ${list.err}`);
  const holds = (name, at) => { const r = run("gh", ["api", `repos/${owner}/${name}/contents/instance.json?ref=${at}`, "--jq", ".name"]); if (!r.ok && !r.err.includes("404")) throw new Error(`${name} could not be asked (is the network up?): ${r.err.split("\n")[0]}`); return r.ok; };
  return JSON.parse(list.out).filter((r) => r.defaultBranchRef?.name).flatMap((r) => (ref && holds(r.name, ref) ? [{ name: r.name, at: ref }] : holds(r.name, r.defaultBranchRef.name) ? [{ name: r.name, at: r.defaultBranchRef.name }] : [])).sort((x, y) => (x.name < y.name ? -1 : 1));
}
/** each comes without its history. `had`: an instance already here, so only what differs is sent for. `lock`: take those commits and no other. `kept`: { part: folder }, a checkout that holds the commit asked for, should origin not give it */
export function fetchParts(root, owner, { ref = null, had = null, lock = null, kept = {} } = {}) {
  const want = lock ? Object.keys(lock).filter((k) => !k.includes(".") && /^[0-9a-f]{40}$/.test(lock[k]) && fs.existsSync(path.join(had, "parts", k))).map((name) => ({ name, at: lock[name] })) /* regex-ok: a commit's own format */ : found(owner, ref);
  if (!want.length) throw new Error(`no repo of ${owner} holds instance.json`);
  for (const { name, at } of want) { const d = path.join(root, "parts", name), old = had && path.join(had, "parts", name), here = old && fs.existsSync(path.join(old, ".git"));
    if (fs.existsSync(d)) { console.log(`  ${name} is here already`); continue; }
    const tmp = `${d}.coming`; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true }); git("init", "-q", tmp); git("-C", tmp, "remote", "add", "origin", `https://github.com/${owner}/${name}.git`);
    if (here) git("-C", tmp, "fetch", "-q", "--depth", "1", `file://${old}`, "+HEAD:refs/had/before"); // kept under a name, or git does not say it has it and is sent the whole again
    const creds = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
    try { git("-C", tmp, ...creds, "fetch", "-q", "--depth", "1", "origin", at); } catch (e) { if (!(here && lock)) throw new Error(`${name} could not be fetched (is the network up?): ${e.message.split(": ").at(-1)}`); git("-C", tmp, "fetch", "-q", "--depth", "1", `file://${kept[name] ?? old}`, at); }
    git("-C", tmp, "checkout", "-q", "--detach", "FETCH_HEAD"); fs.renameSync(tmp, d); console.log(`  ${name} at ${git("-C", d, "rev-parse", "HEAD").slice(0, 7)}`); }
}
const sum = async (p) => { const h = crypto.createHash("sha256"); for await (const c of fs.createReadStream(p)) h.update(c); return h.digest("hex"); };
/** the data the parts declare: each file from its release, checked against its sum, unpacked once. What is already here is not fetched again. A file that `replaces` others is unpacked after the rest */
export async function fetchData(root) {
  const DATA = path.join(root, "data"), DONE = path.join(DATA, "fetched.json"), files = parts(root).flatMap((p) => p.data ?? []).sort((a, b) => !!a.replaces - !!b.replaces), done = readJson(DONE, {});
  const get = (f, dir) => new Promise((k, no) => { let e = ""; const c = spawn("gh", ["release", "download", f.tag, "-R", f.repo, "-p", f.file, "-D", dir, "--clobber"]); c.stderr.on("data", (x) => (e += x)); c.on("close", (n) => (n ? no(new Error(`${f.file} from ${f.repo}: ${e.trim()}`)) : k())); });
  const tmp = path.join(DATA, "coming"); fs.mkdirSync(tmp, { recursive: true }); /* `unless`: a starting point only; once the folder has its own, it is never put back over it */
  const todo = files.filter((f) => done[f.file] !== f.sha256 && !(f.unless && fs.existsSync(path.join(DATA, f.to, f.unless))));
  await Promise.all(todo.map(async (f) => { const p = path.join(tmp, f.file); if (!(fs.existsSync(p) && (await sum(p)) === f.sha256)) await get(f, tmp); const s = await sum(p); if (s !== f.sha256) throw new Error(`${f.file} is not the file it is named as (${s.slice(0, 12)})`); }));
  const order = {}; await Promise.all(todo.map(async (f) => { const before = order[f.to]; let free; order[f.to] = new Promise((k) => (free = k)); await before; /* two files for one folder go in the order they are named */
    const to = path.join(DATA, f.to), p = path.join(tmp, f.file); fs.mkdirSync(to, { recursive: true }); const t = spawn("tar", ["xf", "-", "-C", to], { stdio: ["pipe", "inherit", "inherit"] }), end = new Promise((k, no) => t.on("close", (n) => (n ? no(new Error(`${f.file} did not unpack`)) : k())));
    await pipeline(fs.createReadStream(p), f.file.endsWith(".zst") ? zlib.createZstdDecompress() : zlib.createGunzip(), t.stdin); await end; for (const r of f.replaces ?? []) fs.rmSync(path.join(to, r), { force: true }); done[f.file] = f.sha256; fs.writeFileSync(DONE, JSON.stringify(done, null, 1)); fs.rmSync(p); console.log(`  ${f.file} → ${path.relative(root, to)}`); free(); }));
  fs.rmSync(tmp, { recursive: true });
}
/** each part's own install steps, each when what it needs is made; then one start of the instance, which writes the lock */
export async function install(root) {
  const cfg = config(root), env = { ...process.env, ...envOf(root, cfg), INSTANCE_ROOT: root, INSTANCE_CONFIG_JSON: JSON.stringify(cfg) };
  const steps = parts(root).flatMap((p) => (p.install ?? []).map((s) => ({ ...s, part: p })));
  const bad = await byNeed(steps, (s) => new Promise((k) => spawn(process.execPath, ["--max-old-space-size=8000", path.join(s.part.dir, s.run)], { cwd: s.part.dir, env, stdio: "inherit" }).on("close", (n) => k(n === 0))));
  if (bad.length) throw new Error(`these steps did not finish: ${bad.join(", ")}`);
  if (!start(root, ["--lock"])) throw new Error("it does not start whole");
}
/** the instance's own start.mjs (the one in the repo of it that holds the log library), else the one beside this file */
export function start(root, args = []) {
  const at = parts(root).map((p) => path.join(p.dir, "instance/start.mjs")).find((f) => fs.existsSync(f) && fs.existsSync(path.join(path.dirname(f), "tenders.mjs"))) ?? fileURLToPath(new URL("./start.mjs", import.meta.url));
  return spawnSync(process.execPath, ["--max-old-space-size=8000", at, ...args], { stdio: "inherit", env: { ...process.env, INSTANCE_ROOT: root } }).status === 0;
}
