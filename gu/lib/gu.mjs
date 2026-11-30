// gu/lib/gu.mjs: gǔ (鼓, the drum that carries a signal across a distance). The least pharos needs to ENCOUNTER a document, REASON over
import { runResearch } from './research-run.mjs';
import { retrieve } from './web.mjs';
import { knownEntity, induceConcepts } from './research.mjs';
import { edgesFromRead, factsFromRead } from './read-edges.mjs';
import { verbFacts, nominalFacts, copulaFacts } from './swarm.mjs';
// what it read and GENERATE an answer, holding none of the readers' code.
//
//   THE PIPELINE (English, default): penelope organs/converse.mjs: READ (khora readDocument) -> HEAR (statements become premises) -> DEF (the asker's declared relation) -> SYN (the derivation floor
//              closes the premises) -> EVA (stated / follows / denied / none) -> REC -> SAY (the answer WRITTEN from a meaning record). One door, so gu reaches it through reach.mjs like the rest.
//   encounter  khora    chat/ingest.mjs ingestDocument: every paragraph read into the thread's fold (the fallback and other languages)
//   reason     khora    thread.turn (English) or thread-lang (any language with a UD parser): the question read by the language's own parser, answered from the fold's frames (janus's code is not loaded:
//                       measured, `gu pin`'s trace lists 0 janus modules; janus is a home of PRIORS only)
//   generate   penelope organs/derive-say.mjs deriveSay: a sentence the record never wrote, under a relation a giver declared composable
//
// What gu needs is MEASURED, not declared: gu.json holds the files a traced run loaded (module or data), each at its sha256, grouped by
// the checkout it lives in. Nothing is copied. Every step writes one entry to the pharos log: hashes and counts, never the words.
// ANY language khora has a UD parser for: the language is placed by khora's own gate (reading.js readerFor), never assumed. English has the full thread; another language with a
// parser has its own fold and answers (thread-lang.mjs). A language with none is a typed gap: `no_codec`, or `codec_not_vendored` when its codec is catalogued but not built here. Never English by default.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as R from './reach.mjs';
import * as P from '../../lib/pharos.mjs';

export { GuGap } from './reach.mjs';
const hash = (s) => crypto.createHash('sha256').update(String(s ?? '')).digest('hex');
const KINDS = { 'gu-encounter': 'INS·Figure', 'gu-turn': 'CON·Figure', 'gu-derived': 'SYN·Pattern' };   // reading is Existence, what an answer rests on is Structure, a said consequence a pattern

/** status(): every pinned file checked and the priors home found, without importing anything. Never throws. */
export function status(opts = {}) {
  const m = R.readManifest(opts.manifest);
  const pins = Object.fromEntries(Object.entries(m.pins).map(([repo, pin]) => [repo, R.check(repo, pin, opts)]));
  let priors; try { priors = { state: 'found', ...R.priors(m.priors, opts) }; } catch (e) { priors = { state: 'absent', why: e.why ?? String(e), tried: e.tried ?? [] }; }
  if (priors.state === 'found') { const drift = R.checkFiles(priors.dir, m.priors.files); if (Object.keys(drift).length) priors = { ...priors, state: 'drift', drift }; }
  const ok = Object.values(pins).every((p) => p.state === 'pinned' || p.state === 'entry-match') && priors.state === 'found';
  return { ok, pins, priors };
}

/** pin(): run the scenario under the trace hook and rewrite gu.json from what it loaded. A deliberate act, like `pharos ack`. */
export function pin(opts = {}) {
  const file = opts.manifest ?? R.MANIFEST_FILE; const m = R.readManifest(file);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gu-trace-')), 'trace.json');
  const priorsDir = R.priors(m.priors, opts).dir;   // the scenario reads several languages, so the trace sees which priors each one really loads
  const here = path.dirname(new URL(import.meta.url).pathname);
  execFileSync(process.execPath, ['--import', path.join(here, 'trace-hook.mjs'), path.join(here, 'scenario.mjs')], { env: { ...process.env, GU_TRACE_OUT: out, KHORA_PRIORS_DIR: priorsDir }, stdio: ['ignore', 'ignore', 'inherit'] });
  const loaded = JSON.parse(fs.readFileSync(out, 'utf8'));
  const homes = Object.keys(m.pins).map((r) => [r, R.homeOf(r, opts).home]);
  const pins = {}; const priorFiles = {};
  for (const f of loaded) {
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    if (path.dirname(f) === priorsDir) { priorFiles[path.basename(f)] = R.sha256(fs.readFileSync(f)); continue; }
    const h = homes.find(([, home]) => f.startsWith(home + path.sep)); if (!h) continue;   // pharos's own files and node's are not pinned
    if ((m.unpinned ?? []).some((u) => u.repo === h[0] && path.relative(h[1], f).startsWith(u.prefix))) continue;
    (pins[h[0]] ??= {})[path.relative(h[1], f)] = R.sha256(fs.readFileSync(f));
  }
  for (const [repo, p] of Object.entries(m.pins)) {
    const files = pins[repo] ?? {};
    if (!Object.keys(files).length) { delete m.pins[repo]; continue; }   // a sibling the run never loaded is not needed, so it is not pinned
    p.commit = R.gitHead(R.homeOf(repo, opts).home); p.files = Object.fromEntries(Object.entries(files).sort());
  }
  m.priors.files = Object.fromEntries(Object.entries(priorFiles).sort());
  fs.writeFileSync(file, JSON.stringify(m, null, 1) + '\n');
  return { ...Object.fromEntries(Object.entries(m.pins).map(([r, p]) => [r, Object.keys(p.files).length])), priors: m.priors.contains.length };
}

/**
 * openGu({ dir, log, writer, allowDrift }) -> { encounter, ask, derive, state }
 * Refuses (GuGap) when a pinned checkout is absent, a pinned file drifted, or the priors are not found; each refusal says how to fix it.
 */
export async function openGu({ log = 'gu', dir = undefined, writer = 'gu', allowDrift = false, ...opts } = {}) {
  const m = R.readManifest(opts.manifest); const st = status(opts);
  for (const [repo, p] of Object.entries(st.pins)) {
    if (p.state === 'absent') throw new R.GuGap(`${repo}-absent`, `no ${repo} checkout (looked: ${p.tried.join(' | ')}). ${p.how}`, { repo });
    if (p.state === 'drift' && !allowDrift) throw new R.GuGap(`${repo}-drift`, `${repo}: ${Object.entries(p.drift).slice(0, 4).map(([f, s]) => `${f} ${s}`).join(', ')}${Object.keys(p.drift).length > 4 ? ', ...' : ''} differ from the pin. Read the change, then \`node gu/bin/gu.mjs pin\`, or pass allowDrift.`, { repo, drift: p.drift });
  }
  const priors = R.priors(m.priors, opts);
  if (st.priors.state === 'drift' && !allowDrift) throw new R.GuGap('priors-drift', `priors differ from the pin: ${Object.keys(st.priors.drift).join(', ')}`, { drift: st.priors.drift });
  (opts.env ?? process.env).KHORA_PRIORS_DIR = priors.dir;   // khora's prior door reads its home once, at load: set it before the first import

  const k = st.pins.Zenodotus.home, pe = st.pins.penelope.home;   // the reader/codecs live in Zenodotus
  const { makeThread } = await R.importFrom(k, 'native/chat/thread.mjs');
  const { ingestDocument, askFramed } = await R.importFrom(k, 'native/chat/ingest.mjs');
  const { readerFor, readDocument } = await R.importFrom(k, 'native/reading.js');
  const { makeLangThread } = await R.importFrom(k, 'native/chat/thread-lang.mjs');
  const { openConversation } = await R.importFrom(pe, 'organs/converse.mjs');   // penelope's whole spine in one door: read (khora), relate (the derivation floor), DEF, EVA, REC, SAY
  const thread = await makeThread({ hl: 'http://127.0.0.1:1', know: null, codeRouter: null });   // no hyperlexicon service, no code router: the typed gaps stay typed

  const h = P.open(log, { dir, writer });
  for (const [kind, cell] of Object.entries(KINDS)) if (!P.hasKind(h, kind)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const basis = Object.fromEntries(Object.entries(st.pins).map(([r, p]) => [r, p.head]));
  let docAddr = null, docLang = null, docRead = null, docText = null, conv = null, convDefs = [], foldReady = false;
  const weave = (kind, body) => P.weave(h, { cell: KINDS[kind], kind, addr: docAddr ?? 'doc:none', body, basis });

  return {
    log: h,
    state: () => ({ document: docAddr, pins: Object.fromEntries(Object.entries(st.pins).map(([r, p]) => [r, p.state])), priors: priors.dir, log: h.dir }),
    /**
     * encounter(text, { lang }) -> { language, ... }. `lang` (an ISO 639-3 stem) is for a caller that already knows; otherwise khora's gate places it.
     *   eng            -> khora's ingest (the chat thread): { paragraphs, read, sentences, facts, ... }
     *   other, parser  -> khora's thread-lang fold: { read: true, sentences, facts, answering: true }
     *   no parser / undecided -> { gap }
     */
    async encounter(text, { lang = null } = {}) {
      const g = lang ? { language: lang, gap: null } : await readerFor(text, {});
      const language = g.language ?? null;
      if (g.gap) return { language, gap: { type: g.gap.gap, why: `${g.gap.detail ?? ''}${g.gap.candidate ? ` (candidate: ${JSON.stringify(g.gap.candidate)})` : ''}`.trim() } };
      docAddr = `doc:${hash(text).slice(0, 16)}`; docLang = language;
      if (language === 'eng') {
        // THE PIPELINE: every paragraph is a turn of penelope's conversation: khora reads it, the derivation floor relates it, and what it states becomes a premise on the ledger.
        conv = await openConversation({ minCharacters: 1 }); docText = text; foldReady = false;
        const paragraphs = text.split('\n').reduce((o, l) => { if (l.trim() === '') o.push([]); else (o.length ? o[o.length - 1] : (o[0] = [])).push(l.trim()); return o; }, []).filter((x) => x.length).map((x) => x.join(' '));
        const refused = [], gaps = new Set();
        const first = convDefs.splice(0); let n = 0;
        for (const para of paragraphs) { const r = await conv.turn(para, { acts: n++ === 0 ? first : [] }); for (const x of r.refused ?? []) refused.push(x.type); for (const g of r.gaps ?? []) gaps.add(g.gap); }
        const premises = conv.state.premises.size;
        weave('gu-encounter', { language, sha256: hash(text), via: 'pipeline', paragraphs: paragraphs.length, premises, refused: [...new Set(refused)], gaps: [...gaps] });
        return { language, via: 'pipeline', paragraphs: paragraphs.length, premises, refused: [...new Set(refused)], gaps: [...gaps] };
      }
      // a language with a UD parser has its own fold and answers (khora native/chat/thread-lang.mjs). The gate above refuses a language with none, so this gap is the same fact seen twice.
      const lt = await makeLangThread({ lang: language });
      if (lt.gap) return { language, gap: { type: lt.gap.gap, why: lt.gap.detail } };
      const r = await lt.say(text); docRead = { language, thread: lt };
      weave('gu-encounter', { language, sha256: hash(text), sentences: r.sentences, facts: r.facts, answering: true });
      return { language, read: true, sentences: r.sentences, facts: r.facts, answering: true };
    },
    /** define({ relation, shape, giver }): the asker declares a relation composable (adjacency or transitive), with a giver; the pipeline composes over it from the next turn on. */
    define(def) { convDefs = [...convDefs, { act: 'define', ...def }]; return convDefs.length; },
    /**
     * ask(question, { via, fallback }) -> the reply { type, text, via, ... }.
     *   English, via 'pipeline' (default): penelope's conversation. The verdict is stated, follows, denied, both or none (open world: none is never "no"); the sentence is WRITTEN from a meaning record.
     *   when the pipeline has nothing to say and `fallback` (default true): khora's fold answers instead, and the reply says via: 'fold'. Never silent about which one answered.
     *   another language: its own fold (khora thread-lang), via: 'fold'. A question in another language than the document is a typed gap.
     */
    async ask(question, { via = 'pipeline', fallback = true } = {}) {
      const dl = docLang ?? 'eng';
      const g = await readerFor(question, { thread: dl });
      let r;
      if (g.gap || g.language !== dl) r = { type: 'unread', handled: false, gap: g.gap?.gap ?? 'language_mismatch', language: g.language ?? null, text: `The question is ${g.language ? `in ${g.language}` : 'in a language I could not place'}; the document is ${dl}. I answer a question in the document's language only, so I have not answered.` };
      else if (dl === 'eng') {
        if (via === 'pipeline' && conv) {
          const t = await conv.turn(question, { acts: convDefs.splice(0) });   // a definition applies once, on the next turn
          const said = (t.said ?? []).filter((x) => !x.void && x.text?.length);
          if (said.length) r = { type: 'answer', handled: true, via: 'pipeline', text: said.map((x) => x.text.join(' ')).join(' '), verdict: said.map((x) => x.kind), evidence: said.map((x) => x.addr), grounds: said.flatMap((x) => x.grounds ?? []), premises: t.premises ?? [], products: (t.products ?? []).length, refused: (t.refused ?? []).map((x) => x.type) };
          else r = { type: 'unread', handled: false, via: 'pipeline', gap: 'pipeline_none', text: 'Nothing said in the document supports an answer (the world is open: that is not "no").', refused: (t.refused ?? []).map((x) => x.type) };
        }
        if (via === 'fold' || (r?.gap === 'pipeline_none' && fallback)) {
          if (!foldReady && docText) { await ingestDocument(thread, docText, { lang: 'eng' }); foldReady = true; }   // khora's fold is built only when something asks for it
          const f = await askFramed(thread, question); r = { ...f, via: 'fold', ...(via === 'pipeline' ? { note: 'the pipeline found nothing; khora\'s fold answered' } : {}) };
        }
      } else if (docRead?.thread) r = { ...(await docRead.thread.ask(question)), via: 'fold' };
      else r = { type: 'unread', handled: false, gap: 'no_document', language: dl, text: 'No document in that language has been read, so I have not answered.' };
      if (!r) r = { type: 'unread', handled: false, gap: 'document_not_read', text: 'I have not read a document, so I have not answered.' };
      weave('gu-turn', { q: hash(question), via: r.via ?? null, type: r.type ?? null, gap: r.gap ?? null, verdict: r.verdict ?? null, evidence: (r.evidence ?? []).length, framed: r.framed ?? false, answer: hash(r.text ?? '') });
      return r;
    },
    /** derive({ sentences, relation, giver }) -> penelope's DeriveSay@1; no giver, no licence, nothing said */
    async derive({ sentences, relation, giver = null, shape = 'adjacency' }) {
      const { deriveSay } = await R.importFrom(pe, 'organs/derive-say.mjs');
      const r = await deriveSay({ sentences, relation, giver, shape });
      weave('gu-derived', { relation, giver, said: r.said.length, refused: r.refused.map((x) => x.type), sentences: sentences.map(hash) });
      return r;
    },
    /** research({ text, question, verb, from }) -> the compose<->integrate answer, woven.
     *  Reads the text to fact edges, INDUCES concepts (INS·Pattern), joins+converges
     *  (SYN/EVA), and AUTHORS the thought (REC·Pattern) `of:` the question. Auditable, not spoken. */
    async research({ text, question = {}, verb = null, from = null, concepts = [] } = {}) {
      const w = await readDocument(String(text ?? ''), { language: 'en', rows: true, minCharacters: 1 });
      const edges = edgesFromRead(w);
      return runResearch({ dir: h.dir, question: { qid: question.qid ?? null, text: question.text ?? null, verb, from, source: question.source ?? 'research' }, evidence: edges, concepts });
    },
    /** researchWeb({ question, verb, from }) -> retrieve evidence from the open web,
     *  read it, then the same induced-concept join + converge + thought weave. */
    async researchWeb({ question, qid = null, verb = null, from = null } = {}) {
      const pages = await retrieve(question, { limit: 2 });
      if (!pages.length) return { answer: null, gap: 'no_evidence', question };
      const text = pages.map((p) => `${p.title}\n${p.text}`).join('\n\n');
      const w = await readDocument(text, { language: 'en', rows: true, minCharacters: 1 });
      const edges = edgesFromRead(w);
      const start = from ?? knownEntity(question);
      return runResearch({ dir: h.dir, question: { qid, text: question, verb, from: start, source: 'web', cites: pages.map((p) => `wikipedia:${p.title}`) }, evidence: edges });
    },
    /** ingest({ text, source }) -> READ the whole thing ONCE: read through the codec,
     *  extract typed facts + kinds, and WEAVE them to the log. Query later, no re-read. */
    async ingest({ text, source = null } = {}) {
      const w = await readDocument(String(text ?? ''), { language: 'en', rows: true, minCharacters: 1 });
      // many EYES attest each fact: verb / nominal / copula parsers of the same rows
      const byEye = { verb: verbFacts(w), nominal: nominalFacts(w), copula: copulaFacts(w) };
      const byKey = new Map();
      for (const [eye, fs] of Object.entries(byEye)) for (const f of fs) { const k = `${f.s}|${f.rel}|${f.o}`; if (!byKey.has(k)) byKey.set(k, { ...f, eyes: new Set() }); byKey.get(k).eyes.add(eye); }
      const facts = [...byKey.values()];
      try { P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:fact', body: { name: 'fact', cell: 'CON·Figure' } }); } catch { /* exists */ }
      let woven = 0;
      for (const f of facts) {
        try { P.weave(h, { cell: 'CON·Figure', kind: 'fact', addr: `fact:${f.rel}:${f.s}:${f.o}`, body: { s: f.s, rel: f.rel, o: f.o, eyes: [...f.eyes], support: f.eyes.size, source }, basis: { from: source } }); woven++; } catch { /* dedup */ }
      }
      const concepts = induceConcepts(facts.map((f) => ({ s: f.s, rel: f.rel, o: f.o })));
      for (const c of concepts) {
        try { P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${c.kind}`, body: { name: c.kind, cell: 'INS·Pattern' } }); } catch { /* exists */ }
        try { P.weave(h, { cell: 'INS·Pattern', kind: c.kind, addr: `concept:${c.kind}`, body: { kind: c.kind, members: c.members, basis: c.basis } }); } catch { /* exists */ }
      }
      return { facts: woven, multiEye: facts.filter((f) => f.eyes.size >= 2).length, singleEye: facts.filter((f) => f.eyes.size === 1).length, concepts: concepts.length };
    },
    /** query({ question, verb, from }) -> answer over WHAT IS IN THE LOG. Folds the
     *  ingested facts + concepts and runs the join/converge. No reading. */
    async query({ question, verb = null, from = null, kind = null, smell = false } = {}) {
      const entries = P.fold(h).entries;
      let edges = entries.filter((e) => e.kind === 'fact').map((e) => ({ s: e.body.s, rel: e.body.rel, o: e.body.o }));
      const concepts = entries.filter((e) => e.cell === 'INS·Pattern').map((e) => ({ kind: e.kind, members: e.body?.members ?? [] }));
      let smellInfo = null;
      if (smell && edges.length) {                       // semantic smell: keep what the question smells like
        const { rank } = await import('./smell.mjs');
        const r = await rank(question, edges, { textOf: (f) => `${f.s} ${String(f.rel).replace(/_/g, ' ')} ${f.o}` });
        edges = r.keep; smellInfo = { bar: r.bar, kept: r.keep.length, of: r.scored.length };
      }
      const res = runResearch({ dir: h.dir, question: { qid: null, text: question, verb, from: from ?? knownEntity(question), source: 'query' }, evidence: edges, concepts });
      return smellInfo ? { ...res, smell: smellInfo } : res;
    },
  };
}
