// term-shell: terminal-style commands on anything in a pharos. PORTABLE.
// No Node built-ins, no Buffer, no process, no fs, no imports. Runs in Node,
// a browser tab, a worker, or an Electron renderer. It reaches the log only
// through the adapter passed to createShell() (see below), so the same parser
// drives the Node REPL (tools/pharos-term.mjs) and a browser host (browser-store).
//
// Addressing (anything in the pharos):
//   ls cells | kinds | holons | writers | entries | doors
//   ls /cells | /kinds | /holons | /writers
//   cat <id-prefix> | <addr> | /id/<prefix> | /addr/<addr>
//   log <addr-or-id>                 the causal history of one alias, oldest first
//   diff <a> <b>                     bodies of two entries, line by line
//   fold [cell=C] [kind=K] [addr=A] [q=TEXT] [--cell C] [--kind K] [--addr A] [--q T] [--limit N]
//   find <text>            shorthand for fold q=<text>
//   status | frame | ground | doors | pwd | help | version | echo
//   weave cell=C kind=K addr=A body=JSON [of=id1,id2]   (needs adapter.weave; read-only hosts report a gap)
//
// A file address is an alias, never a path: `cat src/app.js` reads the log at
// addr `src/app.js` (leading ./ or / and trailing / are stripped, nothing is
// read from any disk). Identity is always the content hash (the entry id); the
// alias only names which history you mean. Agentic coding through this shell is
// read (cat), history (log), compare (diff) and write (weave a new entry at the
// same addr) — the old versions stay as history, nothing is overwritten.

export const TERM_VERSION = 'term-shell/1';

// ---- the EO cube, as coordinates (pinned to cube.js: 9 operators x 3 grains).
// Derived here so every host — Node, browser tab, worker, Electron renderer —
// reads the same addresses with no new adapter surface. A drift between this
// table and cells.json is a failing parity test, never a silent disagreement.
export const CUBE_OPS = Object.freeze(['NUL', 'SIG', 'INS', 'SEG', 'CON', 'SYN', 'DEF', 'EVA', 'REC']);
export const CUBE_MODES = Object.freeze(['Differentiate', 'Relate', 'Generate']);
export const CUBE_DOMAINS = Object.freeze(['Existence', 'Structure', 'Interpretation']);
export const CUBE_GRAINS = Object.freeze(['Ground', 'Figure', 'Pattern']);
const CUBE_MODE = Object.freeze({ NUL: 'Differentiate', SIG: 'Relate', INS: 'Generate', SEG: 'Differentiate', CON: 'Relate', SYN: 'Generate', DEF: 'Differentiate', EVA: 'Relate', REC: 'Generate' });
const CUBE_DOMAIN = Object.freeze({ NUL: 'Existence', SIG: 'Existence', INS: 'Existence', SEG: 'Structure', CON: 'Structure', SYN: 'Structure', DEF: 'Interpretation', EVA: 'Interpretation', REC: 'Interpretation' });
const CUBE_TERRAIN = Object.freeze({
  Existence: Object.freeze({ Ground: 'Void', Figure: 'Entity', Pattern: 'Kind' }),
  Structure: Object.freeze({ Ground: 'Field', Figure: 'Link', Pattern: 'Network' }),
  Interpretation: Object.freeze({ Ground: 'Atmosphere', Figure: 'Lens', Pattern: 'Paradigm' }),
});
const CUBE_STANCE = Object.freeze({
  Differentiate: Object.freeze({ Ground: 'Clearing', Figure: 'Dissecting', Pattern: 'Unraveling' }),
  Relate: Object.freeze({ Ground: 'Tending', Figure: 'Binding', Pattern: 'Tracing' }),
  Generate: Object.freeze({ Ground: 'Cultivating', Figure: 'Making', Pattern: 'Composing' }),
});

/** cellOf(op, grain) — the whole address, every face derived, nothing chosen.
 *  Unknown operator or grain is a typed gap, never a throw. */
export function cellOf(op, grain) {
  const mode = CUBE_MODE[op], domain = CUBE_DOMAIN[op];
  if (!mode) return Object.freeze({ gap: 'unknown-spec', reason: `no such operator: ${op}`, known: CUBE_OPS.slice() });
  if (!CUBE_GRAINS.includes(grain)) return Object.freeze({ gap: 'unknown-spec', reason: `no such grain: ${grain}`, known: CUBE_GRAINS.slice() });
  return Object.freeze({ op, grain, mode, domain, terrain: CUBE_TERRAIN[domain][grain], stance: CUBE_STANCE[mode][grain] });
}

/** cell ids matching a face filter ({mode?, domain?, grain?}); unknown values are a usage error naming what is known. */
export function cellsForFace(face = {}) {
  for (const [k, known] of [['mode', CUBE_MODES], ['domain', CUBE_DOMAINS], ['grain', CUBE_GRAINS]]) {
    if (face[k] !== undefined && !known.includes(face[k])) return { err: `no such ${k}: ${face[k]} (known: ${[...known].join(', ')})` };
  }
  const ids = [];
  for (const op of CUBE_OPS) for (const grain of CUBE_GRAINS) {
    if (face.mode !== undefined && CUBE_MODE[op] !== face.mode) continue;
    if (face.domain !== undefined && CUBE_DOMAIN[op] !== face.domain) continue;
    if (face.grain !== undefined && grain !== face.grain) continue;
    ids.push(`${op}·${grain}`);
  }
  return { ids };
}

/** one-line address for an entry cell id, or null when the cell is not on the cube. */
const cubeLine = (cell) => {
  if (typeof cell !== 'string' || !cell.includes('·')) return null;
  const [op, grain] = cell.split('·');
  const c = cellOf(op, grain);
  if (c.gap) return null;
  return `${c.op}·${c.grain} = ${c.mode}/${c.domain} · ${c.terrain} · ${c.stance}`;
};

const stripSlash = (s) => (typeof s === 'string' && s.startsWith('/') ? s.slice(1) : s);

/** a file address is an alias: strip path decoration so `src/app.js`, `./src/app.js`,
 *  `/src/app.js` and `src/app.js/` all name the same addr. Never touches any disk. */
const normAlias = (s) => String(s).replace(/\/+$/, '').replace(/^\.\/+/, '').replace(/^\/+/, '');

/** split a line respecting single/double quotes and backslash escapes */
export function tokenize(line) {
  const out = [];
  let cur = '', q = null, esc = false;
  for (let i = 0; i < String(line).length; i++) {
    const c = String(line)[i];
    if (esc) { cur += c; esc = false; continue; }
    if (c === '\\' && q !== "'") { esc = true; continue; }
    if (q) {
      if (c === q) q = null;
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === ' ' || c === '\t') {
      if (cur) { out.push(cur); cur = ''; }
      continue;
    }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

/** parse tokens into { cmd, args, opts }: --k v, --k=v, k=v supported */
export function parseLine(line) {
  const toks = tokenize(line);
  if (!toks.length) return { cmd: '', args: [], opts: {} };
  const cmd = toks[0].toLowerCase();
  const args = [], opts = {};
  let i = 1;
  while (i < toks.length) {
    const t = toks[i];
    if (t.startsWith('--')) {
      const eq = t.indexOf('=');
      if (eq >= 0) { opts[t.slice(2, eq)] = t.slice(eq + 1); i++; }
      else { const k = t.slice(2); const v = toks[i + 1] !== undefined && !toks[i + 1].startsWith('--') ? toks[i + 1] : true; opts[k] = v; i += v === true ? 1 : 2; }
    } else if (/^[A-Za-z_][A-Za-z0-9_.-]*=/.test(t)) {
      const eq = t.indexOf('=');
      opts[t.slice(0, eq)] = t.slice(eq + 1); i++;
    } else { args.push(t); i++; }
  }
  return { cmd, args, opts };
}

const preview = (b) => {
  let s;
  try { s = typeof b === 'string' ? b : JSON.stringify(b); } catch (e) { s = String(b); }
  if (s === undefined) s = 'null';
  return s.length > 180 ? s.slice(0, 180) + '…' : s;
};

// ---- a whole body: what `cat` prints and `diff` compares (lists keep the preview).

// the one text a body is, if it is one: a string, or an object whose only field is a string
function textOf(b) {
  if (typeof b === 'string') return { key: '', text: b };
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const keys = Object.keys(b);
  return keys.length === 1 && typeof b[keys[0]] === 'string' ? { key: keys[0], text: b[keys[0]] } : null;
}

const multiline = (v) => (typeof v === 'string' ? v.includes('\n') : !!v && typeof v === 'object' && Object.values(v).some(multiline));

// one field or item per line, a multi-line string opened out under its key as a | block
function bodyLines(v, pad = '', head = '') {
  if (typeof v === 'string' && v.includes('\n')) return [`${pad}${head}|`, ...v.split('\n').map((l) => `${pad}  ${l}`)];
  const keys = v && typeof v === 'object' ? Object.keys(v) : [];
  if (!keys.length) return [`${pad}${head}${JSON.stringify(v) ?? 'null'}`];
  const list = Array.isArray(v);
  return [`${pad}${head}${list ? '[' : '{'}`, ...keys.flatMap((k) => bodyLines(v[k], `${pad}  `, list ? '' : `${JSON.stringify(k)}: `)), `${pad}${list ? ']' : '}'}`];
}

// a text reads as itself; anything else reads in full
function wholeBody(b) {
  const t = textOf(b);
  const whole = t && (typeof b === 'string' || t.text.includes('\n')) ? t.text : multiline(b) ? bodyLines(b).join('\n') : JSON.stringify(b) ?? 'null';
  return whole.replace(/\r\n/g, '\n'); // regex-ok: line endings, not language
}

// The log has many writers, and none of them may drive the reader's terminal:
// every control character but tab and newline is shown, not sent.
const printable = (s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`); // regex-ok: control bytes, not language

const shortId = (id) => String(id).slice(0, 12);

function fmtEntry(e) {
  return `${shortId(e.id)}  ${e.cell}  ${e.kind}  ${e.addr}  by=${e.by} at=${e.at}\n    ${preview(e.body)}`;
}

function fmtTable(rows, cols) {
  const w = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => String(r[i] ?? '').length)));
  const line = (r) => r.map((v, i) => String(v ?? '').padEnd(w[i])).join('  ').replace(/\s+$/, '');
  return [line(cols), ...rows.map(line)].join('\n');
}

/**
 * adapter: {
 *   cells: array | () => array,
 *   ground: ({ asof }?) => { kinds:[{name,cell}], holons:[{name,...}], frame, frontier, asof? },
 *   status: () => { name, dir, entries, live, writers, conflicts, corrupt },
 *   frame: () => object | null,
 *   fold: (filter) => { entries:[...], conflicts, retractions, frontier, asof? },
 *         filter.asof / ground's asof read the log as of that entry and answer with the full id in `asof`;
 *         a host that cannot leaves it out, and the shell reports a gap; `missing` (ids the past leads to that
 *         this copy does not hold) is warned of above the answer
 *   get: (ref) => entry | entry[] | null,
 *   writers: () => string[],
 *   doors: () => array | null (null = not available on this host),
 *   weave: (input) => entry (optional; absent = read-only host),
 *   pwd: () => string (optional),
 *   readFile: (path) => string (optional; for put),
 *   exec: ({ files:[{path,text}], script, timeoutMs, native }) => { refused } | { runtime, sandbox, exit, stdout,
 *         stderr, wrote, timedOut, truncated, unseen? } (optional; for run — a host with no sandbox leaves it out),
 * }
 */
export function createShell(adapter = {}) {
  const cellsOf = () => (typeof adapter.cells === 'function' ? adapter.cells() : adapter.cells || []);
  const must = (fn, what) => {
    if (typeof fn !== 'function') return { gap: `${what} is not available on this host` };
    return null;
  };

  function ls(target, opts) {
    const t = stripSlash(String(target || '').toLowerCase());
    if (!t || t === 'all' || t === '.') {
      const g = safeGround();
      const st = safeStatus();
      const lines = [];
      lines.push(`cells: ${cellsOf().length}  kinds: ${g.kinds.length}  holons: ${g.holons.length}  writers: ${st.writers.length}  entries(live): ${st.live}`);
      lines.push('ls cells | kinds | holons | writers | entries | doors');
      return ok(lines.join('\n'));
    }
    if (t === 'cells') {
      const rows = cellsOf().map((c) => {
        const op = c.op || String(c.id || '').split('·')[0], grain = c.grain || String(c.id || '').split('·')[1];
        const a = cellOf(op, grain);
        return [c.id, String(c.rank ?? ''), op || '', grain || '', a.gap ? '?' : a.terrain, a.gap ? '?' : a.stance];
      });
      return ok(fmtTable(rows, ['cell', 'rank', 'op', 'grain', 'terrain', 'stance']));
    }
    if (t === 'kinds') {
      const g = safeGround();
      if (!g.kinds.length) return ok('(no kinds declared yet)');
      return ok(fmtTable(g.kinds.map((k) => [k.name, k.cell]), ['kind', 'cell']));
    }
    if (t === 'holons' || t === 'holon') {
      const g = safeGround();
      if (!g.holons.length) return ok('(no holons declared yet)');
      return ok(fmtTable(g.holons.map((x) => [x.name || x.id, (x.ground || []).join(','), (x.pattern || []).join(',')]), ['holon', 'ground', 'pattern']));
    }
    if (t === 'writers') {
      const raw = (() => { try { return adapter.writers ? adapter.writers() : safeStatus().writers; } catch (e) { return []; } })();
      const rows = writerEntries(raw);
      if (!rows.length) return ok('(no writers yet)');
      return ok(rows.map((x) => (x.entries === null ? x.name : `${x.name}  (${x.entries} entries)`)).join('\n'));
    }
    if (t === 'doors') return doors();
    if (t === 'entries' || t === 'log') return foldCmd({}, opts);
    return err(2, `ls: unknown target '${target}' (try: cells, kinds, holons, writers, entries, doors)`);
  }

  function safeGround() {
    try { return adapter.ground ? adapter.ground() : { kinds: [], holons: [] }; }
    catch (e) { return { kinds: [], holons: [], _error: String(e.message || e) }; }
  }
  function safeStatus() {
    try { return adapter.status ? adapter.status() : { name: '?', dir: '?', entries: 0, live: 0, writers: [] }; }
    catch (e) { return { name: '?', dir: '?', entries: 0, live: 0, writers: [] }; }
  }
  function writerEntries(w) {
    if (!Array.isArray(w)) return [];
    return w.map((x) => (typeof x === 'string' ? { name: x, entries: null } : { name: x.writer || x.name || String(x), entries: x.entries ?? null }));
  }
  function safeWriters() {
    try {
      const raw = adapter.writers ? adapter.writers() : safeStatus().writers;
      return writerEntries(raw).map((x) => x.name);
    } catch (e) { return []; }
  }

  function foldCmd(args, opts) {
    const g = must(adapter.fold, 'fold');
    if (g) return err(1, g.gap);
    const filter = {};
    for (const k of ['cell', 'kind', 'addr', 'q']) {
      if (opts[k] !== undefined && opts[k] !== true) filter[k] = String(opts[k]);
    }
    // face filter: fold by what kind of work, not just which cell (mode/domain/grain).
    // The adapter only filters exact cells, so faces are intersected client-side
    // over the same causal order every host folds.
    const face = {};
    for (const k of ['mode', 'domain', 'grain']) {
      if (opts[k] !== undefined && opts[k] !== true) face[k] = String(opts[k]);
    }
    let allowed = null, faceNote = '';
    if (Object.keys(face).length) {
      const f = cellsForFace(face);
      if (f.err) return err(2, f.err);
      allowed = new Set(f.ids);
      faceNote = Object.entries(face).map(([k, v]) => ` ${k}=${v}`).join('');
      if (filter.cell && !allowed.has(filter.cell)) return ok(`fold cell=${filter.cell}${faceNote} — 0 live (that cell is not on that face)\n(no entries)`);
    }
    // positional addr fallback: `fold <addr>` and `fold <cell> <kind>` shorthands
    if (!filter.addr && args.length === 1 && !args[0].includes('=')) filter.addr = stripSlash(args[0]);
    if (!filter.cell && !filter.kind && args.length >= 1 && args[0].includes('·')) filter.cell = args[0];
    const limit = Math.min(Math.max(Number(opts.limit || opts.n || 100) || 100, 1), 500);
    const ts = timeScope(opts);
    if (!ts.ok) return err(ts.code, ts.out);
    // one selection, run against the present or against the cursor's past
    const select = (read) => {
      let r;
      try { r = adapter.fold({ ...filter, ...read }); }
      catch (e) { return { fail: err(1, `fold failed: ${e.message || e}`) }; }
      let list = r.entries || [];
      if (allowed) list = list.filter((e) => allowed.has(e.cell));
      let sinceNote = '';
      // cursor: `since` keeps only what is causally after the given ids.
      // Positions come from the unfiltered causal order, so the cursor stays
      // honest when the filter would hide the cursor entry itself.
      if (opts.since !== undefined && opts.since !== true) {
        const ids = String(opts.since).split(',').map((s) => s.trim()).filter(Boolean);
        if (!ids.length) return { fail: err(2, 'since needs an id (try: fold --since <id-prefix>)') };
        let order;
        try { order = adapter.fold({ ...read }).entries || []; }
        catch (e) { return { fail: err(1, `fold failed: ${e.message || e}`) }; }
        let cut = -1;
        for (const id of ids) {
          let idx = order.findIndex((e) => e.id === id);
          if (idx < 0) {
            const hits = order.filter((e) => e.id.startsWith(id));
            if (hits.length !== 1) return { fail: err(1, `unknown cursor: ${id} (${hits.length} prefix matches)`) };
            idx = order.indexOf(hits[0]);
          }
          if (idx > cut) cut = idx;
        }
        const after = new Set(order.slice(cut + 1).map((e) => e.id));
        list = list.filter((e) => after.has(e.id));
        sinceNote = ` since=${ids.map((s) => s.slice(0, 8)).join(',')}`;
      }
      return { r, list, sinceNote };
    };
    const picked = select(ts.scope ? { asof: ts.scope.cursor } : {});
    if (picked.fail) return picked.fail;
    const { r, list, sinceNote } = picked;
    let timeNote = '', liveWord = 'live', nowNote = '';
    if (ts.scope) {
      timeNote = ` ${ts.scope.note}`;
      liveWord = 'live-as-of';
      const now = select({}); // for comparison only; a since cursor taken back since then has no "now" count
      if (!now.fail && now.list.length !== list.length) nowNote = ` (${now.list.length} live now)`;
    }
    const shown = list.slice(0, limit);
    const frontier = Array.isArray(r.frontier) ? ` frontier=${r.frontier.length}` : '';
    const head = `fold${filter.cell ? ` cell=${filter.cell}` : ''}${filter.kind ? ` kind=${filter.kind}` : ''}${filter.addr ? ` addr=${filter.addr}` : ''}${filter.q ? ` q=${filter.q}` : ''}${faceNote}${sinceNote}${timeNote}${frontier} — ${list.length} ${liveWord}${nowNote}${list.length > limit ? ` (showing ${limit})` : ''}`;
    if (!shown.length) return ok(head + '\n(no entries)');
    return ok(head + '\n' + shown.map(fmtEntry).join('\n'), { ...r, entries: list });
  }

  /**
   * resolve a ref to log content. A ref is tried as: explicit /id/ or /addr/ form,
   * exact entry id, unique id prefix, exact addr (alias-normalized), then the
   * normalized alias. Returns { kind, entry?, entries?, suggestions? }:
   *   id         one entry, by content hash (exact or unique prefix)
   *   addr       every live entry at one alias
   *   ambiguous  several id prefixes match (cat shows them all; the rest refuse)
   *   none       nothing; suggestions are nearby aliases (never filesystem paths)
   */
  function resolve(ref, scope = null) {
    const raw = stripSlash(String(ref || ''));
    const explicit = raw.startsWith('id/') ? 'id' : raw.startsWith('addr/') ? 'addr' : null;
    const s = explicit ? normAlias(raw.slice(3)) : normAlias(raw);
    let hit = null;
    try { hit = scope ? scope.get(s) : adapter.get(s); } catch (e) { return { kind: 'error', why: `lookup failed: ${e.message || e}` }; }
    const list = Array.isArray(hit) ? hit : (hit ? [hit] : []);
    if (explicit === 'addr') {
      const atAddr = list.filter((e) => e.addr === s);
      if (atAddr.length) return { kind: 'addr', entries: atAddr };
      return { kind: 'none', suggestions: suggest(s) };
    }
    const exact = list.filter((e) => e.id === s);
    if (exact.length) return { kind: 'id', entry: exact[0] };
    if (explicit !== 'id') {
      const atAddr = list.filter((e) => e.addr === s);
      if (atAddr.length && !list.some((e) => e.id.startsWith(s))) return { kind: 'addr', entries: atAddr };
    }
    const pref = list.filter((e) => e.id.startsWith(s));
    if (pref.length === 1) return { kind: 'id', entry: pref[0] };
    if (pref.length > 1) return { kind: 'ambiguous', entries: pref };
    if (list.length) return { kind: 'addr', entries: list };
    if (explicit === 'id') return { kind: 'none', suggestions: [] };
    return { kind: 'none', suggestions: suggest(s) };
  }

  // a ref the cursor's past does not hold: taken back by then, or not there yet
  function missThen(ref, scope) {
    const at = shortId(scope.cursor);
    const now = resolve(ref);
    if (now.kind === 'id') return scope.retracted.has(now.entry.id) ? `${shortId(now.entry.id)} was taken back as of ${at}` : `${shortId(now.entry.id)} is not in the past of ${at} (woven afterwards)`;
    if (now.kind === 'addr' || now.kind === 'ambiguous') return `no version of ${ref} as of ${at}`;
    const s = normAlias(stripSlash(String(ref)).replace(/^id\//, ''));
    const back = [...scope.retracted].filter((id) => id.startsWith(s));
    if (back.length === 1) return `${shortId(back[0])} was taken back as of ${at}`;
    return fmtMiss(`${ref} as of ${at}`, now.suggestions);
  }

  /** nearby aliases for a miss: distinct addrs matching the ref's last segment. Inside the log only. */
  function suggest(s) {
    if (typeof adapter.fold !== 'function') return [];
    const seg = String(s).split('/').filter(Boolean).pop() || String(s);
    if (!seg) return [];
    try {
      const r = adapter.fold({ q: seg });
      const seen = new Set(), out = [];
      for (const e of r.entries || []) {
        if (e.addr !== s && !seen.has(e.addr)) { seen.add(e.addr); out.push(e.addr); }
        if (out.length >= 5) break;
      }
      return out;
    } catch (e) { return []; }
  }

  const fmtMiss = (ref, suggestions) => `no such entry: ${ref}` + (suggestions && suggestions.length ? `\ndid you mean (addrs in this pharos): ${suggestions.join(', ')}` : '');

  /**
   * one cursor for every command that reads through time. --asof names it exactly
   * (an entry hash: exact id or unique prefix); --circa names it approximately and
   * a learner on the host resolves it (adapter.circa(text) -> { cursor, evidence }).
   * Both together is a usage error; neither is the live present.
   * Returns { ok:false, code, out } or { ok:true, scope } where scope is null (live)
   * or { cursor, note, get(ref), retracted }:
   *   cursor    the full id the log answered with
   *   get       adapter.get, over what stood then
   *   retracted ids taken back inside the past (for naming what the cursor hides)
   * The past is the log's to say (fold with asof): the shell never rebuilds it
   * from the live view, which no longer holds what has been taken back since.
   */
  function timeScope(opts) {
    const wantAsof = opts.asof !== undefined && opts.asof !== true;
    const wantCirca = opts.circa !== undefined && opts.circa !== true;
    if (wantAsof && wantCirca) return { ok: false, code: 2, out: 'asof and circa name the same cursor two ways; pick one' };
    if (!wantAsof && !wantCirca) return { ok: true, scope: null };
    let cursorId, evidence = '', circaNote = '', res = null;
    if (wantCirca) {
      if (typeof adapter.circa !== 'function') return { ok: false, code: 1, out: 'gap: no learner on this host — circa needs adapter.circa(text) -> { cursor, evidence }; name the moment exactly with asof <id> instead' };
      try { res = adapter.circa(String(opts.circa)); }
      catch (e) { return { ok: false, code: 1, out: `circa failed: ${e.message || e}` }; }
      if (!res || typeof res.cursor !== 'string' || !res.cursor) return { ok: false, code: 1, out: 'circa resolved to nothing (the learner named no cursor)' };
      cursorId = res.cursor;
      evidence = res.evidence ? ` (${res.evidence})` : '';
      circaNote = `circa "${opts.circa}" → ${shortId(cursorId)}${evidence}; `;
    } else {
      cursorId = String(opts.asof);
    }
    const g = must(adapter.fold, 'reading through time');
    if (g) return { ok: false, code: 1, out: g.gap };
    let past;
    try { past = adapter.fold({ asof: cursorId }); }
    catch (e) { return { ok: false, code: 1, out: String(e.message || e) }; }
    // a host whose fold ignores asof hands back the present: refuse it
    if (!past || typeof past.asof !== 'string') return { ok: false, code: 1, out: 'gap: this host\u2019s log cannot be read as of a cursor (adapter.fold({ asof }) did not answer with one)' };
    cursorId = past.asof;
    if (past.missing && past.missing.length) pendingGap = past.missing;
    const entries = past.entries || [];
    const retracted = new Set((past.retractions || []).flatMap((r) => r.of || []));
    const get = (s) => entries.filter((e) => e.id === s || e.id.startsWith(s) || e.addr === s);
    const note = `${circaNote}asof=${shortId(cursorId)}`;
    // the receipt: everything needed to replay or audit this resolution without
    // trusting it — the words, who decided (name+version), what it saw, what it
    // considered, what it chose. run() attaches it to successful results that
    // used circa; hosts persist it (the Node tool appends it to its own log).
    let receipt = null;
    if (wantCirca) {
      // the corpus fingerprint: what the learner saw (the present, not the past
      // it chose), so a replay can tell a changed log from the same decision
      let now;
      try { now = adapter.fold({}); }
      catch (e) { return { ok: false, code: 1, out: `fold failed: ${e.message || e}` }; }
      const corpus = { live: (now.entries || []).length, retractions: (now.retractions || []).length, frontier: now.frontier || [] };
      const cands = Array.isArray(res.candidates) ? res.candidates.slice(0, 50).map((c) => ({ id: String(c.id || c), addr: c.addr || null })) : [];
      receipt = {
        v: 1, query: String(opts.circa),
        learner: res.learner && typeof res.learner === 'object' ? { name: String(res.learner.name || 'unknown'), version: String(res.learner.version || 'unknown') } : { name: 'unknown', version: 'unknown' },
        corpus, candidates: cands, candidateTotal: Array.isArray(res.candidates) ? res.candidates.length : cands.length,
        cursor: cursorId, evidence: res.evidence ? String(res.evidence) : '',
        shell: TERM_VERSION,
      };
      pendingCirca = receipt;
    }
    return { ok: true, scope: { cursor: cursorId, evidence: evidence || '', note, get, retracted, receipt } };
  }

  function cat(ref, opts = {}) {
    if (!ref) return err(2, 'cat needs an id prefix or addr (try: ls entries)');
    const g = must(adapter.get, 'cat');
    if (g) return err(1, g.gap);
    const ts = timeScope(opts);
    if (!ts.ok) return err(ts.code, ts.out);
    const r = resolve(ref, ts.scope);
    if (r.kind === 'error') return err(1, r.why);
    if (r.kind === 'none') return err(1, ts.scope ? missThen(ref, ts.scope) : fmtMiss(ref, r.suggestions));
    if (!ts.scope) {
      if (r.kind === 'id') return ok(fmtFull(r.entry), [r.entry]);
      if (r.kind === 'addr' || r.kind === 'ambiguous') return ok(r.entries.map(fmtFull).join('\n---\n'), r.entries);
      return err(1, fmtMiss(ref, r.suggestions));
    }
    // reading as of a cursor: one alias resolves to its latest version then, one hash must lie in the past
    const s = ts.scope;
    if (r.kind === 'id') return ok(`${fmtFull(r.entry)}\n(as of ${shortId(s.cursor)})`, [r.entry]);
    const vers = r.entries;
    const last = vers[vers.length - 1];
    return ok(`${fmtFull(last)}\n(as of ${shortId(s.cursor)}: latest of ${vers.length} version${vers.length === 1 ? '' : 's'} then)`, [last]);
  }

  const fmtFull = (e) => `${e.id}  ${e.cell}  ${e.kind}  ${e.addr}  by=${e.by} at=${e.at}\nof=${(e.of || []).join(',') || '-'} seen=${(e.seen || []).length}\n${wholeBody(e.body)}`;

  function at(ref) {
    // stand at one entry (by hash): the entry, what it read (its of-chain,
    // each resolved by hash, dangling links named), and its write-time
    // frontier — the cursor this writer stood at.
    if (!ref) return err(2, 'at needs an id (try: at <id-prefix>)');
    const g = must(adapter.get, 'at');
    if (g) return err(1, g.gap);
    const r = resolve(ref);
    if (r.kind === 'error') return err(1, r.why);
    if (r.kind === 'none') return err(1, fmtMiss(ref, r.suggestions));
    if (r.kind === 'ambiguous') return err(1, `'${ref}' matches ${r.entries.length} ids, not one entry (try a longer prefix)`);
    if (r.kind === 'addr') {
      if (r.entries.length > 1) return err(1, `'${ref}' is an alias with ${r.entries.length} live versions, not one entry (try: log ${ref})`);
      return atEntry(r.entries[0]);
    }
    return atEntry(r.entry);
  }

  /** one cube address, every face derived: what `ls cells` lists, one at a time. */
  function cellCmd(ref) {
    if (!ref) return err(2, 'cell needs an id (try: cell INS·Figure)');
    const s = normAlias(ref).replace(/\./g, '·');
    const parts = s.split('·');
    if (parts.length !== 2) return err(2, `not a cell id: ${ref} (try: OP·Grain, e.g. INS·Figure)`);
    const c = cellOf(parts[0], parts[1]);
    if (c.gap) return err(1, `${c.reason} (known: ${c.known.join(', ')})`);
    return ok(`${c.op}·${c.grain} — ${c.mode} over ${c.domain}\nterrain ${c.terrain} (where it lands) · stance ${c.stance} (how it is done)`, c);
  }

  function atEntry(e) {
    const lines = [`${e.id}  ${e.cell}  ${e.kind}  ${e.addr}  by=${e.by} at=${e.at}`, `${preview(e.body)}`];
    const cube = cubeLine(e.cell);
    if (cube) lines.push(`cube: ${cube}`);
    const of = e.of || [];
    if (of.length) {
      lines.push(`of (${of.length}):`);
      for (const id of of) {
        let rh;
        try { rh = adapter.get(id); } catch (e2) { rh = null; }
        const rl = Array.isArray(rh) ? rh.filter((x) => x.id === id) : (rh && rh.id === id ? [rh] : []);
        lines.push(rl.length ? `  ${shortId(id)}  ${rl[0].cell}  ${rl[0].kind}  ${rl[0].addr} — ${preview(rl[0].body)}` : `  ${shortId(id)}  (missing: dangling reference)`);
      }
    } else lines.push('of: - (reads nothing earlier)');
    lines.push(`seen: ${(e.seen || []).length} ids (the frontier this writer stood at)`);
    try {
      const same = adapter.fold({ addr: e.addr }).entries || [];
      if (same.length > 1) lines.push(`same alias: ${same.length} live versions at ${e.addr} (try: log ${e.addr})`);
    } catch (e2) { /* fold gap already reported by fold itself */ }
    return ok(lines.join('\n'), e);
  }

  /** the causal history of one alias, oldest first: what agentic `read <file>` means here.
   *  Every version stays (a new weave at the same addr adds, never overwrites); fold
   *  shows live versions only, so a version taken back by retraction is not listed.
   *  With asof/circa: the history as of that cursor, and the last row is the version then. */
  function logCmd(ref, opts = {}) {
    if (!ref) return err(2, 'log needs an addr or id (try: log <file>)');
    const g = must(adapter.fold, 'log');
    if (g) return err(1, g.gap);
    const ts = timeScope(opts);
    if (!ts.ok) return err(ts.code, ts.out);
    let r = resolve(ref, ts.scope);
    if (ts.scope && r.kind === 'none') {
      // an id woven later still names an alias, and that alias may have had a history then
      const now = resolve(ref);
      if (now.kind !== 'id') return err(1, missThen(ref, ts.scope));
      r = now;
    }
    if (r.kind === 'error') return err(1, r.why);
    if (r.kind === 'none') return err(1, fmtMiss(ref, r.suggestions));
    if (r.kind === 'ambiguous') return err(1, `'${ref}' matches ${r.entries.length} ids (try a longer prefix, or log one addr)`);
    const addr = r.kind === 'addr' ? r.entries[0].addr : r.entry.addr;
    let f;
    try { f = adapter.fold(ts.scope ? { addr, asof: ts.scope.cursor } : { addr }); }
    catch (e) { return err(1, `log failed: ${e.message || e}`); }
    const list = f.entries || [];
    let head = `log ${addr} — ${list.length} version${list.length === 1 ? '' : 's'}, oldest first (live only)`;
    if (ts.scope) {
      head = `log ${addr} ${ts.scope.note} — ${list.length} version${list.length === 1 ? '' : 's'}, oldest first (live as of then)`;
    }
    const shown = list.slice(0, 500);
    if (!shown.length) return ok(head + '\n(no versions)');
    const rows = shown.map((e) => `${shortId(e.id)}  ${e.cell}  ${e.kind}  by=${e.by} at=${e.at}  of=${(e.of || []).length ? e.of.map(shortId).join(',') : '-'}`);
    return ok(head + '\n' + rows.join('\n'), shown);
  }

  /** line diff of two bodies, by content hash: what agentic `edit` previews here.
   *  The lines both sides start and end with are set aside before the LCS, so a
   *  small change in a long file stays small. null = over 2000 lines differ.
   *  numbered: mark each run of changes with its line number on both sides. */
  function diffLines(a, b, numbered) {
    let lo = 0, endA = a.length, endB = b.length;
    while (lo < endA && lo < endB && a[lo] === b[lo]) lo++;
    while (endA > lo && endB > lo && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const x = a.slice(lo, endA), y = b.slice(lo, endB);
    const n = x.length, m = y.length;
    if (n > 2000 || m > 2000) return null;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0, j = 0, inRun = false;
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) { i++; j++; inRun = false; continue; }
      if (!inRun && numbered) out.push(`@@ -${lo + i + 1} +${lo + j + 1} @@`);
      inRun = true;
      if (j >= m || (i < n && dp[i + 1][j] >= dp[i][j + 1])) out.push('- ' + x[i++]);
      else out.push('+ ' + y[j++]);
    }
    return out;
  }

  function singleFor(cmd, ref, scope = null) {
    const r = resolve(ref, scope);
    if (r.kind === 'error') return { err: r.why };
    if (r.kind === 'none') return { err: scope ? missThen(ref, scope) : fmtMiss(ref, r.suggestions) };
    if (r.kind === 'ambiguous') return { err: `'${ref}' matches ${r.entries.length} ids, not one entry (try a longer prefix)` };
    if (r.kind === 'addr') {
      if (r.entries.length > 1 && !scope) return { err: `'${ref}' is an alias with ${r.entries.length} live versions (try: log ${ref}, or diff one id)` };
      return { entry: r.entries[r.entries.length - 1] }; // as of a cursor: the latest version then
    }
    return { entry: r.entry };
  }

  function diffCmd(aRef, bRef, opts = {}) {
    if (!aRef || !bRef) return err(2, 'diff needs two entries (try: diff <old-id> <new-id>)');
    const g = must(adapter.get, 'diff');
    if (g) return err(1, g.gap);
    const ts = timeScope(opts);
    if (!ts.ok) return err(ts.code, ts.out);
    const scope = ts.scope || null;
    const a = singleFor('diff', aRef, scope), b = singleFor('diff', bRef, scope);
    if (a.err) return err(1, a.err);
    if (b.err) return err(1, b.err);
    // two texts under the same field compare as texts, so a line's number is its number in the file
    const ta = textOf(a.entry.body), tb = textOf(b.entry.body);
    const asText = !!ta && !!tb && ta.key === tb.key && (ta.text.includes('\n') || tb.text.includes('\n'));
    const al = asText ? ta.text.split('\n') : bodyLines(a.entry.body);
    const bl = asText ? tb.text.split('\n') : bodyLines(b.entry.body);
    if (a.entry.id === b.entry.id) return ok(`diff ${shortId(a.entry.id)} ${shortId(b.entry.id)} — identical (same entry)`);
    const sameAddr = a.entry.addr === b.entry.addr ? ` at ${a.entry.addr}` : ` (${a.entry.addr} vs ${b.entry.addr})`;
    const ops = diffLines(al, bl, asText);
    if (!ops) return err(1, 'diff refused: over 2000 lines differ (read each with cat instead)');
    const head = `diff ${shortId(a.entry.id)} ${shortId(b.entry.id)}${sameAddr}${scope ? ` ${scope.note}` : ''}`;
    if (!ops.length) return ok(head + '\n(identical bodies, different entries)');
    return ok(head + '\n' + ops.join('\n'), { a: a.entry, b: b.entry });
  }

  /** what you stand on: frame, declared kinds, holons, frontier. Live only, like
   *  everything here — with asof/circa, the standing context *then*: kinds declared
   *  by entries in the cursor's past, holons still standing, the frame if woven,
   *  and the live frontier as of the cursor. */
  function groundCmd(opts = {}) {
    const g = must(adapter.ground, 'ground');
    if (g) return err(1, g.gap);
    const ts = timeScope(opts);
    if (!ts.ok) return err(ts.code, ts.out);
    try {
      if (!ts.scope) {
        const n = adapter.ground();
        const lines = [`frame=${n.frame ? n.frame.name : '(none)'} frontier=${(n.frontier || []).length}`, `kinds: ${(n.kinds || []).map((k) => k.name).join(', ') || '(none)'}`, `holons: ${(n.holons || []).map((x) => x.name).join(', ') || '(none)'}`];
        return ok(lines.join('\n'), n);
      }
      const s = ts.scope;
      const n = adapter.ground({ asof: s.cursor });
      if (!n || n.asof !== s.cursor) return err(1, 'gap: this host\u2019s ground cannot be read as of a cursor (adapter.ground({ asof }) did not answer with one)');
      const fr = n.frame || null;
      const kinds = (n.kinds || []).map((k) => k.name);
      const holons = (n.holons || []).map((x) => x.name);
      const frontier = n.frontier || [];
      const lines = [
        `frame=${fr ? fr.name : '(none yet)'} frontier=${frontier.length} (live, as of ${shortId(s.cursor)})`,
        `kinds: ${kinds.join(', ') || '(none yet)'}`,
        `holons: ${holons.join(', ') || '(none)'}`,
      ];
      return ok(`${s.note}\n${lines.join('\n')}`, { frame: fr, kinds, holons, frontier });
    } catch (e) { return err(1, `ground failed: ${e.message || e}`); }
  }

  /** resolve approximate words to one moment, and show it. The learner lives in the
   *  adapter (adapter.circa); the shell only runs the resolution and prints the
   *  evidence, then everything downstream is exact (asof) and re-runnable. */
  function circaEntry(text) {
    if (!text) return { ok: false, code: 2, out: 'circa needs words (try: circa "the second deploy")' };
    const ts = timeScope({ circa: text });
    if (!ts.ok) return ts;
    const s = ts.scope;
    const e = s.get(s.cursor).find((x) => x.id === s.cursor) || null;
    if (!e) return { ok: false, code: 1, out: `circa "${text}" → ${shortId(s.cursor)}, a retraction: a moment to read asof, not an entry to stand on` };
    return { ok: true, entry: e, note: `circa "${text}" → ${shortId(s.cursor)}${s.evidence}` };
  }

  function circaCmd(text) {
    const r = circaEntry(text);
    if (!r.ok) return err(r.code, r.out);
    const e = r.entry;
    return ok(`${r.note}\n${e.id}  ${e.cell}  ${e.kind}  ${e.addr}  by=${e.by} at=${e.at}\n${preview(e.body)}`, e);
  }

  function atCmd(args, opts = {}) {
    if (args[0] === 'circa') {
      const r = circaEntry(args.slice(1).join(' '));
      if (!r.ok) return err(r.code, r.out);
      const shown = atEntry(r.entry);
      return ok(`${r.note}\n${shown.out}`, shown.data);
    }
    return at(args[0]);
  }

  function doors() {
    if (typeof adapter.doors !== 'function') return err(1, 'gap: doors need the installer host (Node); this host is read-only');
    try {
      const d = adapter.doors();
      if (!d || !d.length) return ok('(no doors on this host)');
      return ok(fmtTable(d.map((x) => (typeof x === 'string' ? [x] : [x.id || x.name, x.kind || ''])), ['door', 'kind']));
    } catch (e) { return err(1, `doors failed: ${e.message || e}`); }
  }

  function weaveCmd(opts) {
    if (typeof adapter.weave !== 'function') return err(1, 'gap: weave needs a read-write host; this host is read-only');
    for (const k of ['cell', 'kind', 'addr', 'body']) {
      if (opts[k] === undefined || opts[k] === true) return err(2, `weave needs cell= kind= addr= body= (missing ${k})`);
    }
    let body;
    try { body = JSON.parse(opts.body); }
    catch (e) { return err(2, `--body is not valid JSON: ${e.message}`); }
    const input = { cell: String(opts.cell), kind: String(opts.kind), addr: String(opts.addr), body };
    if (opts.of !== undefined && opts.of !== true) input.of = String(opts.of).split(',').map((s) => s.trim()).filter(Boolean);
    if (opts.basis !== undefined && opts.basis !== true) {
      try { input.basis = JSON.parse(opts.basis); }
      catch (e) { return err(2, `--basis is not valid JSON: ${e.message}`); }
    }
    try {
      const e = adapter.weave(input);
      return ok(`wove ${e.id}\n${fmtEntry(e)}`, e);
    } catch (e) { return err(1, `weave failed: ${e.code ? e.code + ': ' : ''}${e.message || e}`); }
  }

  // ---- put and run: files in the log, and scripts that run on them ----

  // a name that can be laid out as a file inside a run's folder, and nowhere else
  const safePath = (a) => !!a && !a.startsWith('/') && !a.includes('\\') && !a.includes('\0') && a.split('/').every((p) => p && p !== '.' && p !== '..');

  const declareKind = (name) => {
    if (!adapter.ground().kinds.some((k) => k.name === name)) adapter.weave({ cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell: 'INS·Figure' } });
  };

  /** the files at one moment: the latest version at each name, and the names two writers disagree about */
  function filesAt(read) {
    const f = adapter.fold({ kind: 'file', ...read });
    const latest = new Map();
    for (const e of f.entries || []) latest.set(e.addr, e); // causal order: the last is the one that saw the others
    const byId = new Set((f.entries || []).map((e) => e.id));
    const clashes = new Map((f.conflicts || []).filter((c) => byId.has(c.a) && byId.has(c.b)).map((c) => [c.addr, c]));
    return { latest, clashes };
  }
  const clashSays = (c) => `two versions of ${c.addr} stand, neither having seen the other (${shortId(c.a)}, ${shortId(c.b)}): retract one, or write one that has seen both, then run`;

  function putCmd(args, opts) {
    if (typeof adapter.readFile !== 'function') return err(1, 'gap: put needs a host with a disk');
    if (typeof adapter.weave !== 'function') return err(1, 'gap: put needs a read-write host');
    if (!args.length) return err(2, 'put needs a file (try: put src/app.js)');
    const as = opts.as !== undefined && opts.as !== true ? String(opts.as) : null;
    if (as && args.length > 1) return err(2, '--as names one file');
    const lines = [];
    for (const file of args) {
      const addr = normAlias(as || file);
      // an absolute path would put this machine's folders into the log: the person names it instead
      if ((!as && file.startsWith('/')) || !safePath(addr)) return err(2, `${file}: name it in the log with --as (a plain relative name, like src/app.js)`);
      let text;
      try { text = adapter.readFile(file); }
      catch (e) { return err(1, `put ${file}: ${e.message || e}`); }
      try {
        declareKind('file');
        const had = filesAt({}).latest.get(addr);
        if (had && textOf(had.body)?.text === text) { lines.push(`${shortId(had.id)}  ${addr}  unchanged`); continue; }
        const e = adapter.weave({ cell: 'INS·Figure', kind: 'file', addr, body: { text } });
        lines.push(`${shortId(e.id)}  ${addr}`);
      } catch (e) { return err(1, `put ${file}: ${e.code ? e.code + ': ' : ''}${e.message || e}`); }
    }
    return ok(lines.join('\n'));
  }

  const outcome = (b) => JSON.stringify([b.exit, b.stdout, b.stderr, Object.keys(b.wrote || {}).sort().map((k) => [k, b.wrote[k]]), b.timedOut, b.truncated]);

  /** run <script> on the files in the log. --asof sets the moment of the files; the script is the version named
   *  (a name: its current version; an id: exactly that one). Every file at that moment is given to the run, and
   *  all of them are recorded as its inputs, whether or not the script opened them. */
  function runCmd(args, opts) {
    if (typeof adapter.exec !== 'function') return err(1, 'gap: no sandbox on this host, so run is not offered here');
    if (typeof adapter.weave !== 'function') return err(1, 'gap: run records what it did, so it needs a read-write host');
    // `run --native test.js` reads as native=test.js: the flag takes no value, so that is the script
    const native = opts.native !== undefined && String(opts.native) !== 'false';
    const ref = args[0] || (typeof opts.native === 'string' && opts.native !== 'true' ? opts.native : null);
    if (!ref) return err(2, 'run needs a script (try: put test.js, then run test.js)');
    const seconds = opts.timeout === undefined ? 60 : Number(opts.timeout); // typed in, not measured
    if (!(seconds > 0)) return err(2, '--timeout is a number of seconds');
    const ts = timeScope(opts);
    if (!ts.ok) return err(ts.code, ts.out);
    if (pendingGap) return err(1, 'not run: a run on part of a past would record a result that past never gave');
    const present = filesAt({});
    const then = ts.scope ? filesAt({ asof: ts.scope.cursor }) : present;
    const name = normAlias(ref);
    let script = present.latest.get(name), clash = present.clashes.get(name);
    if (!script) {
      const r = resolve(ref);
      if (r.kind === 'id' && r.entry.kind === 'file') script = r.entry;
      else { script = then.latest.get(name); clash = then.clashes.get(name); }
    }
    if (!script) return err(1, `no script ${ref} in the log (put it first: put ${ref})`);
    if (clash) return err(1, clashSays(clash));
    const asked = [...then.clashes.values()].find((c) => c.addr !== script.addr);
    if (asked) return err(1, clashSays(asked));
    const inputs = [...then.latest.values()].filter((e) => e.addr !== script.addr);
    const files = [];
    for (const e of [script, ...inputs]) {
      const t = textOf(e.body);
      if (!t) return err(1, `${e.addr} is not a text, so it cannot be laid out as a file`);
      if (!safePath(e.addr)) return err(1, `not run: the name ${e.addr} would leave the run's folder (retract it, or put it under another name)`);
      files.push({ path: e.addr, text: t.text });
    }
    let done;
    try { done = adapter.exec({ files, script: script.addr, timeoutMs: Math.round(seconds * 1000), native }); }
    catch (e) { return err(1, `run failed: ${e.message || e}`); }
    if (done.refused) return err(1, `not run: ${done.refused}`);
    const of = [...new Set([script.id, ...inputs.map((e) => e.id)])].sort();
    const body = { script: script.addr, scriptId: script.id, runtime: done.runtime, sandbox: done.sandbox, exit: done.exit, stdout: done.stdout, stderr: done.stderr, wrote: done.wrote, timedOut: !!done.timedOut, truncated: !!done.truncated };
    let note;
    try {
      declareKind('run');
      const addr = `run:${script.addr}`;
      // only runs in the same engine are one experiment repeated
      const earlier = (adapter.fold({ kind: 'run', addr }).entries || []).filter((e) => e.body.scriptId === script.id && e.body.runtime === done.runtime && e.of.join() === of.join());
      const made = adapter.weave({ cell: 'INS·Figure', kind: 'run', addr, body, of });
      const same = earlier.find((e) => outcome(e.body) === outcome(body));
      if (earlier.some((e) => e.id === made.id)) note = `same output as run ${shortId(made.id)}: nothing new recorded`;
      else if (same) note = `same output as run ${shortId(same.id)}; recorded ${shortId(made.id)}`;
      else if (earlier.length) note = `DIFFERS from run ${shortId(earlier[earlier.length - 1].id)}: same script, inputs and engine, different output, so it depends on something outside them (a clock, randomness); recorded ${shortId(made.id)}`;
      else note = `recorded ${shortId(made.id)}`;
    } catch (e) { return err(1, `ran, but could not record it: ${e.code ? e.code + ': ' : ''}${e.message || e}\n${done.stdout}`); }
    const ended = done.timedOut ? `timed out after ${seconds}s` : done.truncated ? 'stopped: printed too much' : `exit ${done.exit}`;
    const names = Object.keys(done.wrote || {}).sort();
    const out = [
      `run ${script.addr} by ${script.by} on ${inputs.length} file${inputs.length === 1 ? '' : 's'}${ts.scope ? ` as of ${shortId(ts.scope.cursor)}` : ''} — ${ended}`,
      done.stdout.replace(/\n$/, ''), // regex-ok: one trailing newline
      done.stderr ? `stderr:\n${done.stderr.replace(/\n$/, '')}` : '', // regex-ok: one trailing newline
      names.length ? `wrote: ${names.join(', ')}` : '',
      done.unseen && done.exit === 0 ? 'note: this sandbox can miss a failure in async code that nothing awaits or catches (it sees one only in the script\u2019s last statement), so exit 0 is not proof for this script' : '',
      note,
    ].filter(Boolean).join('\n');
    return done.exit === 0 && !done.timedOut && !done.truncated ? ok(out, body) : { code: 1, out, data: body };
  }

  const ok = (out, data) => ({ code: 0, out, data });
  const err = (code, out) => ({ code, out });

  const HELP = [
    'terminal commands on anything in the pharos (a file address is an alias):',
    '  ls [cells|kinds|holons|writers|entries|doors]   list a collection (cells show terrain+stance)',
    '  cell <OP·Grain>                               one cube address, every face derived',
    '  cat <id|addr|file> [--asof ID] [--circa TEXT]  read whole (latest version as of a cursor with asof)',
    '  log <addr-or-id> [--asof ID] [--circa TEXT]    causal history of one alias, oldest first',
    '  diff <a> <b> [--asof ID] [--circa TEXT]        bodies of two entries, line by line',
    '  fold [cell=C] [mode=M] [domain=D] [grain=G] [kind=K] [addr=A] [q=T] [--limit N] [--since ID] [--asof ID] [--circa TEXT]',
    '  at <id> | at circa "words"                     stand at one entry (hash, or learner-resolved words)',
    '  circa "words"                                   resolve approximate words to one moment (needs a learner host)',
    '  ground [--asof ID] [--circa TEXT]               what you stand on: frame, kinds, holons, frontier — now or then',
    '  find <text>                                     shorthand for fold q=<text>',
    '  status | frame | doors | pwd',
    '  weave cell=C kind=K addr=A body=JSON [of=a,b]   write one entry (read-write hosts only)',
    '  put <file...> [--as name]                       save files from disk into the log',
    '  run <script> [--asof ID] [--timeout S] [--native]  run a script on the files in the log, sandboxed; record what it printed',
    '  help [cmd] | version | echo <text>',
    'time is causal, never clock: asof names a hash, circa names words a learner resolves, since keeps what is causally after. read=cat, history=log, compare=diff, edit=weave at the same addr',
  ].join('\n');

  // the receipt of the run's circa resolution, if it used one. timeScope sets it;
  // run() attaches it to successful results so hosts can persist every machine
  // reading without trusting it. Reset per run: one line, one decision.
  let pendingCirca = null;
  // entries the run's past leads to that this copy does not hold. Said first,
  // above whatever was read (a miss too): silence would pass for the whole past.
  let pendingGap = null;

  function run(line) {
    pendingCirca = null;
    pendingGap = null;
    const r = runInner(line);
    if (r && pendingGap) {
      const n = pendingGap.length, one = n === 1;
      r.out = `gap: ${n} ${one ? 'entry' : 'entries'} this past leads to ${one ? 'is' : 'are'} not in this copy of the log (${pendingGap.slice(0, 3).map(shortId).join(', ')}${n > 3 ? ', …' : ''}), so what follows may be incomplete\n${r.out}`;
      r.missing = pendingGap;
    }
    if (r && r.out && !r.clear) r.out = printable(r.out); // one door out: whatever printed it
    if (r && r.code === 0 && pendingCirca) r.circa = pendingCirca;
    return r;
  }

  function runInner(line) {
    const { cmd, args, opts } = parseLine(line);
    if (!cmd || cmd.startsWith('#')) return ok('');
    if (opts.json !== undefined && opts.json !== true && String(opts.json).toLowerCase() === 'false') delete opts.json;
    switch (cmd) {
      case 'help': case '?': {
        const c = stripSlash(args[0] || '').toLowerCase();
        if (!c) return ok(HELP);
        const one = {
          ls: 'ls [cells|kinds|holons|writers|entries|doors] — cells list terrain+stance per address',
          cell: 'cell <OP·Grain> — e.g. cell INS·Figure (also cell INS.Figure); unknown is a gap naming what is known',
          cat: 'cat <id|addr|file> [--asof ID] [--circa TEXT] — the whole entry, a text as its own lines; a file path is an alias; asof reads the latest version as of that cursor',
          log: 'log <addr-or-id> [--asof ID] [--circa TEXT] — every live version at one alias, oldest first (retracted versions are not listed)',
          diff: 'diff <a> <b> [--asof ID] [--circa TEXT] — line diff of two bodies by hash, numbered for texts; both must lie in the cursor\u2019s past',
          fold: 'fold [cell=C] [mode=M] [domain=D] [grain=G] [kind=K] [addr=A] [q=TEXT] [--limit N] [--since ID] [--asof ID] [--circa TEXT] — since keeps what is after, asof keeps what is in the cursor\u2019s past',
          at: 'at <id> | at circa "words" — stand at one entry by hash (of-chain, frontier, cube) or at learner-resolved words',
          circa: 'circa "words" — resolve approximate words to one moment; needs adapter.circa, else a typed gap naming asof instead',
          ground: 'ground [--asof ID] [--circa TEXT] — frame, kinds, holons, frontier; live now, or standing then with a cursor',
          find: 'find <text> — fold q=<text> (takes --asof/--circa too)',
          weave: 'weave cell=C kind=K addr=A body=JSON [of=id1,id2] — an edit is a new entry at the same addr; nothing is overwritten',
          status: 'status — counts, writers, conflicts, corrupt',
        }[c];
        return ok(one || HELP);
      }
      case 'version': return ok(TERM_VERSION);
      case 'echo': return ok(args.join(' '));
      case 'pwd': {
        try {
          if (adapter.pwd) return ok(adapter.pwd());
          const st = safeStatus();
          return ok(`${st.name || 'default'}:${st.dir || '?'}`);
        } catch (e) { return err(1, String(e.message || e)); }
      }
      case 'ls': case 'll': case 'list': return ls(args[0], { ...opts, ...(args[1] ? { q: args.slice(1).join(' ') } : {}) });
      case 'cat': case 'show': return cat(args[0], opts);
      case 'cell': case 'cube': return cellCmd(args[0]);
      case 'at': case 'stand': return atCmd(args, opts);
      case 'log': case 'history': return logCmd(args[0], opts);
      case 'diff': return diffCmd(args[0], args[1], opts);
      case 'circa': return circaCmd(args.join(' '));
      case 'fold': return foldCmd(args, opts);
      case 'find': case 'grep': case 'search': {
        const q = args.join(' ') || opts.q;
        if (!q) return err(2, 'find needs text (try: find hello)');
        return foldCmd([], { ...opts, q });
      }
      case 'status': {
        const g = must(adapter.status, 'status');
        if (g) return err(1, g.gap);
        try {
          const s = adapter.status();
          const names = writerEntries(s.writers).map((x) => x.name).join(',');
          return ok(`pharos ${s.name} @ ${s.dir}\nentries=${s.entries} live=${s.live} writers=${names || '-'}\nconflicts=${s.conflicts || 0} corrupt=${(s.corrupt || []).length || s.corrupt || 0} frames=${s.frames ?? '?'}`, s);
        } catch (e) { return err(1, `status failed: ${e.message || e}`); }
      }
      case 'frame': {
        const g = must(adapter.frame, 'frame');
        if (g) return err(1, g.gap);
        try {
          const f = adapter.frame();
          return ok(f ? `${f.id}  ${f.name}  epoch=${f.epoch || '-'}\nassumed=${(f.assumed || []).join(',') || '-'}` : '(no frame yet: the first weave must be kind=frame)', f);
        } catch (e) { return err(1, `frame failed: ${e.message || e}`); }
      }
      case 'ground': return groundCmd(opts);
      case 'doors': return doors();
      case 'weave': case 'write': return weaveCmd(opts);
      case 'put': return putCmd(args, opts);
      case 'run': return runCmd(args, opts);
      case 'exit': case 'quit': return { code: 0, out: 'bye', quit: true };
      case 'clear': return { code: 0, out: '\x1b[2J\x1b[0f', clear: true };
      default: return err(2, `unknown command '${cmd}' (try: help)`);
    }
  }

  return { run, help: () => HELP, version: TERM_VERSION };
}
