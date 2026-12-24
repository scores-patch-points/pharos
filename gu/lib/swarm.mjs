// swarm.mjs — the ant swarm: many INDEPENDENT eyes falsify one assertion.
//
// Not many sources — many WAYS OF PARSING the same codec rows, plus a smell eye
// (embeddings) and a perturbation (which sentences carry it). A finding stands only
// if >= 2 independent eyes attest it; a delta (some eyes see it, some don't) is the
// dissent, reported, never hidden.
import { np } from './read-edges.mjs';
import { rank } from './smell.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase();
const relStem = (r) => String(r ?? '').toLowerCase().replace(/_/g, ' ').split(' ')[0];
const PROPN = (rows) => rows.some;

function perSentence(w) { return (w.parse ?? []).map((p) => p.rows ?? []).filter((r) => r.length); }

// EYE 1 — verb arcs (nsubj/obj/obl, pronoun->prior subject, preposition on the label)
export function verbFacts(w) {
  const out = []; let prev = null;
  for (const rows of perSentence(w)) {
    const root = rows.find((r) => r.deprel === 'root'); if (!root || !/VERB/.test(root.upos) || /AUX/.test(root.upos)) { const s = rows.find((r) => ['nsubj', 'nsubj:pass'].includes(r.deprel)); if (s && !/PRON/.test(s.upos)) prev = np(rows, s.id); continue; }
    const kids = (id) => rows.filter((r) => r.head === id);
    const sr = kids(root.id).find((r) => ['nsubj', 'nsubj:pass'].includes(r.deprel));
    const subj = sr ? ((/PRON/.test(sr.upos) && prev) ? prev : np(rows, sr.id)) : null;
    const direct = kids(root.id).filter((r) => ['obj', 'iobj', 'xcomp', 'ccomp'].includes(r.deprel));
    const obls = kids(root.id).filter((r) => r.deprel === 'obl');
    const pool = direct.length ? direct : obls;
    const or = pool.find((r) => rows.some((x) => x.id === r.id)) ?? null;
    if (or && subj) { const o = np(rows, or.id); if (norm(o) !== norm(subj)) out.push({ s: norm(subj), rel: root.lemma.toLowerCase(), o: norm(o) }); }
    if (subj) prev = subj;
  }
  return out;
}

// EYE 2 — nominal: possessive ("X's noun Y" -> (X, have, Y))
export function nominalFacts(w) {
  const out = [];
  for (const rows of perSentence(w)) for (const r of rows) {
    if (!(r.deprel === 'nmod:poss' || r.deprel === 'poss')) continue;
    const head = rows.find((x) => x.id === r.head); if (!head) continue;
    const poss = np(rows, r.id), obj = np(rows, head.id);
    if (poss && obj && norm(poss) !== norm(obj)) out.push({ s: norm(poss), rel: 'have', o: norm(obj) });
  }
  return out;
}

// EYE 3 — copular: "X was an English novelist" -> (X, be, novelist)
export function copulaFacts(w) {
  const out = [];
  for (const rows of perSentence(w)) {
    const root = rows.find((r) => r.deprel === 'root'); if (!root) continue;
    if (/VERB/.test(root.upos) && !/AUX/.test(root.upos)) continue;
    const sr = rows.find((r) => r.head === root.id && ['nsubj', 'nsubj:pass'].includes(r.deprel));
    if (sr) { const s = np(rows, sr.id), o = np(rows, root.id); if (s && o && norm(s) !== norm(o)) out.push({ s: norm(s), rel: 'be', o: norm(o) }); }
  }
  return out;
}

// EYE 5 — passage retrieval (RAG): embed the assertion's subject+relation, rank the material's
// sentences, and attest ONLY if the top passage contains BOTH subject and object AND beats the
// field's own bar (the smell eye's null). This is how a retriever answers, made an independent eye.
export async function passageEye(assertion, w) {
  const text = String(w?.text ?? (w?.parse ?? []).map((p) => p.text ?? '').join(' '));
  const sents = text.split(/(?<=[.!?])\s+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 20);
  if (!sents.length) return { has: false, note: 'no_text' };
  const q = `${assertion.s} ${String(assertion.rel ?? '').replace(/_/g, ' ')}`;
  const { scored, median, bar } = await rank(q, sents);
  const top = scored[0];
  const both = !!top && norm(top.item).includes(norm(assertion.s)) && (!assertion.o || norm(top.item).includes(norm(assertion.o)));
  const has = both && top.score >= bar;
  return { has, score: top?.score ?? 0, nullMax: median ?? 0, bar, passage: top?.item ?? null, note: has ? 'passage+null' : both ? 'below_null' : 'passage_missing_terms' };
}
const hasFact = (assertion, facts) => facts.some((f) => norm(f.s) === norm(assertion.s) && norm(f.o) === norm(assertion.o) && relStem(f.rel) === relStem(assertion.rel));

/** swarm(assertion, w) -> { eyes, support, total, verdict, carriers }. */
export async function swarm(assertion, w) {
  const V = verbFacts(w), N = nominalFacts(w), C = copulaFacts(w);
  const P = await passageEye(assertion, w);
  const eyes = [
    { name: 'verb', has: hasFact(assertion, V) },
    { name: 'nominal', has: hasFact(assertion, N) },
    { name: 'copula', has: hasFact(assertion, C) },
  ];
  // EYE 4 — smell, and it must SMELL MORE THAN THE APPROPRIATE NULL: the assertion's
  // relation must be closer to the MATCHING fact's relation than to the material's
  // NON-matching relations (the discrimination null). No null to beat -> cannot attest.
  const allFacts = [...V, ...N, ...C];
  const isMatch = (f) => norm(f.s) === norm(assertion.s) && norm(f.o) === norm(assertion.o);
  const matching = allFacts.filter(isMatch), other = allFacts.filter((f) => !isMatch(f));
  let score = 0, nullMax = 0, smellHas = false, nullNote = null;
  if (matching.length && other.length) {
    const m = await rank(String(assertion.rel).replace(/_/g, ' '), matching, { textOf: (f) => f.rel.replace(/_/g, ' ') });
    const n = await rank(String(assertion.rel).replace(/_/g, ' '), other, { textOf: (f) => f.rel.replace(/_/g, ' ') });
    score = m.scored[0]?.score ?? 0; nullMax = n.scored[0]?.score ?? 0;
    smellHas = score > nullMax + 0.02;                      // must beat the null, with a margin
  } else if (matching.length) { nullNote = 'no_null'; } else { nullNote = 'no_match'; }
  eyes.push({ name: 'passage', has: P.has, score: P.score != null ? +P.score.toFixed(3) : null, nullMax: P.nullMax != null ? +P.nullMax.toFixed(3) : null, ...(P.note ? { note: P.note } : {}) });
  eyes.push({ name: 'smell', has: smellHas, score: +score.toFixed(3), nullMax: +nullMax.toFixed(3), ...(nullNote ? { note: nullNote } : {}) });
  // perturbation: which sentences carry it on their own (drop-one)
  const carriers = [];
  (w.parse ?? []).forEach((p, i) => { const sub = { parse: [p] }; if (hasFact(assertion, [...verbFacts(sub), ...nominalFacts(sub), ...copulaFacts(sub)])) carriers.push(i); });
  const support = eyes.filter((e) => e.has).length;
  const verdict = support >= 2 ? 'survives' : support === 1 ? 'single-eye' : 'absent';
  return { eyes, support, total: eyes.length, verdict, carriers, sentences: (w.parse ?? []).length, passages: P.passage ? [{ text: P.passage, score: P.score, nullMax: P.nullMax }] : [] };
}
export default { swarm, verbFacts, nominalFacts, copulaFacts, passageEye };
