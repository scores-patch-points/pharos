// writers: WHO MAY WRITE WHICH PHASEPOST. A phasepost is a cell (operator x grain, lib/cells.mjs). The rule, from the owner (2026-11-29 — THE RULE,
// docs/CUBE-LEDGER.md): the cube's three domains are three owners. khora writes Existence (NUL SIG INS), janus Structure (SEG CON SYN), penelope Interpretation
// (DEF EVA REC); every repo may READ every cell. The protocol's own kinds (frame, kind, holon, retract) are exempt: declaring the vocabulary of what you write is
// pharos law, not an interpretation of a text. Node built-ins only. The policy is DATA passed in (each repo declares its own domain when it runs
// tools/domain-ledger.mjs); this table is the owner rule stated once against the nine operators, superseding the 2026-11-19 "observing is not defining"
// proposal (docs/PROPOSAL-WRITER-PHASEPOSTS.md). The sibling names are unquoted keys, so pharos stays ignorant of its satellites (tools/ignorance.mjs).
import { cellById } from './cells.mjs';

export const PROTOCOL_KINDS = Object.freeze(['frame', 'kind', 'holon', 'retract']);
export const NEXUS_POLICY = Object.freeze({
  khora: Object.freeze(['Existence']),
  janus: Object.freeze(['Structure']),
  penelope: Object.freeze(['Interpretation']),
});
/** the writer's base name: "janus.gate" and "janus" are the same repo (everything before the first dot) */
export const baseOf = (by) => { const s = String(by ?? ''), i = s.indexOf('.'); return i < 0 ? s : s.slice(0, i); };
/**
 * audit(entries, { policy, exempt }) -> { ok, checked, exempt, violations: [{ id, by, kind, cell, domain, why }], gaps: [{ by, id, why }] }
 *   a VIOLATION: a known writer wrote a cell whose domain the policy does not give it. A GAP: a writer the policy does not name (typed, never a pass and never a violation), or a cell not in the 27.
 */
export function audit(entries, { policy = NEXUS_POLICY, exempt = PROTOCOL_KINDS } = {}) {
  const out = { ok: true, checked: 0, exempt: 0, violations: [], gaps: [] }, skip = new Set(exempt);
  for (const e of entries ?? []) {
    if (!e || typeof e !== 'object') continue;
    if (skip.has(e.kind)) { out.exempt++; continue; }
    out.checked++;
    const cell = cellById(e.cell), who = baseOf(e.by), allowed = policy[who];
    if (!cell) { out.gaps.push({ by: e.by, id: e.id, why: `cell ${e.cell} is not one of the 27 phaseposts` }); continue; }
    if (!allowed) { out.gaps.push({ by: e.by, id: e.id, why: `no policy for writer ${who}: nothing was checked, which is not a pass` }); continue; }
    if (!allowed.includes(cell.domain)) out.violations.push({ id: e.id, by: e.by, kind: e.kind, cell: e.cell, domain: cell.domain, why: `${who} may write ${allowed.join(' and ')}; ${e.cell} is ${cell.domain}: observing is not defining, and ${cell.domain === 'Interpretation' ? 'defining, judging and revising are Penelope\'s' : 'this domain is not this writer\'s'}` });
  }
  out.ok = out.violations.length === 0; return out;
}
