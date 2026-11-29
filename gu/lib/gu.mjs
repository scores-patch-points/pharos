// gu/lib/gu.mjs: gǔ (鼓, the drum that carries a signal across a distance). The least pharos needs to ENCOUNTER a document, REASON over
// what it read and GENERATE an answer, holding none of the readers' code.
//
//   encounter  khora    chat/ingest.mjs ingestDocument: every paragraph read into the thread's fold
//   reason     khora    thread.turn (English) or thread-lang (any language with a UD parser): the question read by the language's own parser, answered from the fold's frames (janus's code is not loaded:
//                       measured, `gu pin`'s trace lists 0 janus modules; janus is a home of PRIORS only)
//   generate   penelope organs/derive-say.mjs deriveSay: a sentence the record never wrote, under a relation a giver declared composable
//
// What gu needs is MEASURED, not declared: gu.json holds the files a traced run loaded (module or data), each at its sha256, grouped by
// the checkout it lives in. Nothing is copied. Every step writes one entry to the pharos log: hashes and counts, never the words.
// ANY language khora has a codec for: the language is placed by khora's own gate (reading.js readerFor), never assumed. English is chatted with
// (thread); another language with a codec is READ (readDocument: cast, tier) and its questions are a typed gap, `no_answering_engine`, because
// no engine in the nexus answers over a non-English read yet; a language with no codec is a typed gap `no_codec`. Never English by default.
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

  const k = st.pins.khora.home, pe = st.pins.penelope.home;
  const { makeThread } = await R.importFrom(k, 'native/chat/thread.mjs');
  const { ingestDocument, askFramed } = await R.importFrom(k, 'native/chat/ingest.mjs');
  const { readerFor, readDocument } = await R.importFrom(k, 'native/reading.js');
  const { makeLangThread } = await R.importFrom(k, 'native/chat/thread-lang.mjs');
  const thread = await makeThread({ hl: 'http://127.0.0.1:1', know: null, codeRouter: null });   // no hyperlexicon service, no code router: the typed gaps stay typed

  const h = P.open(log, { dir, writer });
  for (const [kind, cell] of Object.entries(KINDS)) if (!P.hasKind(h, kind)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const basis = Object.fromEntries(Object.entries(st.pins).map(([r, p]) => [r, p.head]));
  let docAddr = null, docLang = null, docRead = null;
  const weave = (kind, body) => P.weave(h, { cell: KINDS[kind], kind, addr: docAddr ?? 'doc:none', body, basis });

  return {
    log: h,
    state: () => ({ document: docAddr, pins: Object.fromEntries(Object.entries(st.pins).map(([r, p]) => [r, p.state])), priors: priors.dir, log: h.dir }),
    /**
     * encounter(text, { lang }) -> { language, ... }. `lang` (an ISO 639-3 stem) is for a caller that already knows; otherwise khora's gate places it.
     *   eng            -> khora's ingest (the chat thread): { paragraphs, read, sentences, facts, ... }
     *   other, codec   -> khora's readDocument: { read: true, sentences, cast: [names], tier, clauseReader }; ask() on it is a typed gap
     *   no codec / undecided -> { gap }
     */
    async encounter(text, { lang = null } = {}) {
      const g = lang ? { language: lang, gap: null } : await readerFor(text, {});
      const language = g.language ?? null;
      if (g.gap) return { language, gap: { type: g.gap.gap, why: `${g.gap.detail ?? ''}${g.gap.candidate ? ` (candidate: ${JSON.stringify(g.gap.candidate)})` : ''}`.trim() } };
      docAddr = `doc:${hash(text).slice(0, 16)}`; docLang = language;
      if (language === 'eng') {
        const r = await ingestDocument(thread, text, { lang: 'eng' });
        weave('gu-encounter', { language, sha256: hash(text), paragraphs: r.paragraphs, read: r.read, sentences: r.sentences, facts: r.facts, setAside: r.setAside?.length ?? 0, gap: r.gap ?? null });
        return { language, ...r };
      }
      // a language with a UD parser has its own fold and answers (khora native/chat/thread-lang.mjs); one without is READ only (readDocument) and its questions are a typed gap
      const lt = await makeLangThread({ lang: language });
      if (!lt.gap) {
        const r = await lt.say(text); docRead = { language, thread: lt };
        weave('gu-encounter', { language, sha256: hash(text), sentences: r.sentences, facts: r.facts, answering: true });
        return { language, read: true, sentences: r.sentences, facts: r.facts, answering: true };
      }
      const r = await readDocument(text, { language, rows: true, minCharacters: 1 });
      const c = r.entry?.competency ?? r.competency ?? {};
      docRead = { language, thread: null, gap: lt.gap, tier: c.tier ?? null, clauseReader: c.clauseReader ?? null, cast: (r.cast ?? []).map((b) => b.surface).filter(Boolean) };
      weave('gu-encounter', { language, sha256: hash(text), sentences: r.sentences?.length ?? null, cast: docRead.cast.length, tier: docRead.tier, clauseReader: docRead.clauseReader, answering: false });
      return { language, read: true, sentences: r.sentences?.length ?? null, cast: docRead.cast, tier: docRead.tier, clauseReader: docRead.clauseReader, answering: false, gap: { type: lt.gap.gap, why: `${lt.gap.detail}: read, but its questions are not answered` } };
    },
    /** ask(question) -> the reply { type, text, evidence, gap? }. A question is answered in the language of the document, from its own fold; any mismatch or gap is typed. */
    async ask(question) {
      const dl = docLang ?? 'eng';
      const g = await readerFor(question, { thread: dl });
      let r;
      if (g.gap || g.language !== dl) r = { type: 'unread', handled: false, gap: g.gap?.gap ?? 'language_mismatch', language: g.language ?? null, text: `The question is ${g.language ? `in ${g.language}` : 'in a language I could not place'}; the document is ${dl}. I answer a question in the document's language only, so I have not answered.` };
      else if (dl === 'eng') r = await askFramed(thread, question);
      else if (docRead?.thread) r = await docRead.thread.ask(question);
      else r = { type: 'unread', handled: false, gap: 'no_codec', language: dl, text: `I read this document as ${dl} (tier ${docRead?.tier ?? 'unknown'}), but ${docRead?.gap?.detail ?? 'it has no UD parser'}, so I have not answered.` };
      weave('gu-turn', { q: hash(question), type: r.type ?? null, gap: r.gap ?? null, evidence: (r.evidence ?? []).length, framed: r.framed ?? false, answer: hash(r.text ?? '') });
      return r;
    },
    /** derive({ sentences, relation, giver }) -> penelope's DeriveSay@1; no giver, no licence, nothing said */
    async derive({ sentences, relation, giver = null, shape = 'adjacency' }) {
      const { deriveSay } = await R.importFrom(pe, 'organs/derive-say.mjs');
      const r = await deriveSay({ sentences, relation, giver, shape });
      weave('gu-derived', { relation, giver, said: r.said.length, refused: r.refused.map((x) => x.type), sentences: sentences.map(hash) });
      return r;
    },
  };
}
