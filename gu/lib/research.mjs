// research.mjs — the compose↔integrate loop: SYN (geometry, a path) fed OFTEN
// into EVA (the integral, a cost) until it converges (the limit: one more hop
// makes no difference).
//
// Existing pieces reused in shape:
//   · janus reasoning-flow::searchPaths scores a COMPOSITION by bits of surprise,
//     cheapest first — that is SYN integrated by cost. Here the composition is a
//     path over the log's relations (heterogeneous joins), not one record's cues.
//   · khora derivation::derive closes premises under ONE declared relation. Here
//     we join ACROSS relations on shared referents (author·novel·pseudonym).
//   · penelope converse::judge is EVA. Here EVA is the cost integral over the join.
//
// The loop: build the geometric reach (SYN), integrate the cost (EVA), stop when
// the nearest answer stops getting nearer — the difference that makes no difference.
//
// PURE. No I/O, no model. Edges are { s, rel, o } (subject, relation, object),
// normalized; the join treats a relation as traversable both ways.

const norm = (x) => String(x ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** buildGraph(edges) -> Map(node -> [{ node, rel, dir }]) — undirected adjacency. */
export function buildGraph(edges = []) {
  const g = new Map();
  const add = (a, b, rel, dir) => { if (!g.has(a)) g.set(a, []); g.get(a).push({ node: b, rel, dir }); };
  for (const e of edges) {
    const s = norm(e.s), o = norm(e.o), r = norm(e.rel);
    if (!s || !o) continue;
    add(s, o, r, "→");
    add(o, s, r, "←");
  }
  return g;
}

/** compose(graph, from, { maxHops }) -> Map(node -> { cost, path }). BFS = the
 *  integral's frontier: cost is hops (each hop one unit of accumulated distance);
 *  the first time a node is reached is its least-cost (converged) distance. */
export function compose(graph, from, { maxHops = 6 } = {}) {
  const start = norm(from);
  const seen = new Map([[start, { cost: 0, path: [] }]]);
  let frontier = [start];
  for (let hop = 1; hop <= maxHops && frontier.length; hop++) {
    const next = [];
    for (const node of frontier) {
      for (const e of graph.get(node) ?? []) {
        if (seen.has(e.node)) continue;                         // reached cheaper already: the limit
        seen.set(e.node, { cost: hop, path: [...seen.get(node).path, { from: node, rel: e.rel, dir: e.dir, to: e.node }] });
        next.push(e.node);
      }
    }
    frontier = next;
  }
  return seen;
}

/** research(edges, { from, answerIf, maxHops }) -> { answer, cost, path, converged, trace }.
 *  EVA step: among everything compose() reached, pick the NEAREST node that
 *  `answerIf(node, graph)` accepts as an answer (the criterion); if two sit at the
 *  same cost, it is CONTESTED, never picked silently. */
export function research(edges, { from, answerIf, maxHops = 6 } = {}) {
  const graph = buildGraph(edges);
  const reached = compose(graph, from, { maxHops });
  const candidates = [];
  for (const [node, info] of reached) { if (node === norm(from)) continue; if (answerIf && answerIf(node, graph)) candidates.push({ node, ...info }); }
  candidates.sort((a, b) => a.cost - b.cost);
  const trace = candidates.map((c) => ({ node: c.node, cost: c.cost }));
  if (!candidates.length) return { answer: null, cost: null, path: [], converged: true, ties: [], trace };
  const best = candidates[0].cost;
  const ties = candidates.filter((c) => c.cost === best);
  return { answer: ties.length === 1 ? candidates[0].node : null, contested: ties.length > 1, ties: ties.map((t) => t.node), cost: best, path: candidates[0].path, converged: true, trace };
}


// ── concepts (INS·Pattern): a candidate can be typed by kind membership, not
//    only by a verb edge. A concept is { kind, members:[...] } — the INS·Pattern
//    "admit" of the material. ───────────────────────────────────────────────
export const normNode = norm;
/** memberOf(concepts, kind) -> (node) => bool. A candidate is an answer of KIND if it
 *  is a member of that INS·Pattern concept. For a role-kind (`<verb>-subject`), the
 *  verb matches by STEM, so an edge label "manages" answers a question verb "manage". */
export function memberOf(concepts, kind) {
  const want = norm(kind);
  const parse = (k) => { const m = /^(.*)-(subject|object)$/.exec(norm(k)); return m ? { verb: m[1], role: m[2] } : null; };
  const w = parse(want);
  const stem = (v) => v.replace(/(?:es|s|ed|ing)$/, "");
  const set = new Set();
  for (const c of concepts ?? []) {
    const k = parse(c.kind);
    const match = w
      ? (k ? k.role === w.role && (k.verb === w.verb || k.verb.startsWith(w.verb) || w.verb.startsWith(k.verb) || stem(k.verb) === stem(w.verb)) : false)
      : norm(c.kind) === want;
    if (match) for (const m of c.members ?? []) set.add(norm(m));
  }
  return (node) => set.has(norm(node));
}

export default { buildGraph, compose, research, normNode, memberOf, induceConcepts, knownEntity };

// ── INS·Pattern induction: a kind is EARNED from the material's own roles. ──
/** induceConcepts(edges) -> [{ kind, members, basis }]. For each relation, the set
 *  of its subjects is the kind `<rel>-subject` and its objects `<rel>-object`:
 *  exactly "instantiate the kind's members from the material" (INS·Pattern admit). */
export function induceConcepts(edges = []) {
  const byRel = new Map();
  const slot = (r) => { if (!byRel.has(r)) byRel.set(r, { subj: new Set(), obj: new Set() }); return byRel.get(r); };
  for (const e of edges) { const r = norm(e.family ?? e.rel), s = norm(e.s), o = norm(e.o); if (!r || !s || !o) continue; const x = slot(r); x.subj.add(s); x.obj.add(o); }
  const out = [];
  for (const [r, { subj, obj }] of byRel) {
    out.push({ kind: `${r}-subject`, members: [...subj], basis: `subject of ${r}` });
    out.push({ kind: `${r}-object`, members: [...obj], basis: `object of ${r}` });
  }
  return out;
}

/** knownEntity(question) -> the proper-noun run in a question ("Currer Bell"), a
 *  default start node for the join. Not a parser; a disclosed heuristic. */
export function knownEntity(question) {
  const m = /([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)+)/u.exec(String(question ?? ""));
  return m ? m[1] : null;
}
