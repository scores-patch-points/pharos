// primitives.mjs — the five primitives everything else is built from.
//
// These are the ONLY operations the log needs. Everything else — organs,
// instruments, parameters, recipes — is a composition of these five,
// typed by the 27 cells and folded over the log.
//
//   make      create an entry from (cell, kind, addr, body, of)
//   merge     fold entries by address: dedup, retract, collapse to heads
//   cut       remove entries matching a predicate (or split a set)
//   followOf  traverse the `of` links of an entry through an entry set
//   count     count entries matching a predicate
//
// Pure functions. No IO, no log, no state. The log is the medium;
// these are the operations on it.

/** make(cell, kind, addr, body, of = []) -> entry. Creates an entry object.
 *  Does not write to any log. The caller decides whether to weave it. */
export function make(cell, kind, addr, body, of = []) {
  if (typeof cell !== 'string' || !cell) throw new TypeError('make: cell required');
  if (typeof kind !== 'string' || !kind) throw new TypeError('make: kind required');
  if (typeof addr !== 'string' || !addr) throw new TypeError('make: addr required');
  return { v: 1, cell, kind, addr, body: body ?? null, of: [...of].sort(), basis: {}, seen: [], by: null, at: null };
}

/** merge(entries) -> entry[]. Fold entries by address: dedup by id, apply
 *  retraction (a retract entry removes its `of` targets), collapse to heads.
 *  Returns the live entries in causal order. */
export function merge(entries) {
  if (!Array.isArray(entries)) return [];
  const byId = new Map();
  for (const e of entries) if (e && e.id) byId.set(e.id, e);
  const all = [...byId.values()];
  // retracted set
  const retracted = new Set();
  // scan in pos order (or insertion order if no pos)
  const sorted = all.slice().sort((a, b) => (a._pos ?? 0) - (b._pos ?? 0));
  for (const e of sorted) {
    if (e.kind === 'retract' && Array.isArray(e.of)) {
      for (const id of e.of) retracted.add(id);
    }
  }
  // live entries: not retracted, not retract entries themselves (unless all)
  const live = all.filter(e => !retracted.has(e.id) && e.kind !== 'retract');
  // dedup by (addr, cell, kind) — keep last by pos
  const bySlot = new Map();
  for (const e of live) {
    const key = `${e.addr}\u0000${e.cell}\u0000${e.kind}`;
    const prev = bySlot.get(key);
    if (!prev || (e._pos ?? 0) >= (prev._pos ?? 0)) bySlot.set(key, e);
  }
  return [...bySlot.values()];
}

/** cut(entries, predicate) -> { kept, removed }. Splits entries by predicate.
 *  predicate(entry) -> boolean. kept = entries where predicate is false (survivors),
 *  removed = entries where predicate is true (cut out). */
export function cut(entries, predicate) {
  if (!Array.isArray(entries)) return { kept: [], removed: [] };
  const kept = [], removed = [];
  for (const e of entries) {
    if (predicate(e)) removed.push(e);
    else kept.push(e);
  }
  return { kept, removed };
}

/** followOf(entry, entries) -> entry[]. Traverse the `of` links of an entry
 *  through an entry set. Returns all entries reachable via `of` (transitive). */
export function followOf(entry, entries) {
  if (!entry || !Array.isArray(entries)) return [];
  const byId = new Map(entries.map(e => [e.id, e]));
  const result = [];
  const seen = new Set();
  const stack = [...(entry.of || [])];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const e = byId.get(id);
    if (e) {
      result.push(e);
      for (const oid of (e.of || [])) if (!seen.has(oid)) stack.push(oid);
    }
  }
  return result;
}

/** count(entries, predicate) -> number. Count entries matching predicate.
 *  predicate defaults to () => true (count all). */
export function count(entries, predicate = () => true) {
  if (!Array.isArray(entries)) return 0;
  let n = 0;
  for (const e of entries) if (predicate(e)) n++;
  return n;
}

export default { make, merge, cut, followOf, count };
