// commons.mjs — THE LOG GOVERNED AS A COMMONS. Handle: Ostrom — Governing the Commons (1990): who may appropriate is bounded, the rules are made by those
// they bind, participants monitor each other, sanctions are graduated, and disputes have a cheap door. (Owner, 2026-12-02: "get ostrom in here to enforce the
// collective governance of the pharos".) By our reading: a log is not Ostrom's common-pool resource; the five principles are borrowed, not proven to transfer.
//
// NOTHING HERE IS A CONFIGURATION OVER THE LOG. Every rule, assent, objection, violation, contest and ruling is an entry in it. A log with no proposal is
// untouched (no `commons.on` marker, no read, no cost). Pure judging; pharos.mjs does the writing. No writer name and no number is typed in here:
//   rule body: { name, may: { <writer>: [domains] }, ladder?: ["warn"|"refuse", ...] }   — the participants choose both. No ladder: a violation is only witnessed.
//   IN FORCE when every writer it binds (the keys of `may`) has proposed or assented and none of them has a live objection. The latest adopted of a name wins.
//   A write is judged against every rule in force: a writer outside the boundary; a cell outside the writer's domains; (the bulk path's own holes) a kind
//   written at a cell it was not declared at; a second frame.
//   SANCTION: ladder[n], n = this writer's earlier standing violations of the same rule (the last rung repeats). A contested violation does not count until
//   another bound writer upholds it.
import { cellById } from './cells.mjs';

export const KINDS = Object.freeze({ 'commons.rule': 'DEF·Figure', 'commons.assent': 'EVA·Figure', 'commons.object': 'EVA·Figure', 'commons.violation': 'EVA·Figure', 'commons.contest': 'EVA·Figure', 'commons.uphold': 'EVA·Figure' });
const PROTOCOL = new Set(['kind', 'holon', 'retract']);
export const baseOf = (by) => { const s = String(by ?? ''), i = s.indexOf('.'); return i < 0 ? s : s.slice(0, i); };
const targets = (e) => e.body?.about ?? e.of?.[0];

export function inForce(live) {
  const rules = live.filter((e) => e.kind === 'commons.rule' && e.body?.name && e.body?.may), says = (kind, id) => new Set(live.filter((e) => e.kind === kind && targets(e) === id).map((e) => baseOf(e.by)));
  const adopted = new Map();
  for (const r of rules) { const bound = Object.keys(r.body.may), yes = says('commons.assent', r.id), no = says('commons.object', r.id); yes.add(baseOf(r.by));
    const before = adopted.get(r.body.name); if (before) bound.push(...Object.keys(before.body.may)); // a rule in force is replaced only with the assent of everyone it already binds
    if (bound.every((w) => yes.has(w) && !no.has(w))) adopted.set(r.body.name, r); }
  return [...adopted.values()];
}

export function standing(live, rule, offender) { // earlier violations of this rule by this writer that count
  const bound = new Set(Object.keys(rule.body.may));
  return live.filter((v) => v.kind === 'commons.violation' && v.body?.rule === rule.body.name && v.body?.offender === offender).filter((v) => {
    const contested = live.some((c) => c.kind === 'commons.contest' && targets(c) === v.id);
    return !contested || live.some((u) => u.kind === 'commons.uphold' && targets(u) === v.id && bound.has(baseOf(u.by)) && baseOf(u.by) !== offender); }).length;
}

// Taking back is judged as the act it undoes: one's own entry, always; another's only by a writer the rule lets write there. The commons' own entries (a rule,
// an assent, a violation) are taken back by whoever wrote them and nobody else, whatever the ladder says: otherwise one writer could end a rule alone, quietly.
function takingBack(e, rules, byId, live) {
  const who = baseOf(e.by), out = [];
  for (const id of e.of ?? []) { const t = byId.get(id); if (!t || baseOf(t.by) === who) continue;
    const own = Boolean(KINDS[t.kind]) || t.kind === 'retract';
    for (const r of rules) { if (!own && r.body.may[who]?.includes(cellById(t.cell)?.domain)) continue;
      const ladder = r.body.ladder ?? [], n = standing(live, r, who);
      out.push({ rule: r.body.name, ruleId: r.id, offender: who, why: `${who} may not take back ${baseOf(t.by)}'s ${t.kind}`, cell: e.cell, kind: e.kind, addr: e.addr, action: own ? 'refuse' : ladder.length ? ladder[Math.min(n, ladder.length - 1)] : 'witness' }); } }
  return out;
}

/** judge(live entries, entries about to be written) -> [{ rule, offender, why, cell, kind, addr, action }] */
export function judge(live, fresh) {
  const rules = inForce(live); if (!rules.length) return [];
  const declared = new Map(live.filter((e) => e.kind === 'kind' && e.body?.name).map((e) => [e.body.name, e.body.cell]));
  let framed = live.some((e) => e.kind === 'frame'); const out = [], extra = new Map(), byId = new Map(live.map((e) => [e.id, e]));
  for (const e of fresh) {
    if (e.kind === 'retract') { out.push(...takingBack(e, rules, byId, live)); continue; }
    if (KINDS[e.kind] || PROTOCOL.has(e.kind)) continue;
    for (const r of rules) {
      const who = baseOf(e.by), may = r.body.may[who], dom = cellById(e.cell)?.domain; let why = null;
      if (e.kind === 'frame') { if (framed) why = 'a second frame: `frame` is the log\'s own word'; }
      else if (!may) why = `${who} is outside the boundary of rule ${r.body.name}`;
      else if (!may.includes(dom)) why = `${who} may write ${may.join(' and ') || 'nothing'}; ${e.cell} is ${dom}`;
      else if (declared.has(e.kind) && declared.get(e.kind) !== e.cell) why = `kind ${e.kind} is declared at ${declared.get(e.kind)}, written at ${e.cell}`;
      if (!why) continue;
      const key = `${r.body.name}|${who}`, n = standing(live, r, who) + (extra.get(key) ?? 0), ladder = r.body.ladder ?? [];
      extra.set(key, (extra.get(key) ?? 0) + 1);
      out.push({ rule: r.body.name, ruleId: r.id, offender: who, why, cell: e.cell, kind: e.kind, addr: e.addr, action: ladder.length ? ladder[Math.min(n, ladder.length - 1)] : 'witness' });
    }
    if (e.kind === 'frame') framed = true;
  }
  return out;
}
