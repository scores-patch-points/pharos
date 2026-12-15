#!/usr/bin/env node
// pharos-term: terminal-style commands on anything in the pharos.
//   node tools/pharos-term.mjs --dir <logdir> "ls kinds"
//   node tools/pharos-term.mjs --dir <logdir>            # REPL when stdin is a TTY
//   echo "status" | node tools/pharos-term.mjs --dir <logdir>
// Zero dependencies, Node built-ins only. The parser itself (lib/term-shell.mjs)
// is portable and runs in a browser/Electron renderer through browser-store.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
import { createShell, TERM_VERSION } from '../lib/term-shell.mjs';
import { exec } from './sandbox.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const USAGE = `pharos-term [--dir D] [--name N] [--writer W] [--json] [--repl] <command...>
  terminal commands on anything in the pharos (parser ${TERM_VERSION}):
    a file address is an alias: cat src/app.js reads the log at that addr
    time is causal, never clock: --asof ID (exact past), --circa TEXT (learner-resolved), --since ID (after)
    ls [cells|kinds|holons|writers|entries|doors]   cell <OP·Grain>
    cat <id|addr|file>   log <alias>   diff <a> <b>   [--asof ID] [--circa TEXT]
    fold [cell=C] [mode=M] [domain=D] [grain=G] [kind=K] [addr=A] [q=T] [--limit N] [--since ID] [--asof ID] [--circa TEXT]
    at <id> | at circa "words"   circa "words"   ground [--asof ID]
    status | frame | doors | pwd | help
    weave cell=C kind=K addr=A body=JSON [of=a,b]   (an edit is a new entry at the same addr)
    put <file...> [--as name]   save files from disk into the log
    run <script> [--asof ID] [--timeout S] [--native]   run a script from the log on the log's files, sandboxed, and
      record what it printed and what it was given. JavaScript runs in the portable sandbox (any operating system;
      not real Node: fs, path, assert and the run's files only). --native (macOS) uses real Node; .py needs it
  every circa resolution is appended to its own log at <dir>/circa (kind circa):
  query, learner, corpus, candidates, cursor — replayable without trusting it
  no command + TTY stdin = REPL. piped stdin runs one command per line.
  exit: 0 ok, 1 failed, 2 usage`;

// Tool flags are consumed here; anything else starting with -- belongs to the
// command (fold --since/--asof/--circa/--limit/--kind=... all take flags) and is
// passed through verbatim, re-quoted so the shell's own tokenizing round-trips.
const TOOL_FLAGS = new Set(['dir', 'name', 'writer', 'json', 'repl', 'no-repl', 'help', 'h', 'keep-going', 'keepGoing']);
const TOOL_VALUE = new Set(['dir', 'name', 'writer']);
const quoteTok = (t) => (/[\s"']/.test(t) ? `"${t.replace(/(["\\])/g, '\\$1')}"` : t);
function parseArgv(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const k = eq < 0 ? a.slice(2) : a.slice(2, eq);
      if (TOOL_FLAGS.has(k)) {
        // value flags take the next token; bare boolean flags never eat the command
        const takesValue = TOOL_VALUE.has(k);
        flags[k] = eq >= 0 ? a.slice(eq + 1) : (takesValue && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true);
        continue;
      }
      pos.push(quoteTok(a));
      if (eq < 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) pos.push(quoteTok(argv[++i]));
      continue;
    }
    // put's arguments are paths, and a path may hold a space
    pos.push(pos[0] === 'put' ? quoteTok(a) : a);
  }
  return { flags, pos };
}

const { flags, pos } = parseArgv(process.argv.slice(2));
if (flags.help === true || flags.h === true) { console.log(USAGE); process.exit(0); }

const name = String(flags.name || 'default');
const dir = path.resolve(String(flags.dir || process.env.PHAROS || path.join(os.homedir(), '.pharos', name)));
const writer = String(flags.writer || process.env.PHAROS_WRITER || `term-${os.hostname().split('.')[0]}`);
const asJson = flags.json === true || flags.json === 'true' || flags.json === '1';

let h;
try {
  h = P.open(name, { dir, writer });
} catch (err) {
  console.error(JSON.stringify({ error: { code: err.code || 'INTERNAL', message: err.message } }));
  process.exit(1);
}

function listDoors() {
  const d = path.join(ROOT, 'doors');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}

const adapter = {
  cells: () => JSON.parse(fs.readFileSync(path.join(ROOT, 'cells.json'), 'utf8')).cells,
  ground: (opts) => P.ground(h, opts),
  status: () => P.status(h),
  frame: () => P.frame(h),
  fold: (filter) => P.fold(h, filter),
  get: (ref) => {
    const r = String(ref || '');
    const all = P.fold(h).entries;
    // exact id
    let hit = all.filter((e) => e.id === r);
    if (hit.length) return hit;
    // id prefix
    hit = all.filter((e) => e.id.startsWith(r));
    if (hit.length) return hit;
    // exact addr (every live entry at that addr)
    hit = all.filter((e) => e.addr === r);
    if (hit.length) return hit;
    return null;
  },
  writers: () => P.status(h).writers,
  doors: () => listDoors(),
  weave: (input) => P.weave(h, input),
  pwd: () => `${name}:${dir}`,
  readFile: (file) => {
    const buf = fs.readFileSync(path.resolve(file));
    if (buf.includes(0)) throw new Error('not a text file');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { throw new Error('not a text file (it is not UTF-8)'); }
  },
  exec,
  // The default circa learner for this host: words resolve to the latest live
  // entry whose addr, id or body matches them (the log's own text search — no
  // model, no clock, no hand-set window). The moment is the newest match in
  // causal order; how much past that moment opens is asof's job, not a number
  // typed here, so a busier log does not silently widen the window. Evidence
  // travels with the cursor, and a learning system can replace this function
  // without the shell changing. No match resolves to nothing, never to a guess.
  circa: (text) => {
    const q = String(text == null ? '' : text).trim();
    if (!q) throw new P.PharosError('USAGE', 'circa needs words');
    const list = (P.fold(h, { q }).entries || []).filter((e) => e.kind !== 'retract');
    if (!list.length) return null;
    const latest = list[list.length - 1];
    const addrs = [...new Set(list.map((e) => e.addr))];
    return {
      cursor: latest.id,
      evidence: `${list.length} live match${list.length === 1 ? '' : 'es'} across ${addrs.length} addr${addrs.length === 1 ? '' : 's'} (${addrs.slice(0, 3).join(', ')}${addrs.length > 3 ? ', …' : ''}); latest is ${latest.id.slice(0, 12)} at ${latest.addr}`,
      learner: { name: 'pharos-term-text', version: TERM_VERSION },
      candidates: list.slice(0, 50).map((e) => ({ id: e.id, addr: e.addr })),
    };
  },
};

// Every circa resolution is appended to its own append-only log (<dir>/circa,
// kind `circa`), separate from the log it reads so reading never rewrites what
// was read. The receipt is the replay key: the words, who decided (name and
// version), what the log held then (live count + frontier), what was
// considered, and what was chosen. A failure to record never fails the read it
// came from — the receipt was already printed — but it says so on stderr.
let circaHandle = null, circaKindDone = false;
function logCirca(receipt) {
  try {
    if (!circaHandle) circaHandle = P.open(name, { dir: path.join(dir, 'circa'), writer });
    if (!circaKindDone) {
      P.weave(circaHandle, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:circa', body: { name: 'circa', cell: 'INS·Figure' } });
      circaKindDone = true;
    }
    P.weave(circaHandle, { cell: 'INS·Figure', kind: 'circa', addr: 'circa-resolution', body: receipt });
  } catch (err) {
    console.error(`warning: circa resolution was not recorded (${err.message || err})`);
  }
}

function recordResult(r) {
  if (r && r.code === 0 && r.circa) logCirca(r.circa);
}

const shell = createShell(adapter);

function emit(r) {
  if (asJson) console.log(JSON.stringify({ code: r.code, out: r.out, data: r.data ?? null }, null, 2));
  else if (r.out) console.log(r.out);
  return r.code;
}

const line = pos.join(' ').trim();
if (line) {
  const r = shell.run(line);
  recordResult(r);
  process.exit(emit(r) === 0 ? 0 : r.code);
}

if (flags.repl === true || (process.stdin.isTTY && !flags['no-repl'])) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'pharos> ' });
  rl.prompt();
  rl.on('line', (l) => {
    const r = shell.run(l);
    recordResult(r);
    if (r.out) console.log(r.out);
    if (r.quit) { rl.close(); return; }
    if (r.clear) { console.clear(); }
    rl.prompt();
  });
  rl.on('close', () => process.exit(0));
} else if (!process.stdin.isTTY) {
  // piped: one command per line, stop on first failure unless --keep-going
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { buf += c; });
  process.stdin.on('end', () => {
    let code = 0;
    for (const l of buf.split('\n')) {
      if (!l.trim() || l.trim().startsWith('#')) continue;
      const r = shell.run(l);
      recordResult(r);
      if (r.out) console.log(r.out);
      if (r.code !== 0) {
        code = r.code;
        if (flags['keep-going'] !== true && flags.keepGoing !== true) break;
      }
      if (r.quit) break;
    }
    process.exit(code);
  });
} else {
  console.log(USAGE);
  process.exit(2);
}
