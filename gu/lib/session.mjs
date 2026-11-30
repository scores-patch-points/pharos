// session.mjs — the SURFACE orchestration of one research session (2026-11-29). Thin, general.
// It does the IO and the log; the judgment is Penelope's (organs/session.mjs), the facts are janus's,
// the reading is khora's (via Zenodotus). No benchmark parsing: any question, any turns.
//
//   clue(text)  one turn: turn-driven web search -> read -> facts -> penelope observes candidates.
//   verdict()   Penelope's ResearchSession@1: what survived, coherent_only.
// Everything is woven to pharos as append-only history (each writer's own cells).
import * as P from '../../lib/pharos.mjs';
import { retrieve } from './web.mjs';
import { edgesFromRead } from './read-edges.mjs';
const RD = new URL('../../../Zenodotus/native/reading.js', import.meta.url);
const PEN = new URL('../../../penelope/organs/session.mjs', import.meta.url);

const KINDS = { 'question': 'INS·Figure', 'search': 'SYN·Figure', 'clue': 'EVA·Figure', 'gap': 'EVA·Figure', 'fact': 'CON·Figure', 'candidate': 'REC·Pattern', 'falsify': 'EVA·Figure', 'verdict': 'REC·Pattern' };

const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
/** localAnswer(text): questions about the clock need no search. (date/time only.) */
export function localAnswer(text) {
  const t = String(text ?? '').toLowerCase().trim();
  if (!/(what|which)\s+(day|date|time)|what('s| is) the (date|time)|today'?s date|current (date|time)|what day is it|what time is it/.test(t)) return null;
  const n = new Date();
  const date = `${DAYS[n.getDay()]}, ${n.getDate()} ${MONTHS[n.getMonth()]} ${n.getFullYear()}`;
  const time = n.toLocaleTimeString();
  return { answer: /time/.test(t) ? `${time} (${date})` : date, date, time, facts: [{ s: 'today', rel: 'be', o: date.toLowerCase() }] };
}

export async function openSession({ dir, writer = 'session', cap = 3500, minSupport = 2 } = {}) {
  const { makeSession } = await import(PEN.href);
  const judge = makeSession({ minSupport });
  const h = P.open('session', { dir, writer });
  for (const [kind, cell] of Object.entries(KINDS)) if (!P.hasKind(h, kind)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const st = { question: null, turns: [], local: null };
  let seq = 0;
  const weave = (kind, body) => { try { P.weave(h, { cell: KINDS[kind] ?? 'CON·Figure', kind, addr: `${kind}:${++seq}`, body }); } catch { /* dedup */ } };

  return {
    state: st,
    setQuestion(q) { st.question = q; weave('question', { q }); return q; },
    async clue(text, { search = null, limit = 3 } = {}) {
      const turn = st.turns.length + 1;
      const local = localAnswer(text);
      if (local) { st.local = local; weave('clue', { turn, clue: text, local: local.answer }); st.turns.push({ text, pages: [], facts: 0, local: true }); return { turn, pages: [], facts: [], local: local.answer }; }
      st.local = null;   // a later, real turn supersedes a previous clock answer
      let pages = [];
      try { pages = await retrieve(search ?? text, { limit }); } catch (e) { weave('gap', { turn, clue: text, gap: 'search: ' + e.message }); }
      weave('search', { turn, clue: text, titles: pages.map((p) => p.title), sources: pages.map((p) => p.source) });
      let facts = [];
      if (pages.length) {
        const raw = pages.map((p) => `${p.title}\n${p.text}`).join('\n\n').slice(0, cap);
        try {
          const { readDocument } = await import(RD.href);
          const w = await readDocument(raw, { language: 'en', rows: true, minCharacters: 1 });
          facts = edgesFromRead(w).filter((e) => e.s && e.o).map((e) => ({ s: String(e.s).toLowerCase(), rel: String(e.rel).toLowerCase(), o: String(e.o).toLowerCase() }));
        } catch (e) { weave('gap', { turn, clue: text, gap: 'read: ' + e.message }); }
      }
      for (const f of facts) weave('fact', { ...f, turn });                 // janus's facts (CON)
      const added = judge.observe(facts, { turn, source: pages[0]?.source ?? null });   // penelope judges
      weave('candidate', { turn, added, count: judge.state().candidates });
      st.turns.push({ text, pages: pages.map((p) => p.title), facts: facts.length, added });
      weave('clue', { turn, clue: text, pages: pages.map((p) => p.title), facts: facts.length });
      return { turn, pages, facts, candidates: judge.candidates() };
    },
    /** verify({limit}): for each survivor, fetch evidence and let Penelope try to refute it — a
     *  refutation counts only if scoped (Penelope controls its own falsification). */
    async verify({ limit = 2 } = {}) {
      const out = []; const cands = judge.candidates();
      for (const sv of judge.survivors().slice(0, limit)) {
        const c = cands.find((x) => x.name === sv.name); const rel = c?.exemplar?.rel;
        const query = [sv.name, rel].filter(Boolean).join(' ');
        let pages = []; try { pages = await retrieve(query, { limit: 2 }); } catch (e) { weave('gap', { clue: query, gap: 'verify_search: ' + e.message }); }
        const text = pages.map((p) => `${p.title}\n${p.text}`).join('\n').slice(0, cap);
        const res = judge.falsify(sv.name, text);
        weave('falsify', { name: sv.name, query, refuted: !!res.refuted, scoped: res.scoped ?? null, why: res.why ?? null });
        out.push({ name: sv.name, query, ...res });
      }
      return out;
    },
    refute(name, why) { const c = judge.refute(name, why); weave('candidate', { refuted: name, why }); return c; },
    candidates() { return judge.candidates(); },
    survivors() { return judge.survivors(); },
    answer() { return st.local?.answer ?? judge.answer(); },
    verdict() { const v = judge.verdict(); if (st.local) { v.local = true; v.answer = st.local.answer; v.why = 'answered from the system clock (no search needed)'; v.coherent_only = false; } weave('verdict', v); return v; },
    history() { return { ...st, verdict: judge.verdict() }; },
    logDir: h.dir,
  };
}
