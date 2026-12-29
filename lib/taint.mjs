// taint.mjs: THE FRUIT OF THE POISON TREE (the owner, 2026-12-29: non-commercial things may be published "as long as we have different modes that include it or don't include it"; and "we need all
// of the downstream to be impacted by it through the poison tree. That's what the mode is for").
//   An entry is NON-COMMERCIAL when its own body says so (`body.noncommercial`: a list of what it rests on, each { what, licence }, or true), OR WHEN IT RESTS ON ONE THAT IS: any entry in its
//   `of`, and so on down. A reading made with a non-commercial table taints the clauses cut from it, the ties made of them and the beliefs held on them. Nobody downstream has to copy a label:
//   it is worked out from the log each time it is asked, by going through the entries once in the order they were written (an entry rests only on entries before it).
//   mode()                      "noncommercial" (the default everywhere: nothing here is sold) or "commercial"; env PHAROS_MODE, and any other word is refused. One mode for a whole instance.
//   tainted(entries)            -> Map(id -> [{ what, licence, at }])   every non-commercial entry with the reasons it carries, its own and those it inherits (`at`: the entry that first said it)
//   usable(entries, mode)       -> the entries a part may use in that mode: all of them when non-commercial; when commercial, only those that are not tainted
//   A RETRACTED entry taints nothing (what rested on it rested on something taken back; pharos takenBack). An entry that says nothing rests on nothing non-commercial THAT ITS WRITER KNEW OF:
//   the taint is only as good as what the writers say. It is a label for honest use, not a lock.
export const MODES = Object.freeze(["noncommercial", "commercial"]);
export function mode(env = process.env) { const m = env.PHAROS_MODE || "noncommercial"; if (!MODES.includes(m)) throw new Error(`PHAROS_MODE is "${m}": it is "noncommercial" (the default) or "commercial"`); return m; }
const own = (e) => { const n = e?.body?.noncommercial; return n === true ? [{ what: "said by the entry", licence: null }] : Array.isArray(n) ? n.filter((x) => x && typeof x === "object") : []; };
export function tainted(entries, { takenBack = null } = {}) {
  const T = new Map(), gone = takenBack ?? new Set();
  for (const e of entries) { if (gone.has(e.id)) continue; const why = new Map(); for (const x of own(e)) why.set(`${x.what}\t${x.licence ?? ""}`, { what: x.what, licence: x.licence ?? null, at: e.id });
    for (const id of e.of ?? []) for (const x of T.get(id) ?? []) { const k = `${x.what}\t${x.licence ?? ""}`; if (!why.has(k)) why.set(k, x); }
    if (why.size) T.set(e.id, [...why.values()]); }
  return T;
}
export function usable(entries, m = mode(), opts = {}) { if (!MODES.includes(m)) throw new Error(`no such mode: ${m}`); if (m === "noncommercial") return entries; const T = tainted(entries, opts); return entries.filter((e) => !T.has(e.id)); }
