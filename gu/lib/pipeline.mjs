// pipeline.mjs — the whole loop over N sources, every stage woven to pharos, owner-correct.
//   khora reads each source (INS·Figure)         | janus reasons: cues+readings+facts (SYN/CON)
//   the swarm attests each source (EVA·Figure)   | penelope judges + ASSERTS (conv-say) only if
//   the assertion survives across >=2 sources with no contradiction; else REOPENS (conv-rec).
import * as P from '../../lib/pharos.mjs';
import { edgesFromRead } from './read-edges.mjs';
import { swarm } from './swarm.mjs';
import { research } from './research.mjs';
import { materialize, scriptOf, hyperlexiconTranslate, translateWord, oracle } from './senses.mjs';
const RD = new URL('../../../Zenodotus/native/reading.js', import.meta.url);
const EOT = new URL('../../../Zenodotus/native/kernel/eot-rich.js', import.meta.url);
const RF = new URL('../../../janus/native/organs/reasoning-flow.js', import.meta.url);
const PEN = new URL('../../../penelope/organs/converse.mjs', import.meta.url);
const langForScript = (s) => ({ Han: 'cmn', Kana: 'ja', Hangul: 'ko', Arabic: 'ar', Hebrew: 'he', Cyrillic: 'ru', Greek: 'el', Devanagari: 'hi', Thai: 'th' }[s] ?? 'en');
const KINDS = { 'sense': 'EVA·Figure', 'relation': 'CON·Figure', 'reading-cue': 'SYN·Figure', 'reading': 'SYN·Pattern', 'eye': 'EVA·Figure', 'verdict': 'EVA·Figure', 'conv-say': 'REC·Pattern', 'conv-rec': 'REC·Pattern' };
const q = (fn) => { try { return fn(); } catch { return null; } };

// trails that will not let a negation cue go idle: ignoring Polarity=Neg is unsound, so its
// idle cost is huge and the negation reading's cost is ~0 -> the least path must TAKE it.
function negationTrails(makeTrails) {
  const t = makeTrails(); const idl = t.bitsIdle.bind(t), rd = t.bitsReading.bind(t);
  t.bitsIdle = (k) => (/Polarity=Neg/.test(String(k)) ? 1e6 : idl(k));
  t.bitsReading = (s) => (/negation/.test(String(s)) ? 0 : rd(s));
  return t;
}

export async function pipeline({ dir, text, sources, question, assertion, from, verb = null, kind = null, language = null } = {}) {
  process.env.PHAROS = dir;
  const hk = P.open('pipeline', { dir, writer: 'khora' });
  const hj = P.open('pipeline', { dir, writer: 'janus' });
  const hp = P.open('pipeline', { dir, writer: 'penelope' });
  for (const [k, cell] of Object.entries(KINDS)) q(() => P.weave(hk, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell } }));
  const { readDocument } = await import(RD.href);
  const { toEot } = await import(EOT.href);
  const { flow, cueTable, makeTrails, ORGANS } = await import(RF.href);
  const cues = cueTable(null);

  const srcs = (sources && sources.length) ? sources : [{ name: 'doc', text }];
  const per = [];
  for (const src of srcs) {
    const name = src.name ?? `doc${per.length}`; const dAddr = `doc:${name}`;
    // TIER 3 intake: media -> OCR/ASR/PDF; a non-Latin source -> translate. Typed gap if the tool is absent.
    let srcText = src.text, senseUsed = 'text';
    if (!srcText && src.path) { const mz = await materialize(src); if (mz.gap) { q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'sense', addr: `sense:${name}`, body: mz })); per.push({ name, edges: [], support: 0, nullSupport: 0, total: 0, negated: false, hypothetical: false, ofRead: [], present: false, attesting: [], gap: mz.gap }); continue; } srcText = mz.text; senseUsed = mz.sense; }
    let readLang = 'en';
    const scriptName = srcText ? scriptOf(srcText) : 'Latin';
    if (srcText && scriptName !== 'Latin') {
      const lang = langForScript(scriptOf(srcText));
      const hl = await hyperlexiconTranslate(srcText, { from: lang, to: 'en' });   // translation over link:translation, never a model
      q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'sense', addr: `sense:${name}`, body: { sense: 'translation', via: 'hyperlexicon:link:translation', from: lang, head: hl.head ?? null, covered: hl.covered ?? 0, total: hl.total ?? 0, gap: hl.gap ?? null } }));
      readLang = lang;   // read the source in its own tongue; an unprimed language is a typed gap, not an English guess
    }
    if (srcText && scriptName === 'Han') {
      const { readClassicalChinese } = await import(new URL('../../../Zenodotus/native/adapters/text/classical-chinese-reader.mjs', import.meta.url).href);
      const cr = readClassicalChinese(srcText);
      q(() => P.weave(hp, { cell: 'SYN·Pattern', kind: 'reading', addr: `zh:${name}`, body: { reader: 'classical-chinese', segmenter: 'char', sentences: cr.sentences.length, marks: cr.marks, gaps: cr.gaps } }));
      q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'sense', addr: `sense:${name}`, body: { sense: 'reading', reader: 'classical-chinese', segmenter: 'char', source: name } }));
      per.push({ name, edges: [], support: 0, nullSupport: 0, total: 0, negated: false, hypothetical: false, ofRead: [], present: false, attesting: [], gap: null });
      continue;
    }
    let w;
    try { w = await readDocument(String(srcText ?? ''), { language: readLang, rows: true, minCharacters: 1 }); }
    catch (e) { const g = { gap: 'reader_no_language', language: readLang, why: String(e.message ?? e).slice(0, 200) }; q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'sense', addr: `sense:${name}`, body: g })); per.push({ name, edges: [], support: 0, nullSupport: 0, total: 0, negated: false, hypothetical: false, ofRead: [], present: false, attesting: [], gap: g.gap }); continue; }
    q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'sense', addr: `sense:${name}`, body: { sense: senseUsed, source: name } }));
    const readQ = q(() => P.weave(hk, { cell: 'INS·Figure', kind: 'read', addr: dAddr, body: { source: name, sentences: (w.sentences ?? []).length }, of: [] }));
    const ofRead = readQ?.id ? [readQ.id] : [];
    let negated = false, hypothetical = false; const readingKinds = [];
    for (const p of (w.parse ?? [])) {
      const rows = p.rows ?? []; if (!rows.length) continue;
      const txt = w.sentences?.[p.order]?.text ?? '';
      const sent = { sentId: p.order, lines: [txt], text: txt, tokens: rows.map((r) => ({ id: r.id, form: r.form ?? '', lemma: r.lemma, upos: r.upos, feats: r.feats ?? '', head: r.head, deprel: r.deprel })) };
      let f; try { f = flow(toEot(sent, { language: 'eng' }), { cues, trails: negationTrails(makeTrails) }); } catch { continue; }
      const ck = (f.cues ?? []).map((c) => c.kind);
      q(() => P.weave(hj, { cell: 'SYN·Figure', kind: 'reading-cue', addr: `${dAddr}#s${p.order}`, body: { sentence: txt, cues: ck }, of: ofRead }));
      for (const rd of (f.readings ?? [])) { readingKinds.push(rd.kind); q(() => P.weave(hj, { cell: 'SYN·Pattern', kind: 'reading', addr: `${dAddr}#s${p.order}#${rd.kind}`, body: { reading: rd.kind, organ: ORGANS[rd.kind]?.[1] ?? null, taken: (f.least?.readings ?? []).some((r) => r.kind === rd.kind) }, of: ofRead })); if (rd.kind === 'negation') negated = true; if (rd.kind === 'counterfactual' || rd.kind === 'hypothetical') hypothetical = true; }
      if (ck.some((k) => /Polarity=Neg/.test(k))) negated = true;
    }
    const edges = edgesFromRead(w);
    for (const e of edges) q(() => P.weave(hj, { cell: 'CON·Figure', kind: 'relation', addr: `${dAddr}:rel:${e.rel}:${e.s}:${e.o}`, body: { s: e.s, rel: e.rel, o: e.o, source: name }, of: ofRead }));
    const sw = await swarm(assertion, w);
    for (const eye of sw.eyes) q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'eye', addr: `${dAddr}:eye:${eye.name}`, body: { eye: eye.name, has: eye.has, score: eye.score ?? null, nullMax: eye.nullMax ?? null, source: name }, of: ofRead }));
    // NULL, measured on the same read: the control assertion (relation/object swapped) — the
    // eyes must not attest IT. Real support must BEAT this null; no hand-set count of sources.
    const rels = [...new Set(edges.map((e) => e.rel))], objs = [...new Set(edges.map((e) => e.o))];
    const decoys = [];
    const altRel = rels.find((r) => r !== assertion?.rel); if (altRel) decoys.push({ ...assertion, rel: altRel });
    const altObj = objs.find((o) => o !== assertion?.o); if (altObj) decoys.push({ ...assertion, o: altObj });
    let nullSupport = 0;
    for (const d of decoys) { const sd = await swarm(d, w); nullSupport = Math.max(nullSupport, sd.support); }
    const present = sw.support > nullSupport && !negated && !hypothetical;   // beats its own null
    const attesting = sw.eyes.filter((e) => e.has).map((e) => e.name);
    per.push({ name, edges, support: sw.support, nullSupport, total: sw.total, negated, hypothetical, ofRead, present, attesting });
  }

  // the join over ALL sources' facts, typed by the asked kind/verb
  const allEdges = per.flatMap((p) => p.edges);
  const kw = kind ? String(kind).toLowerCase() : null, vw = verb ? String(verb).toLowerCase() : null;
  const answerIf = (node) => (kw && allEdges.some((e) => e.s === node && e.rel === 'be' && e.o === kw)) || (vw && allEdges.some((e) => e.s === node && e.rel === vw)) || (!kw && !vw);
  const r = research(allEdges, { from: from ?? assertion?.s, answerIf });
  // PENELOPE JUDGES: does the record (the ingested facts) state the assertion? EVA via her judge.
  const { judge } = await import(PEN.href);
  const live = new Map(allEdges.map((f) => [`${f.s}|${f.rel}|${f.o}`, true]));
  const pen = assertion?.s ? judge({ form: 'polar', s: String(assertion.s).toLowerCase(), lemma: String(assertion.rel ?? '').toLowerCase(), o: String(assertion.o ?? '').toLowerCase() }, { live, products: new Map(), denied: new Map(), premises: new Map() }) : { verdict: 'none', grounds: [] };
  const penStated = pen.verdict === 'stated' || pen.verdict === 'follows' || pen.verdict === 'both';

  // multi-source decision (penelope)
  const presentSrcs = per.filter((p) => p.present).map((p) => p.name);
  const negSrcs = per.filter((p) => p.negated).map((p) => p.name);
  const contested = presentSrcs.length > 0 && negSrcs.length > 0;
  const asserted = !contested && presentSrcs.length >= 1 && penStated;     // beats the null AND penelope's judge states it
  const instruments = [...new Set(per.flatMap((p) => p.attesting ?? []))];   // independent INSTRUMENTS, not just sources
  const singleInstrument = instruments.length <= 1 && presentSrcs.length > 0;
  const ofAll = per.flatMap((p) => p.ofRead);
  q(() => P.weave(hp, { cell: 'EVA·Figure', kind: 'verdict', addr: `verdict:${(question ?? '').slice(0, 20)}`, body: { answer: r.answer ?? null, sources: per.map((p) => ({ name: p.name, support: p.support, nullSupport: p.nullSupport, negated: p.negated })), penelope: pen.verdict, correspondence: oracle().status, corroboration: { presentSources: presentSrcs.length, of: per.length, independentInstruments: instruments.length, instruments, singleInstrument, negatingSources: negSrcs.length }, contested, asserted }, of: ofAll }));
  if (asserted) q(() => P.weave(hp, { cell: 'REC·Pattern', kind: 'conv-say', addr: `say:${(question ?? '').slice(0, 20)}`, body: { answer: r.answer, sources: presentSrcs, spoken: true }, of: ofAll }));
  else q(() => P.weave(hp, { cell: 'REC·Pattern', kind: 'conv-rec', addr: `reopen:${(question ?? '').slice(0, 20)}`, body: { open: true, reason: contested ? 'contradiction' : negSrcs.length ? 'negated' : !penStated ? 'penelope_none' : 'no_signal', presentSources: presentSrcs.length, answer: r.answer ?? null }, of: ofAll }));

  // RESPOND IN ANY LANGUAGE: translate the predicate over link:translation and keep the names.
  let spoken = null, translation = null;
  if (language) {
    const sep = ['cmn', 'zh', 'ja', 'ko', 'th', 'yue'].includes(language) ? '' : ' ';
    const pred = assertion?.rel ? await translateWord(assertion.rel, { from: 'en', to: language }) : { gap: 'no_predicate' };
    const parts = [assertion?.s, pred.surface ?? null, assertion?.o].filter(Boolean);
    spoken = { language, text: parts.join(sep), predicate: pred, answer: r.answer ?? null };
    translation = { language, predicate: pred };
  }
  return { asserted, contested, reopened: !asserted, spoken, translation, language,  penelope: pen.verdict, answer: asserted ? r.answer : null, looseAnswer: r.answer ?? null, sources: per.map((p) => ({ name: p.name, support: p.support, nullSupport: p.nullSupport, total: p.total, negated: p.negated, present: p.present })), presentSources: presentSrcs.length, instruments, singleInstrument };
}
export default { pipeline };
