// core-texts.mjs: THE TEXTS HELD BESIDE THE DECLARATION, AT ONE LEVEL WITH IT (the owner, 2026-12-29: more texts at "the same level of the inviolable core", "in as many official translations as possible").
// The Declaration stays the first thing laid (ground.mjs) and is held as it always was (demands.mjs); nothing here changes it. These are held from the start too: no entry of any log is asked which they are, none is dropped
// by evidence or argument, and none stands above another. Where two pull apart, that is for whoever judges to say openly (Penelope weigh: torn), never settled here by an order.
//   coreTexts()                 -> [{ id, title, year, by, status, speaksFor, holder?, asks?, demands, reasons, editions }]. Frozen, and only from the file named here by its hash
//       status      how it stands, in plain words: in force as a treaty, adopted, signed, never adopted
//       speaksFor   what sorts of one a wrong can be done to by this text: "person", and with some "animal", "plant", "object" (a river, a mountain) or "substance" (water, air), as WordNet sorts nouns. The Declaration's is "person" alone
//       holder      where it speaks for some and not for all, the English words it names them by ("child"; "indigenous"; "subject", "patient")
//       demands     each { id: "earth-charter:15.a", text, place, is, right?, forbids? }     right: it says a right somebody has; else it asks a doing. forbids: marked by hand on the English: { thing, to, sorts }, what it
//                   wants not to be ("prevent cruelty to animals"), to whom by its own words and by their sort; thing may be a list, the text's own word first and then what plainly is one (torture is cruelty). Or { doing: true, to?, many? }, a doing forbidden by itself (many: its word has other meanings too) ("you shall not steal"; "you shall not kill", to a person)
//       reasons     the same, of places that say what is so and demand nothing
//       editions    each { language, standing, made, at, sha256, file, terms, gap?, places: how many }     standing: "original"; "official" (as binding as the original by the text's own maker); "keeper" (put out by whoever keeps the
//                   text, who does not call it official); "unofficial". made: "text", or "scan" (read off pictures by a machine, with its mistakes). at: "library", "here", or "not published" (its terms do not clearly allow
//                   it: only its hash, address and terms are given). gap: why its words cannot be used
//   coreEdition(id, language, folders?) -> { ...edition, title, places: [[place, words]] }, the best one whose file is at hand and is, byte for byte, the one named; or { gap }, and then the demand is held all the same
//   coreLanguages()             -> the languages in which some place of some text can be read, if its file is at hand
//   layCore(G)                  -> laid on the stack above the Declaration and its demands (ground.mjs)
//   FILES are looked for beside this one (lib/first/core/) and in the folders of CORE_TEXTS (separated by the system's own sign): the library, its folder of core texts, and a folder of the user's own.
import { createHash } from "node:crypto"; import { readFileSync } from "node:fs"; import path from "node:path"; import { brotliDecompressSync } from "node:zlib"; import { DEMANDS } from "./demands.mjs";
export const CORE = Object.freeze({ name: "core:texts", sha256: "df8db802c8797891b2d417bea2bc478c40b611372b5a530ff5134c1a4b5f49d5", bytes: () => brotliDecompressSync(readFileSync(new URL("./first/core-texts.json.br", import.meta.url))) });
const sha = (b) => createHash("sha256").update(b).digest("hex"), deep = (x) => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.values(x).forEach(deep); Object.freeze(x); } return x; };
let raw = null; const open = (bytes = null) => { if (!bytes && raw) return raw; const b = bytes ?? CORE.bytes(); if (sha(b) !== CORE.sha256) throw new Error("these are not the core texts as they were laid down: refused"); const t = JSON.parse(b.toString("utf8")).texts; if (!bytes) raw = t; return t; };
let held = null; export function coreTexts(bytes = null) {
  if (!bytes && held) return held; const out = deep(open(bytes).map(({ places, editions, ...t }) => { const all = places.map((p) => ({ id: `${t.id}:${p.place}`, text: t.id, ...p })); return { ...t, demands: all.filter((d) => d.is === "demand"), reasons: all.filter((d) => d.is === "reason"), editions: editions.map((e) => ({ ...e, places: Object.keys(e.places).length })) }; }));
  if (!bytes) held = out; return out;
}
/** a place's words out of its pieces: the marks a page puts in are out (a word broken at a line's end is whole again; the signs for which way a line runs), and nothing else. A hard hyphen at a line's end is a break only where the
 *  file has the word whole somewhere else */
const WAY = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu; // regex-ok: marks of the page, no letters
export function joined(pieces, whole = "") { const t = pieces.join("\n").replace(WAY, "").replace(/\u00ad\s*/gu, ""); // regex-ok: the soft hyphen and white space
  return t.replace(/([\p{L}\p{M}]+)-\s*\n\s*([\p{L}\p{M}]+)/gu, (_, a, b) => (whole.includes(a + b) ? a + b : `${a}-${b}`)).replace(/\s+/gu, " ").trim(); } // regex-ok: a hyphen at a line's end, and white space
const folders = () => (process.env.CORE_TEXTS ?? "").split(path.delimiter).filter(Boolean), read = (e, dirs) => { for (const f of [new URL(`./first/core/${e.sha256.slice(0, 16)}.txt`, import.meta.url), ...dirs.map((d) => path.join(d, e.file))]) { let b; try { b = readFileSync(f); } catch { continue; } if (sha(b) === e.sha256) return b; } return null; };
const RANK = { original: 0, official: 1, keeper: 2, unofficial: 3 }, better = (a, b) => RANK[a.standing] - RANK[b.standing] || (a.made === "scan") - (b.made === "scan") || Object.keys(b.places).length - Object.keys(a.places).length || (a.sha256 < b.sha256 ? -1 : 1);
export function coreEdition(id, language, dirs = folders()) {
  const T = open().find((t) => t.id === id); if (!T) throw new Error(`no such text: ${id}`); const E = T.editions.filter((e) => e.language === language).sort(better); if (!E.length) return { gap: "no_edition_in_this_language" }; const can = E.filter((e) => Object.keys(e.places).length); if (!can.length) return { gap: E[0].gap ?? "none of its places could be told apart" };
  for (const e of can) { const b = read(e, dirs); if (!b) continue; const c = [...b.toString("utf8")], whole = b.toString("utf8"); return deep({ ...e, title: T.title, text: id, places: T.places.filter((p) => e.places[p.place]).map((p) => [p.place, joined(e.places[p.place].map(([a, z]) => c.slice(a, z).join("")), whole)]) }); }
  return { gap: "its_file_is_not_here", sha256: can[0].sha256, url: can[0].terms.credit?.url ?? null };
}
let langs = null; export const coreLanguages = () => (langs ??= Object.freeze([...new Set(open().flatMap((t) => t.editions.filter((e) => Object.keys(e.places).length).map((e) => e.language)))].sort()));
export const layCore = (G) => { G.open(DEMANDS.name); coreTexts(); return G.lay(CORE.name, CORE.bytes(), { on: DEMANDS.name, texts: coreTexts().map((t) => t.id) }); };
