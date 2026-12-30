// place.mjs — where an instance is, and what its repos declare. An instance is one folder (ROOT); its repos are under parts/, each saying in its own instance.json what it
// brings. Nothing here names a repo: they are read off the folder, in name order.
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url";
export const ROOT = path.resolve(process.env.INSTANCE_ROOT ?? process.cwd());
export const RUN = path.join(ROOT, "run");
const full = (v, root) => (typeof v === "string" ? (v.startsWith("~/") ? path.join(process.env.HOME, v.slice(2)) : v.startsWith("./") ? path.join(root, v.slice(2)) : v) : Array.isArray(v) ? v.map((x) => full(x, root)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, full(x, root)])) : v);
export const readJson = (f, or) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { if (or !== undefined && e.code === "ENOENT") return or; throw e; } };
/** the repos of the instance at `root` that declare a step: [{ name, dir, ...instance.json }] */
export function parts(root = ROOT) {
  const at = path.join(root, "parts"); if (!fs.existsSync(at)) return [];
  return fs.readdirSync(at).sort().filter((n) => fs.existsSync(path.join(at, n, "instance.json"))).map((n) => ({ ...readJson(path.join(at, n, "instance.json")), name: n, dir: path.join(at, n) }));
}
/** the instance's settings: its parts' defaults under what instance.config.json says */
export function config(root = ROOT) {
  const set = readJson(process.env.INSTANCE_CONFIG ?? path.join(root, "instance.config.json"), {}), c = full(Object.assign({}, ...parts(root).map((p) => p.config ?? {}), set), root);
  if (process.env.ELINOR_DOOR) c.door = process.env.ELINOR_DOOR; // a trial, or a second instance on one machine, answers on its own port
  return c;
}
/** what every step is handed: each part's `env`, with {here} its own folder, {root} the instance, {config:key} a setting (a.b reaches in). A name whose setting or file is not there is left out */
export function envOf(root = ROOT, cfg = config(root)) {
  const out = {};
  for (const p of parts(root)) for (const [k, v] of Object.entries(p.env ?? {})) {
    let gone = false;
    const s = String(v).replace(/\{(here|root|config:([\w.]+))\}/g, (_, what, key) => { if (what === "here") return p.dir; if (what === "root") return root; const x = key.split(".").reduce((o, k2) => o?.[k2], cfg); if (x === undefined) gone = true; return x; }); // regex-ok: a placeholder of this file's own format
    if (!gone) out[k] = s.startsWith("file://") ? pathToFileURL(s.slice(7)).href : s; // regex-ok: an address's own scheme
  }
  return out;
}
/** the file a part offers for a role, or null. Two parts offering one role is a fault and says so */
export function offer(role, root = ROOT) {
  const got = parts(root).filter((p) => p.offers?.[role]); if (got.length > 1) throw new Error(`refused: ${got.map((p) => p.name).join(" and ")} both offer "${role}"`);
  return got.length ? path.join(got[0].dir, got[0].offers[role]) : null;
}
/** run `steps` (each { needs, after, makes, ... }) as soon as what each needs has been made, together where they can; nobody sets an order. → the names of those that failed.
 *  `after`: waited for while a step here may still make it, and gone without where none does (a part put back to a version that made no such thing stops nobody); that step then says itself what it went without */
export async function byNeed(steps, run, made = new Set()) {
  const waiting = [...steps], going = new Set(), bad = [], can = new Set(steps.flatMap((s) => s.makes ?? []));
  await new Promise((done) => {
    const look = () => {
      for (const s of [...waiting]) if ((s.needs ?? []).every((n) => made.has(n)) && (s.after ?? []).every((n) => made.has(n) || ![...waiting, ...going].some((o) => o !== s && o.makes?.includes(n)))) { waiting.splice(waiting.indexOf(s), 1); going.add(s); run(s).then((ok) => { going.delete(s); if (ok) for (const m of s.makes ?? []) made.add(m); else bad.push(s.name); look(); }, (e) => { going.delete(s); console.error(String(e?.message ?? e)); bad.push(s.name); look(); }); }
      if (!going.size) { for (const s of waiting) bad.push(`${s.name} (needs ${[...(s.needs ?? []), ...(s.after ?? [])].filter((n) => !made.has(n)).join(", ")}${(s.needs ?? []).some((n) => !can.has(n) && !made.has(n)) ? ", which nothing makes" : ""})`); done(); }
    };
    look();
  });
  return bad;
}
