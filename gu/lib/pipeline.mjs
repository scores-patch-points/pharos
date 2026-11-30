// pipeline.mjs — the whole loop, every stage woven to pharos, each by its owner.
//   khora   reads (readDocument -> EOT)            writes Existence
//   janus   reasons: cues/readings + facts         writes Structure (SYN·Figure, CON·Figure)
//   penelope judges (EVA) then ASSERTS (REC·Pattern conv-say) or REOPENS (REC·Pattern conv-rec)
// Nothing is computed off-log.
import * as P from '../../lib/pharos.mjs';
import { edgesFromRead } from './read-edges.mjs';
import { swarm } from './swarm.mjs';
import { research } from './research.mjs';
const RD = new URL('../../../Zenodotus/native/reading.js', import.meta.url);
const EOT = new URL('../../../Zenodotus/native/kernel/eot-rich.js', import.meta.url);
const RF = new URL('../../../janus/native/organs/reasoning-flow.js', import.meta.url);

const KINDS = { 'relation': 'CON·Figure', 'reading-cue': 'SYN·Figure', 'reading': 'SYN·Pattern', 'eye': 'EVA·Figure', 'verdict': 'EVA·Figure', 'conv-say': 'REC·Pattern', 'conv-rec': 'REC·Pattern' };
const q = (fn) => { try { return fn(); } catch { return null; } };

export async function pipeline({ dir, text, question, assertion, from, verb = null, kind = null } = {}) {
  process.env.PHAROS = dir;
  const hk = P.open('pipeline', { dir, writer: 'khora' });
  const hj = P.open('pipeline', { dir, writer: 'janus' });
  const hp = P.open('pipeline', { dir, writer: 'penelope' });
  for (const [k, cell] of Object.entries(KINDS)) q(() => P.weave(hk, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell } }));
  const docAddr = `doc:${(question ?? '').slice(0, 24)}`;

  // ── khora: READ ──
  const { readDocument } = await import(RD.href);
  const w = await readDocument(String(text ?? ''), { language: 'en', rows: true, minCharacters: 1 });
  const readQ = q(() => P.weave(hk, { cell: 'INS·Figure', kind: 'read', addr: docAddr, body: { sentences: (w.sentences ?? []).length, edges: (w.edges ?? []).length, by: w.parseBy ?? null } }));
  const ofRead = readQ?.id ? [readQ.id] : [];

  // ── janus: REASON — cues per sentence (toEot -> flow) + facts (CON) ──
  const { toEot } = await import(EOT.href);
  const { flow, cueTable, makeTrails, ORGANS } = await import(RF.href);
  const cues = cueTable(null);
  const cueRows = []; const readingKinds = [];
  for (const p of (w.parse ?? [])) {
    const rows = p.rows ?? []; if (!rows.length) continue;
    const txt = w.sentences?.[p.order]?.text ?? '';
    const sent = { sentId: p.order, lines: [txt], text: txt, tokens: rows.map((r) => ({ id: r.id, form: r.form ?? '', lemma: r.lemma, upos: r.upos, feats: r.feats ?? '', head: r.head, deprel: r.deprel })) };
    let f; try { f = flow(toEot(sent, { language: 'eng' }), { cues, trails: makeTrails() }); } catch { continue; }
    const kinds = (f.cues ?? []).map((c) => c.kind);
    cueRows.push({ text: txt, kinds });
    q(() => P.weave(hj, { cell: 'SYN·Figure', kind: 'reading-cue', addr: `${docAddr}#s${p.order}`, body: { sentence: txt, cues: kinds, ties: f.ties ?? 0 }, of: ofRead }));
    for (const rd of (f.readings ?? [])) { readingKinds.push(rd.kind); q(() => P.weave(hj, { cell: 'SYN·Pattern', kind: 'reading', addr: `${docAddr}#s${p.order}#${rd.id}`, body: { reading: rd.kind, organ: ORGANS[rd.kind]?.[1] ?? null, row: ORGANS[rd.kind]?.[0] ?? null, why: rd.why ?? null }, of: ofRead })); }
  }
  const edges = edgesFromRead(w);
  for (const e of edges) q(() => P.weave(hj, { cell: 'CON·Figure', kind: 'relation', addr: `rel:${e.rel}:${e.s}:${e.o}`, body: { s: e.s, rel: e.rel, o: e.o }, of: ofRead }));

  // ── swarm: multiple eyes on the assertion ──
  const sw = await swarm(assertion, w);
  for (const eye of sw.eyes) q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'eye', addr: `eye:${eye.name}`, body: { eye: eye.name, has: eye.has, score: eye.score ?? null, nullMax: eye.nullMax ?? null, note: eye.note ?? null }, of: ofRead }));

  // ── the join (SYN/EVA cost) ──
  const kw = kind ? String(kind).toLowerCase() : null, vw = verb ? String(verb).toLowerCase() : null;
  const answerIf = (node) => (kw && edges.some((e) => e.s === node && e.rel === 'be' && e.o === kw)) || (vw && edges.some((e) => e.s === node && e.rel === vw)) || (!kw && !vw);
  const r = research(edges, { from: from ?? assertion?.s, answerIf });

  // ── the assertion's clause negated/hypothetical? (janus cue on the sentence that carries it) ──
  const negated = cueRows.some((c) => c.kinds.some((k) => /Polarity=Neg/.test(k))) || readingKinds.includes('negation');
  const hypothetical = cueRows.some((c) => c.kinds.some((k) => /Mood=(Cnd|Sub)/.test(k))) || readingKinds.some((k) => k === 'counterfactual' || k === 'hypothetical');
  const survives = sw.support >= 2 && !negated && !hypothetical;

  // ── penelope: EVA verdict, then ASSERT or REOPEN ──
  const verdictQ = q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'verdict', addr: `verdict:${docAddr}`, body: { answer: r.answer ?? null, support: sw.support, eyes: sw.eyes.map((e) => e.name), negated, hypothetical, survives }, of: ofRead }));
  let spoken = null;
  if (survives) spoken = q(() => P.weave(hp, { cell: 'REC·Pattern', kind: 'conv-say', addr: `say:${docAddr}`, body: { answer: r.answer, path: (r.path ?? []).map((s) => `${s.from} ${s.rel} ${s.to}`), spoken: true }, of: ofRead }));
  else q(() => P.weave(hp, { cell: 'REC·Pattern', kind: 'conv-rec', addr: `reopen:${docAddr}`, body: { open: true, reason: negated ? 'negated' : hypothetical ? 'hypothetical' : `support ${sw.support}/${sw.total}`, question, answer: r.answer ?? null }, of: ofRead }));

  return { answer: survives ? r.answer : null, asserted: survives, reopened: !survives, support: sw.support, total: sw.total, negated, hypothetical, cues: cueRows.map((c) => c.kinds), of: ofRead[0] ?? null };
}
export default { pipeline };
