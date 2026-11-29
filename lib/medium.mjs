// medium.mjs — the generic medium interpreter: the one function that turns
// medium-stuff into log entries, using medium-knowledge from the log.
//
// This is the bridge from world to log. It is the ONLY function that
// touches medium-stuff directly. Everything else operates on log entries.
//
//   readMedium(stuff, { codec, instruments }) -> entries[]
//
//   stuff        — the raw medium material (text, bytes, audio, etc.)
//   codec        — medium-knowledge entries from the log (kind 'codec')
//   instruments  — the medium's instrument functions (tokenize, parse, etc.)
//
// The codec entries define what an event is in this medium. The instruments
// are the (few) hand-written functions that apply the codec. The medium
// interpreter is generic: it reads codec entries, applies instruments,
// writes entries. Same function for every medium.
//
// Pure over its inputs. No IO. The caller provides the codec entries and
// the instruments; the interpreter does the fold.

/** readMedium(stuff, { codec, instruments }) -> entry[].
 *  Returns an array of entry-objects (not yet woven into a log).
 *  The caller decides whether to weave them. */
export function readMedium(stuff, { codec = [], instruments = {} } = {}) {
  const entries = [];
  const tokenize = instruments.tokenize || ((s) => String(s).split(/\s+/));
  const parse = instruments.parse || ((tokens, c) => tokens.map((t, i) => ({ token: t, pos: i })));
  const label = instruments.label || ((parsed, c) => parsed);

  const tokens = tokenize(stuff);
  const parsed = parse(tokens, codec);
  const labeled = label(parsed, codec);

  for (let i = 0; i < labeled.length; i++) {
    const item = labeled[i];
    entries.push({
      cell: item.cell || 'INS·Figure',
      kind: item.kind || 'sign',
      addr: item.addr || `medium:${i}`,
      body: item.body || item,
      of: item.of || [],
      basis: { codec: codec.map(c => c.id).filter(Boolean), medium: true },
    });
  }
  return entries;
}

/** readParam(name, entries, fallback) -> value.
 *  Reads an empirical parameter from log entries (kind 'param').
 *  Falls back to `fallback` if not found. */
export function readParam(name, entries, fallback = null) {
  const paramEntries = (entries || []).filter(e => e.kind === 'param' && e.addr === `param:${name}`);
  if (!paramEntries.length) return fallback;
  // latest by pos
  const latest = paramEntries.sort((a, b) => (b._pos ?? 0) - (a._pos ?? 0))[0];
  return latest.body?.value ?? fallback;
}

/** writeParam(name, value, cell = 'DEF·Figure') -> entry.
 *  Creates a param entry for weaving into the log. */
export function writeParam(name, value, cell = 'DEF·Figure') {
  return {
    cell, kind: 'param', addr: `param:${name}`,
    body: { name, value },
    of: [], basis: { derived: false, measured: true },
  };
}

export default { readMedium, readParam, writeParam };
