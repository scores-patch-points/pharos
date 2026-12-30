// terms.mjs: WHAT AN ENTRY IS BOUND BY, CARRIED DOWN (the owner, 2026-12-29: non-commercial things may be published "as long as we have different modes that include it or don't include it";
// "we need all of the downstream to be impacted by it"; "there needs to be like hash linking all the way"; and, of what we go and fetch, "at the very least, as much of the byline publishing
// information as possible").
//   A TERM is what a source asks of whoever uses it, said once where the source enters the log:
//     { what, licence, readFrom?, sha256?, credit?: { by?, publisher?, date?, url?, title? } }
//       what       the thing, in plain words ("codec learned from UD_Hebrew-HTB", "tables/nc/long-endings.json", a page's address)
//       licence    its licence as its own files or page give it ("CC BY-SA 4.0"); null or "unread" when nobody here has read one
//       readFrom   where that licence was read (its LICENSE file, the page's footer, a registry)
//       sha256     the hash of the very bytes used, so the link is to those bytes and not to a name
//       credit     who is owed a credit and how to find the thing again: as much of the byline and publishing information as the source gives
//   An entry says its terms in `body.terms` (a list). AN ENTRY IS BOUND BY ITS OWN TERMS AND BY THE TERMS OF EVERYTHING IT RESTS ON (`of`), however far down: a reading made with a table is bound by
//   the table's terms, and so are the clauses cut from it and the beliefs held on them. Nobody downstream copies anything: it is worked out from the log each time it is asked, going through the
//   entries once in the order they were written. Each carried term names the entry that first said it (`at`), and entries name what they rest on by hash, so the chain from a belief down to the
//   bytes of a source can be walked.
//   mode()                  "noncommercial" (the default everywhere: nothing here is sold) or "commercial"; env PHAROS_MODE, one for a whole instance; any other word is refused
//   allows(licence)         "open" (public domain, CC0, CC BY, CC BY-SA, OGL), "noncommercial" (CC BY-NC…), "refused" (no changes allowed), "unread" (none, or one nobody here can place)
//   bound(entries)          -> Map(id -> [term + at])           every entry that is bound by anything, with every term it is bound by, its own and those carried down
//   usable(entries, mode)   -> the entries a part may use: in non-commercial mode all but those bound by a refusing term; in commercial mode only those all of whose terms are open
//   credits(entries, id)    -> [{ what, licence, credit, sha256, at }]   whom an entry owes a credit to, each source once: what an answer made of it has to be able to say
//   A RETRACTED entry binds nothing. An entry that says nothing is bound by nothing ITS WRITER KNEW OF: this is a record for honest use, only as good as what the writers say, not a lock.
//   `body.noncommercial` (the first form of this, 2026-12-29) is still read, as terms.
export const MODES = Object.freeze(["noncommercial", "commercial"]);
export function mode(env = process.env) { const m = env.PHAROS_MODE || "noncommercial"; if (!MODES.includes(m)) throw new Error(`PHAROS_MODE is "${m}": it is "noncommercial" (the default) or "commercial"`); return m; }
const tag = (l) => String(l ?? "").trim();
/** allows(licence): what a licence tag allows, by its leading words; a note after the tag ("… (learned partly from …)") is ignored */
export function allows(licence) { const l = tag(licence); if (!l || l.toLowerCase() === "unread") return "unread";
  if (l.startsWith("CC BY-NC-ND") || l.startsWith("CC BY-ND")) return "refused"; if (l.startsWith("CC BY-NC")) return "noncommercial";
  if (l.startsWith("CC0") || l.startsWith("CC BY") || l.startsWith("OGL") || l.startsWith("PD") || l.toLowerCase().startsWith("public domain")) return "open"; return "unread"; }
const own = (e) => { const b = e?.body ?? {}, list = Array.isArray(b.terms) ? b.terms : b.noncommercial === true ? [{ what: "said by the entry", licence: null }] : Array.isArray(b.noncommercial) ? b.noncommercial : []; return list.filter((x) => x && typeof x === "object" && x.what); };
const keyOf = (x) => `${x.what}\t${tag(x.licence)}\t${x.sha256 ?? ""}`;
export function bound(entries, { takenBack = null } = {}) {
  const B = new Map(), gone = takenBack ?? new Set();
  for (const e of entries) { if (gone.has(e.id)) continue; const why = new Map(); for (const x of own(e)) why.set(keyOf(x), { ...x, licence: x.licence ?? null, at: e.id });
    for (const id of e.of ?? []) for (const x of B.get(id) ?? []) { const k = keyOf(x); if (!why.has(k)) why.set(k, x); }
    if (why.size) B.set(e.id, [...why.values()]); }
  return B;
}
const OK = Object.freeze({ noncommercial: ["open", "noncommercial", "unread"], commercial: ["open"] });
export function usable(entries, m = mode(), opts = {}) { if (!MODES.includes(m)) throw new Error(`no such mode: ${m}`); const B = bound(entries, opts); return entries.filter((e) => (B.get(e.id) ?? []).every((x) => OK[m].includes(allows(x.licence)))); }
export function credits(entries, id, opts = {}) { return (bound(entries, opts).get(id) ?? []).map(({ what, licence, credit = null, sha256 = null, readFrom = null, at }) => ({ what, licence, credit, sha256, readFrom, at })); }
/** tainted(entries): the first name of this (2026-12-29): every entry bound by a term that is not open. Kept for the parts that ask by that name. */
export function tainted(entries, opts = {}) { const out = new Map(); for (const [id, T] of bound(entries, opts)) { const hard = T.filter((x) => allows(x.licence) !== "open"); if (hard.length) out.set(id, hard); } return out; }
