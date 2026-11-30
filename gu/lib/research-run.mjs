// research-run.mjs — the continuous loop, woven into the log.
//
// Per question:
//   1. the question is on the log (kind 'question', NUL·Ground)
//   2. INS·Pattern: admit the induced concepts (kind membership)
//   3. SYN join + EVA cost converge (research.mjs) — facts AND concepts
//   4. REC·Pattern: author the THOUGHT (the path, the cost) — auditable, unspoken
//
// Nothing here speaks. Every step is a weave `of:` the question, so the pharos UI
// shows the reasoner thinking; the spoken answer waits for the caller.
import { open, weave } from '../../lib/pharos.mjs';
import { research, memberOf, normNode, induceConcepts } from './research.mjs';
import { relationFamily } from './read-edges.mjs';

const quiet = (fn) => { try { return fn(); } catch { return null; } };

export function runResearch({ dir, writer = 'penelope-research', question, evidence = [], concepts = [] } = {}) {
  const h = open('research', { dir, writer });
  const all = concepts.length ? concepts : induceConcepts(evidence);
  const qid = question?.qid ?? null;
  const qaddr = qid != null ? `q:${qid}` : `q:${Date.now()}`;

  // kinds (idempotent)
  quiet(() => weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:question', body: { name: 'question', cell: 'NUL·Ground' } }));
  quiet(() => weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:thought-rule', body: { name: 'thought-rule', cell: 'REC·Pattern' } }));
  for (const c of all) quiet(() => weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${normNode(c.kind)}`, body: { name: normNode(c.kind), cell: 'INS·Pattern' } }));

  // 1. the question on the log
  const qEntry = quiet(() => weave(h, { cell: 'NUL·Ground', kind: 'question', addr: qaddr, body: { lang: question?.lang ?? 'en', q: question?.text ?? null, qid, source: question?.source ?? null } }));
  const of = qEntry?.id ? [qEntry.id] : [];

  // 2. INS·Pattern: admit concepts
  const wovenConcepts = [];
  for (const c of all) {
    const e = quiet(() => weave(h, { cell: 'INS·Pattern', kind: normNode(c.kind), addr: `concept:${normNode(c.kind)}`, body: { kind: c.kind, members: (c.members ?? []).map(normNode), basis: c.basis ?? null }, of }));
    if (e) wovenConcepts.push(e);
  }

  // 3. SYN join + EVA cost, converge (concept-typed if a kind was asked)
  const kindWanted = question?.kind ? normNode(question.kind)
    : question?.verb ? `${normNode(relationFamily(question.verb))}-subject`
    : null;
  const answerIf = kindWanted ? (node) => memberOf(all, kindWanted)(node) : question?.answerIf;
  const r = research(evidence, { from: question?.from, answerIf, maxHops: question?.maxHops ?? 6 });

  // 4. REC·Pattern: author the thought (auditable, NOT spoken)
  const thought = quiet(() => weave(h, {
    cell: 'REC·Pattern', kind: 'thought-rule', addr: `thought:${qaddr}`,
    body: { claim: question?.text ?? null, answer: r.answer ?? null, converged: r.converged, cost: r.cost ?? null,
      path: (r.path ?? []).map((s) => `${s.from} ${s.dir}${s.rel}${s.dir} ${s.to}`), cites: question?.cites ?? [] }, of,
  }));

  return { ...r, questionId: qEntry?.id ?? null, of, woven: { question: qEntry, concepts: wovenConcepts, thought } };
}

export default { runResearch };
