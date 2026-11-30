// falsify.mjs — attack an assertion with the cheapest refuters FIRST, early-exit on refute.
// Tier 0 (instant, from cues, no embeddings): negation, hypothetical, contradiction.
// Tier 1 (cheap semantic): the swarm eyes with discrimination nulls; corroboration by
// INDEPENDENT instruments. Everything woven to pharos; a refutation is decisive.
import * as P from '../../lib/pharos.mjs';
import { swarm } from './swarm.mjs';
import { dateQuantity, scriptOf, crossLingual, tables } from './senses.mjs';
const EOT = new URL('../../../Zenodotus/native/kernel/eot-rich.js', import.meta.url);
const RF = new URL('../../../janus/native/organs/reasoning-flow.js', import.meta.url);
const KINDS = { 'eye': 'EVA·Figure', 'verdict': 'EVA·Figure', 'conv-say': 'REC·Pattern', 'conv-rec': 'REC·Pattern' };
const q = (fn) => { try { return fn(); } catch { return null; } };

// compute the reasoning cues of each sentence (negation/hypothetical live here), from the read
async function cuesOfRead(w) {
  const { toEot } = await import(EOT.href);
  const { flow, cueTable, makeTrails } = await import(RF.href);
  const cues = cueTable(null), rows = [];
  for (const p of (w.parse ?? [])) {
    const r0 = p.rows ?? []; if (!r0.length) continue;
    const txt = w.sentences?.[p.order]?.text ?? '';
    const sent = { sentId: p.order, lines: [txt], text: txt, tokens: r0.map((r) => ({ id: r.id, form: r.form ?? '', lemma: r.lemma, upos: r.upos, feats: r.feats ?? '', head: r.head, deprel: r.deprel })) };
    let f; try { f = flow(toEot(sent, { language: 'eng' }), { cues, trails: makeTrails() }); } catch { continue; }
    const kinds = (f.cues ?? []).map((c) => c.kind); for (const rd of (f.readings ?? [])) kinds.push(`reading:${rd.kind}`);
    rows.push({ text: txt, kinds });
  }
  return rows;
}

// DOES THE NEGATION SCOPE THE ASSERTION? the negated sentence must mention the assertion's
// subject or object; otherwise the "not" is about something else and must not refute.
const scopes = (text, a) => { const t = String(text ?? '').toLowerCase(); const s = String(a?.s ?? '').toLowerCase(), o = String(a?.o ?? '').toLowerCase(); return (s && t.includes(s)) || (o && t.includes(o)) || (!s && !o); };

export async function falsify({ dir, assertion, materials = [], question = null } = {}) {
  const hp = P.open('fold', { dir, writer: 'penelope' });
  const hk = P.open('fold', { dir, writer: 'khora' });
  for (const [k, cell] of Object.entries(KINDS)) q(() => P.weave(hk, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell } }));
  const weave = (kind, addr, body, of = []) => q(() => P.weave(hp, { cell: KINDS[kind], kind, addr, body, of }));
  const tag = (question ?? `${assertion?.s}--${assertion?.rel}--${assertion?.o}`).slice(0, 24);

  // ── TIER 0: instant refuters from cues — each REFUTATION must pass its own control ──
  const t0 = [], rejected = [];
  for (const m of materials) {
    const rows = m.cueRows ?? await cuesOfRead(m.w);
    m.cueRows = rows;
    for (const r of rows) {
      const neg = r.kinds.some((k) => /Polarity=Neg/.test(k));
      const hypo = r.kinds.some((k) => /Mood=(Cnd|Sub)/.test(k) || k === 'reading:counterfactual' || k === 'reading:hypothetical');
      if (!neg && !hypo) continue;
      const sense = neg ? 'negation' : 'hypothetical';
      // CONTROL: the cue must scope the assertion; otherwise it is a rejected refutation
      if (scopes(r.text, assertion)) t0.push({ sense, source: m.name, sentence: r.text });
      else rejected.push({ sense, source: m.name, sentence: r.text, why: 'does_not_scope' });
    }
  }
  for (const r of rejected) weave('eye', `t0:rejected:${r.source}`, { tier: 0, sense: r.sense, source: r.source, refutes: false, rejected: r.why, sentence: r.sentence });
  if (t0.length) {   // first refute wins — decisive, before any embedding work
    for (const r of t0) weave('eye', `t0:${r.sense}:${r.source}`, { tier: 0, sense: r.sense, source: r.source, refutes: true });
    weave('verdict', `verdict:${tag}`, { falsified: true, by: t0[0].sense, tier: 0, senses: t0, escalated: false });
    weave('conv-rec', `reopen:${tag}`, { open: true, reason: t0[0].sense, answer: null });
    return { falsified: true, verdict: 'falsified', by: t0[0], senses: t0, rejected, tier: 0, escalated: false, materials: materials.map((m) => ({ name: m.name, refutes: t0.some((r) => r.source === m.name), rejected: rejected.some((r) => r.source === m.name) })) };
  }

  // ── TIER 2: date & quantity arithmetic — cheap, exact, and decisive if it conflicts ──
  const claimText = question ?? `${assertion?.s ?? ''} ${assertion?.rel ?? ''} ${assertion?.o ?? ''}`;
  const materialTexts = materials.map((m) => m.text ?? (m.w?.sentences ?? []).map((x) => x.text).join(' '));
  const dq = dateQuantity(claimText, materialTexts);
  // falsify the falsification: a date conflict is decisive only if a material SCOPES the subject
  const dateScoped = dq.status === 'refute' && materialTexts.some((t) => scopes(t, assertion));
  if (dq.status === 'refute' && !dateScoped) rejected.push({ sense: 'date', why: 'does_not_scope', detail: dq.why });
  if (dateScoped) {
    weave('eye', `t2:date`, { tier: 2, sense: 'date', refutes: true, why: dq.why });
    weave('verdict', `verdict:${tag}`, { falsified: true, by: 'date', tier: 2, why: dq.why });
    weave('conv-rec', `reopen:${tag}`, { open: true, reason: 'date_conflict', answer: null });
    return { falsified: true, verdict: 'falsified', by: { sense: 'date', why: dq.why }, tier: 2, escalated: true, rejected };
  }
  if (dq.status !== 'pass') weave('eye', `t2:date`, { tier: 2, sense: 'date', refutes: false, note: dq.why });

  // ── TIER 1: cheap semantic eyes (only reached if nothing refuted) ──
  const per = [];
  for (const m of materials) {
    const sw = await swarm(assertion, m.w);
    for (const e of sw.eyes) weave('eye', `t1:${e.name}:${m.name}`, { tier: 1, sense: e.name, source: m.name, has: e.has, score: e.score ?? null, nullMax: e.nullMax ?? null });
    per.push({ name: m.name, support: sw.support, nullSupport: m.null ?? 0, present: sw.support > (m.null ?? 0), eyes: sw.eyes.filter((e) => e.has).map((e) => e.name) });
  }
  // ── TIER 3: structure (sight of tables), language, cross-lingual ──
  const typedGaps = [], structure = [];
  for (let i = 0; i < materials.length; i++) {
    const tx = materialTexts[i] ?? '';
    const tb = tables(tx); if (tb.length) { structure.push({ source: materials[i].name, tables: tb.length, cells: tb.reduce((n, t) => n + t.rows.length * t.header.length, 0) }); weave('eye', `t3:sight:${materials[i].name}`, { tier: 3, sense: 'sight', source: materials[i].name, tables: tb.length }); }
    const cl = crossLingual(claimText, tx); if (cl.status === 'gap') { typedGaps.push({ sense: 'cross_lingual', source: materials[i].name, ...cl }); weave('eye', `t3:xling:${materials[i].name}`, { tier: 3, sense: 'cross_lingual', source: materials[i].name, ...cl }); }
  }
  // media with no instrument here are TYPED GAPS, never silent
  typedGaps.push({ sense: 'hearing', why: 'no_audio_medium' }, { sense: 'vision', why: 'no_image_medium' });
  // contradiction across materials
  const presentSrcs = per.filter((p) => p.present), negFromT0 = [];
  const instruments = [...new Set(presentSrcs.flatMap((p) => p.eyes))];
  const survives = presentSrcs.length >= 1 && (question?.asserted !== false);
  weave('verdict', `verdict:${tag}`, { falsified: false, tier: 1, presentSources: presentSrcs.map((p) => p.name), instruments, survives });
  if (survives) weave('conv-say', `say:${tag}`, { answer: assertion?.o ?? null, spoken: true });
  else weave('conv-rec', `reopen:${tag}`, { open: true, reason: 'no_signal', answer: null });
  return { falsified: false, verdict: survives ? 'survives' : 'insufficient', tier: 1, escalated: false, rejected, presentSources: presentSrcs.map((p) => p.name), instruments, structure, typedGaps, tier: 3, escalated: true, materials: per };
}
export default { falsify };
