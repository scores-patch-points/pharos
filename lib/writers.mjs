// writers: WHO MAY WRITE WHICH PHASEPOST. A phasepost is a cell (operator x grain, lib/cells.mjs). The rule is three domains and three owners
// (docs/CUBE-LEDGER.md): Existence is NUL SIG INS, Structure is SEG CON SYN, Interpretation is DEF EVA REC; every repo may READ every cell.
// The protocol's own kinds (frame, kind, holon, retract) are exempt: declaring the vocabulary of what you write is
// pharos law, not an interpretation of a text. Node built-ins only. The policy is DATA passed in: pharos itself names NO sibling repo (tools/ignorance.mjs),
// so there is no default NEXUS_POLICY here. Each repo declares its own domain when it runs tools/domain-ledger.mjs; callers of audit() pass a policy whose keys
// are the writer names they care about. This supersedes the 2026-11-19 "observing is not defining" proposal (docs/PROPOSAL-WRITER-PHASEPOSTS.md).
import { cellById } from './cells.mjs';

export const PROTOCOL_KINDS = Object.freeze(['frame', 'kind', 'holon', 'retract']);

/** audit(entries, { policy, exempt }) — see function below. Default policy is empty: pharos names no sibling repo, so every writer is a typed gap unless the caller supplies a policy. */
export const NEXUS_POLICY = Object.freeze({});

export function baseOf(by) { const s = String(by ?? ''), i = s.indexOf('.'); return i < 0 ? s : s.slice(0, i); }

export function audit(entries, { policy = NEXUS_POLICY, exempt = PROTOCOL_KINDS } = {}) {
  const out = { ok: true, checked: 0, exempt: 0, violations: [], gaps: [] }, skip = new Set(exempt);
  for (const e of entries ?? []) {
    if (!e || typeof e !== 'object') continue;
    if (skip.has(e.kind)) { out.exempt++; continue; }
    out.checked++;
    const found = cellById(e.cell), cell = found && !found.gap ? found : null; // cells.mjs answers an unknown id with a typed gap
    const who = baseOf(e.by), allowed = policy[who];
    if (!cell) { out.gaps.push({ by: e.by, id: e.id, why: `cell ${e.cell} is not one of the 27 phaseposts` }); continue; }
    if (!allowed) { out.gaps.push({ by: e.by, id: e.id, why: `no policy for writer ${who}: nothing was checked, which is not a pass` }); continue; }
    if (!allowed.includes(cell.domain)) out.violations.push({ id: e.id, by: e.by, kind: e.kind, cell: e.cell, domain: cell.domain, why: `${who} may write ${allowed.join(' and ')}; ${e.cell} is ${cell.domain}: observing is not defining, and ${cell.domain === 'Interpretation' ? 'defining, judging and revising belong to that domain' : 'this domain is not this writer\'s'}` });
  }
  out.ok = out.violations.length === 0; return out;
}
