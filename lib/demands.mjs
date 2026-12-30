// demands.mjs: WHAT IS DEMANDED OF WHOEVER STANDS ON THE FIRST THING LAID, held from the start and not to be argued away (the owner, 2026-12-29: she holds the Declaration's demands as her own,
// every one of them; she may question how one is read or how two are weighed, on the record; none is dropped because of evidence, or because someone argued well; to change one is for the owner,
// openly).
//   firstDemands() -> { demands, reasons, relations, text }      each { id, place, article, is, spans, words }. Frozen. It is read from the file beside the first text, and only if both are, letter for
//                     letter, the ones named here: NO ENTRY OF ANY LOG IS LOOKED AT, so nothing said, retracted or believed can add, change or remove one
//   layDemands(G)  -> laid on the stack as "demands:udhr", locked like everything there by what lies under it (ground.mjs)
//   A demand is not a fact and does not say that things are so. What to do about one is for whoever judges (Penelope); this only says what they are.
import { createHash } from "node:crypto"; import { readFileSync } from "node:fs"; import { FIRST } from "./ground.mjs";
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
