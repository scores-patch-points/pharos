// phaseposts.mjs — the 27 acts of transformation.
//
// These are the PRIMITIVES of the system. Not the 5 log operations (those are
// substrate-level). Not the 9 operators (those are classifications). The 27
// phaseposts are the acts themselves: each one transforms input to output,
// typed by its cell (operator × grain).
//
// Each phasepost is a function: (input, context) -> { output, cell }.
// The function is the act. The cell is the type. The output is the result.
//
// Each phasepost is implemented as a composition of substrate primitives
// (make, merge, cut, followOf, count) and/or other phaseposts. The phaseposts
// form a recursive system: complex acts compose simpler acts.
//
// The 3 definitions (modes, domains, grains) generate the 27 cells.
// The 27 phaseposts are the acts at those cells.
// Organs are recipes (sequences) of phaseposts.
// The generator compiles recipes to functions.

import { make, merge, cut, followOf, count } from './primitives.mjs';
import { cellOf } from './cube.mjs';
import { cellStringToGlyph, normalizeCell } from './glyph.mjs';

// Helper: stamp an output with its cell
function stamp(output, op, grain) {
  return { ...output, _cell: cellOf(op, grain), _glyph: cellStringToGlyph(cellOf(op, grain)), _derived: false };
}

// ── NUL (Differentiate, Existence) ────────────────────────────────

/** NUL·Ground: clear the ground — remove everything, start fresh. */
export function nulGround(input, ctx = {}) {
  const { entries = [] } = input;
  const { kept, removed } = cut(entries, () => true);
  return stamp({ kept, removed, ground: [] }, 'NUL', 'Ground');
}

/** NUL·Figure: differentiate a figure — mark something as distinct. */
export function nulFigure(input, ctx = {}) {
  const { thing, ground = [] } = input;
  const entry = make('NUL·Figure', 'differentiated', `diff:${thing}`, { thing, distinct: true }, []);
  return stamp({ entry, differentiated: thing }, 'NUL', 'Figure');
}

/** NUL·Pattern: induce a kind — challenge a declared kind membership. */
export function nulPattern(input, ctx = {}) {
  const { members = [], declared = [] } = input;
  const unknown = members.filter(m => !declared.includes(m));
  const { kept, removed } = cut(members, m => declared.includes(m));
  return stamp({ unknown, known: kept, challenged: unknown.length }, 'NUL', 'Pattern');
}

// ── SIG (Relate, Existence) ───────────────────────────────────────

/** SIG·Ground: settle — name what's absent as questions. */
export function sigGround(input, ctx = {}) {
  const { absent = [] } = input;
  const questions = absent.map((a, i) => make('SIG·Ground', 'question', `q:${i}`, { question: `what would settle ${a}?`, target: a }, []));
  return stamp({ questions, settled: [] }, 'SIG', 'Ground');
}

/** SIG·Figure: cast — bind referents (who-did-what). */
export function sigFigure(input, ctx = {}) {
  const { mentions = [], referents = [] } = input;
  const bindings = mentions.map((m, i) => ({ mention: m, referent: referents[i] || null, bound: !!referents[i] }));
  const bound = bindings.filter(b => b.bound);
  return stamp({ bindings, boundCount: bound.length }, 'SIG', 'Figure');
}

/** SIG·Pattern: trace — sign kinds provisionally. */
export function sigPattern(input, ctx = {}) {
  const { population = [], features = [] } = input;
  const candidates = population.map(p => ({ item: p, features: features.filter(f => p[f]) }));
  return stamp({ candidates, provisional: true }, 'SIG', 'Pattern');
}

// ── INS (Generate, Existence) ─────────────────────────────────────

/** INS·Ground: cultivate — generate ground where none exists. */
export function insGround(input, ctx = {}) {
  const { material = null } = input;
  const ground = material ? make('INS·Ground', 'ground', 'ground:0', { source: material, cultivated: true }, []) : null;
  return stamp({ ground, cultivated: !!ground }, 'INS', 'Ground');
}

/** INS·Figure: make — birth (create a referent). */
export function insFigure(input, ctx = {}) {
  const { subject, properties = {} } = input;
  const entry = make('INS·Figure', 'being', `being:${subject}`, { subject, ...properties, born: true }, []);
  return stamp({ entry, born: subject }, 'INS', 'Figure');
}

/** INS·Pattern: compose — instantiate a known procedure. */
export function insPattern(input, ctx = {}) {
  const { procedure, material } = input;
  const instance = make('INS·Pattern', 'instance', `instance:${procedure}`, { procedure, material, composed: true }, []);
  return stamp({ instance, composed: true }, 'INS', 'Pattern');
}

// ── SEG (Differentiate, Structure) ────────────────────────────────

/** SEG·Ground: clear extent — define the space to cover. */
export function segGround(input, ctx = {}) {
  const { extent, units } = input;
  return stamp({ extent, units, declared: true }, 'SEG', 'Ground');
}

/** SEG·Figure: patch — cut a span out of an artifact. */
export function segFigure(input, ctx = {}) {
  const { artifact, find, add = '' } = input;
  const patched = artifact.replace(find, add);
  return stamp({ patched, cut: find, added: add }, 'SEG', 'Figure');
}

/** SEG·Pattern: unravel — cut a network at its seams. */
export function segPattern(input, ctx = {}) {
  const { network = [], seams = [] } = input;
  const { kept, removed } = cut(network, item => seams.includes(item));
  return stamp({ components: [kept], seams: removed, cut: true }, 'SEG', 'Pattern');
}

// ── CON (Relate, Structure) ───────────────────────────────────────

/** CON·Ground: tend field — maintain the connective ground. */
export function conGround(input, ctx = {}) {
  const { field = [], updates = [] } = input;
  const merged = merge([...field, ...updates]);
  return stamp({ field: merged, maintained: true }, 'CON', 'Ground');
}

/** CON·Figure: bind — subject-verb-object edges. */
export function conFigure(input, ctx = {}) {
  const { subject, verb, object } = input;
  const edge = make('CON·Figure', 'relation', `rel:${subject}:${verb}:${object}`, { subject, verb, object, bound: true }, []);
  return stamp({ edge, bound: true }, 'CON', 'Figure');
}

/** CON·Pattern: bind network — recurring arrangements. */
export function conPattern(input, ctx = {}) {
  const { arrangements = [], floor = 2 } = input;
  const recurring = arrangements.filter(a => (a.count || 0) >= floor);
  return stamp({ recurring, floor, bound: recurring.length }, 'CON', 'Pattern');
}

// ── SYN (Generate, Structure) ─────────────────────────────────────

/** SYN·Ground: compile — sediment readings into ground. */
export function synGround(input, ctx = {}) {
  const { readings = [] } = input;
  const compiled = merge(readings);
  return stamp({ compiled, sedimented: true }, 'SYN', 'Ground');
}

/** SYN·Figure: hear — fold a re-sighting into the same note. */
export function synFigure(input, ctx = {}) {
  const { note, resighting } = input;
  const folded = make('SYN·Figure', 'note', note?.addr || 'note:0', { ...note?.body, ...resighting, witnesses: [...(note?.body?.witnesses || []), resighting], folded: true }, note?.of || []);
  return stamp({ folded, heard: true }, 'SYN', 'Figure');
}

/** SYN·Pattern: chain — link relations to neighbors. */
export function synPattern(input, ctx = {}) {
  const { relations = [], neighbors = [] } = input;
  const chained = relations.map((r, i) => ({ ...r, neighbor: neighbors[i] || null, chained: true }));
  return stamp({ chained, linked: true }, 'SYN', 'Pattern');
}

// ── DEF (Differentiate, Interpretation) ───────────────────────────

/** DEF·Ground: frame — define the interpretive ambient. */
export function defGround(input, ctx = {}) {
  const { constitution, compiled } = input;
  return stamp({ frame: constitution || compiled, defined: true }, 'DEF', 'Ground');
}

/** DEF·Figure: prior — check a claim against priors. */
export function defFigure(input, ctx = {}) {
  const { claim, priors = [] } = input;
  const matching = priors.filter(p => p.claim === claim);
  return stamp({ claim, matching, checked: matching.length > 0 }, 'DEF', 'Figure');
}

/** DEF·Pattern: declare — acquire candidate declarations. */
export function defPattern(input, ctx = {}) {
  const { candidates = [], tier = 'CANDIDATE' } = input;
  const declared = candidates.map(c => ({ ...c, tier, declared: true }));
  return stamp({ declared, tier }, 'DEF', 'Pattern');
}

// ── EVA (Relate, Interpretation) ──────────────────────────────────

/** EVA·Ground: atmosphere — meter the reader's ground. */
export function evaGround(input, ctx = {}) {
  const { discourse = [], threshold = 0.5 } = input;
  const above = discourse.filter(d => (d.surprise || 0) > threshold);
  return stamp({ above, threshold, metered: true }, 'EVA', 'Ground');
}

/** EVA·Figure: judge — judge a figure through a lens. */
export function evaFigure(input, ctx = {}) {
  const { figure, lens, ground } = input;
  const verdict = figure && ground ? 'stated' : 'none';
  return stamp({ figure, verdict, judged: true }, 'EVA', 'Figure');
}

/** EVA·Pattern: standing — evaluate across witnesses. */
export function evaPattern(input, ctx = {}) {
  const { witnesses = [], claim } = input;
  const agree = witnesses.filter(w => w.verdict === 'agree').length;
  const disagree = witnesses.filter(w => w.verdict === 'disagree').length;
  const standing = agree > disagree ? 'AGREE' : disagree > agree ? 'DISAGREE' : 'UNDETERMINED';
  return stamp({ standing, agree, disagree, evaluated: true }, 'EVA', 'Pattern');
}

// ── REC (Generate, Interpretation) ────────────────────────────────

/** REC·Ground: regime — re-zero the ambient. */
export function recGround(input, ctx = {}) {
  const { boundaries = [] } = input;
  return stamp({ boundaries, rezeroed: true }, 'REC', 'Ground');
}

/** REC·Figure: rezero — concede and birth new ground. */
export function recFigure(input, ctx = {}) {
  const { complaint, currentGround } = input;
  const newGround = make('REC·Figure', 'ground', `ground:new`, { complaint, previous: currentGround, rezeroed: true }, []);
  return stamp({ newGround, conceded: true }, 'REC', 'Figure');
}

/** REC·Pattern: reshape — re-zero the space itself. */
export function recPattern(input, ctx = {}) {
  const { space, finding } = input;
  const reshaped = { ...space, extent: finding?.extent || space?.extent, reshaped: true };
  return stamp({ reshaped, conceded: true }, 'REC', 'Pattern');
}

// ── Registry ──────────────────────────────────────────────────────

export const PHASEPOSTS = Object.freeze({
  'NUL·Ground': nulGround, 'NUL·Figure': nulFigure, 'NUL·Pattern': nulPattern,
  'SIG·Ground': sigGround, 'SIG·Figure': sigFigure, 'SIG·Pattern': sigPattern,
  'INS·Ground': insGround, 'INS·Figure': insFigure, 'INS·Pattern': insPattern,
  'SEG·Ground': segGround, 'SEG·Figure': segFigure, 'SEG·Pattern': segPattern,
  'CON·Ground': conGround, 'CON·Figure': conFigure, 'CON·Pattern': conPattern,
  'SYN·Ground': synGround, 'SYN·Figure': synFigure, 'SYN·Pattern': synPattern,
  'DEF·Ground': defGround, 'DEF·Figure': defFigure, 'DEF·Pattern': defPattern,
  'EVA·Ground': evaGround, 'EVA·Figure': evaFigure, 'EVA·Pattern': evaPattern,
  'REC·Ground': recGround, 'REC·Figure': recFigure, 'REC·Pattern': recPattern,
});

export function getPhasepost(cell) {
  const key = normalizeCell(cell); // accepts glyph (\"∅−\") or dot-form (\"NUL·Ground\")
  const fn = PHASEPOSTS[key];
  if (!fn) throw new Error(`unknown phasepost: ${cell}`);
  return fn;
}

export function listPhaseposts() {
  return Object.keys(PHASEPOSTS);
}

export default { PHASEPOSTS, getPhasepost, listPhaseposts };
