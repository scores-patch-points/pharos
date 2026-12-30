// demands.mjs: WHAT IS DEMANDED OF WHOEVER STANDS ON THE FIRST THING LAID, held from the start and not to be argued away (the owner, 2026-12-29: she holds the Declaration's demands as her own,
// every one of them; she may question how one is read or how two are weighed, on the record; none is dropped because of evidence, or because someone argued well; to change one is for the owner,
// openly).
//   firstDemands() -> { demands, reasons, relations, text }      each { id, place, article, is, spans, words }. Frozen. It is read from the file beside the first text, and only if both are, letter for
//                     letter, the ones named here: NO ENTRY OF ANY LOG IS LOOKED AT, so nothing said, retracted or believed can add, change or remove one
//   firstEditions(language) -> the Declaration in that language, as the library holds it: [{ language, file, sha256, title, articles: [[heading, paragraph, ...] x 30] }], [] where it holds none. Frozen, and only from
//                     the file named here. The demands are the same whatever the language; this is what they are called in it (Penelope organs/demands.mjs learns them from it)
//   editionLanguages() -> the languages it is held in
//   layDemands(G)  -> laid on the stack as "demands:udhr", locked like everything there by what lies under it (ground.mjs)
//   A demand is not a fact and does not say that things are so. What to do about one is for whoever judges (Penelope); this only says what they are.
import { createHash } from "node:crypto"; import { readFileSync } from "node:fs"; import { brotliDecompressSync } from "node:zlib"; import { FIRST } from "./ground.mjs";
export const DEMANDS = Object.freeze({ name: "demands:udhr", sha256: "c0ea17f2687a5e622f9bcc8502d368bd493e0d36a6df380860d16f95eaaf17e6", bytes: () => readFileSync(new URL("./first/udhr-demands.json", import.meta.url)) });
const sha = (b) => createHash("sha256").update(b).digest("hex"), deep = (x) => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.values(x).forEach(deep); Object.freeze(x); } return x; };
/** openDemands(bytes, text): refused unless both are the ones named here */
export function openDemands(bytes, text) {
  if (sha(text) !== FIRST.sha256) throw new Error("the first text is not the Declaration: refused"); if (sha(bytes) !== DEMANDS.sha256) throw new Error("these are not the Declaration's demands as they were laid down: refused");
  const D = JSON.parse(bytes.toString("utf8")), t = text.toString("utf8"), words = (s) => ["subject", "relation", "object"].flatMap((k) => (s.spans[k] ?? []).map(([a, b]) => [a, t.slice(a, b)])).sort((x, y) => x[0] - y[0]).map(([, w]) => w.replace(/\s+/g, " ").trim()).join(" "), all = D.statements.map((s) => ({ ...s, words: words(s) })); // regex-ok: white space
  return deep({ demands: all.filter((s) => s.is === "demand"), reasons: all.filter((s) => s.is === "reason"), relations: D.relations, text: t });
}
let held; export const firstDemands = () => (held ??= openDemands(DEMANDS.bytes(), FIRST.bytes()));
export const layDemands = (G) => { firstDemands(); return G.lay(DEMANDS.name, DEMANDS.bytes(), { of: FIRST.name, count: firstDemands().demands.length }); };
/** the editions, opened once and kept packed: a language's are taken out when it is spoken (scripts/build-first-editions.mjs) */
export const EDITIONS = Object.freeze({ name: "editions:udhr", sha256: "37d479c69a92f6dd72257210449908c29ac5653de1b16c60753c92817dcf751e", bytes: () => brotliDecompressSync(readFileSync(new URL("./first/udhr-editions.json.br", import.meta.url))) });
/** every language it is held in */
let inAll = null; export const editionLanguages = () => inAll ??= Object.freeze([...new Set(JSON.parse(EDITIONS.bytes().toString("utf8")).editions.map((e) => e.language))].sort());
const spoken = new Map(); export function firstEditions(language, bytes = null) {
  if (!bytes && spoken.has(language)) return spoken.get(language); const b = bytes ?? EDITIONS.bytes(); if (sha(b) !== EDITIONS.sha256) throw new Error("these are not the editions of the Declaration as they were laid down: refused");
  const E = deep(JSON.parse(b.toString("utf8")).editions.filter((e) => e.language === language)); if (!bytes) spoken.set(language, E); return E;
}
