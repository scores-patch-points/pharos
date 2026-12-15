// Run a script from the log inside a JavaScript engine that is itself a WebAssembly program (QuickJS, lib/quickjs).
// The script's world is only what this file puts in it: the standard built-ins, require and import over the run's own
// files, a small fs, path and assert, console, process. No host function is handed to it, so there is nothing to climb
// out to, and it behaves the same wherever WebAssembly runs. The clock, random numbers and (with TZ=UTC, which the
// host sets) the time zone are fixed, so a rerun gives the same output.
// PORTABLE: no Node built-ins. One engine per run: a script that exhausts memory can leave the engine unusable.
import { sha256 } from './core.mjs';
const LIMIT = 1024 * 1024; // typed in, not measured: bytes kept of printed output
const MEMORY = 256 * 1024 * 1024; // typed in
const STACK = 256 * 1024; // the engine's own overflow check fires before the WebAssembly stack does

// ---- inside the engine -------------------------------------------------------------------------------------------
// This function is never called here: its source is evaluated in the engine, where it sees nothing of this module.
function world(input) {
  const files = new Map(input.files);
  const out = { stdout: '', stderr: '' };
  let exit = null, truncated = false, done = false;
  const STOP = { stop: true };
  let reserve = new Uint8Array(4 * 1024 * 1024); // given back at the end, so a script that filled memory is still heard

  const write = (k, s) => {
    if (done) return;
    if (out.stdout.length + out.stderr.length + s.length > input.limit) {
      out[k] += s.slice(0, input.limit - out.stdout.length - out.stderr.length);
      truncated = done = true;
      throw STOP;
    }
    out[k] += s;
  };
  // a trace is for finding a line in the script: the sandbox's own frames only get in the way
  // The entry is run through eval, whose frames are called <input>: they are the entry's own lines.
  const trace = (e) => String(e.stack || '').split('\n').filter((l) => !l.includes('(host.js:') && !l.endsWith('(native)')).join('\n').split('(<input>:').join(`(${input.script}:`);

  // Values as Node shows them, on one line (Node wraps long ones; that is the only difference intended). Nothing a
  // value holds may be dropped or changed: a NaN is not null, a Map is not {}.
  const quote = (t) => {
    const q = !t.includes("'") ? "'" : !t.includes('"') ? '"' : !t.includes('`') ? '`' : "'";
    return q + t.split('\\').join('\\\\').split('\n').join('\\n').split('\t').join('\\t').split(q).join('\\' + q) + q;
  };
  const inspect = (v, depth, seen) => {
    if (typeof v === 'string') return quote(v);
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return `${v}n`;
    if (typeof v === 'function') return v.name ? `[Function: ${v.name}]` : '[Function (anonymous)]';
    if (v === null || typeof v !== 'object') return String(v);
    if (v instanceof Error) return `${v.name}: ${v.message}\n${trace(v)}`.trimEnd();
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString();
    if (v instanceof RegExp) return String(v);
    if (seen.has(v)) return '[Circular]';
    const list = Array.isArray(v) || ArrayBuffer.isView(v);
    if (depth > 2) return list ? '[Array]' : '[Object]';
    seen.add(v);
    const inner = (x) => inspect(x, depth + 1, seen);
    const wrap = (open, items, close) => (items.length ? `${open} ${items.join(', ')} ${close}` : open + close);
    let out;
    if (v instanceof Map) out = `Map(${v.size}) ` + wrap('{', [...v].map(([k, x]) => `${inner(k)} => ${inner(x)}`), '}');
    else if (v instanceof Set) out = `Set(${v.size}) ` + wrap('{', [...v].map(inner), '}');
    else if (list) out = (Array.isArray(v) ? '' : `${v.constructor.name}(${v.length}) `) + wrap('[', Array.from(v, inner), ']');
    else {
      const proto = Object.getPrototypeOf(v);
      const tag = proto === null ? '[Object: null prototype] ' : proto === Object.prototype ? '' : `${v.constructor?.name || 'Object'} `;
      out = tag + wrap('{', Object.keys(v).map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k)}: ${inner(v[k])}`), '}'); // regex-ok: a plain identifier
    }
    seen.delete(v);
    return out;
  };
  const show = (v) => (typeof v === 'string' ? v : inspect(v, 0, new Set()));
  // Node's format letters, when there is something to fill them with
  const format = (a) => {
    if (typeof a[0] !== 'string' || a.length < 2) return a.map(show).join(' ');
    let i = 1;
    const head = a[0].replace(/%([sdifjoOc%])/g, (m, c) => { // regex-ok: console's own format letters
      if (c === '%') return '%';
      if (i >= a.length) return m;
      const v = a[i++];
      return c === 'd' ? String(Number(v)) : c === 'i' ? String(parseInt(v, 10)) : c === 'f' ? String(parseFloat(v)) : c === 'j' ? JSON.stringify(v) : c === 'c' ? '' : show(v);
    });
    return [head, ...a.slice(i).map(show)].join(' ');
  };
  const line = (k) => (...a) => write(k, format(a) + '\n');
  globalThis.console = { log: line('stdout'), info: line('stdout'), debug: line('stdout'), error: line('stderr'), warn: line('stderr') };

  const process = {
    argv: ['node', '/run/' + input.script], env: {}, exitCode: 0, cwd: () => '/run',
    stdout: { write: (s) => { write('stdout', String(s)); return true; } },
    stderr: { write: (s) => { write('stderr', String(s)); return true; } },
    exit: (code) => { if (!done) { exit = code ?? process.exitCode; done = true; } throw STOP; },
  };
  globalThis.process = process;

  // same seed, same numbers; and a clock that does not move
  let seed = 0x9e3779b9;
  Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const Real = Date, NOW = Real.UTC(2000, 0, 1);
  function Fixed(...a) {
    if (!new.target) return new Real(NOW).toString();
    return Reflect.construct(Real, a.length ? a : [NOW], new.target);
  }
  Fixed.prototype = Real.prototype;
  Fixed.now = () => NOW;
  Fixed.parse = Real.parse;
  Fixed.UTC = Real.UTC;
  Real.prototype.constructor = Fixed; // the real constructor is otherwise one property away
  globalThis.Date = Fixed;

  // There are no locale rules in this engine. Left in place these answer differently from Node without saying so.
  const noLocale = (name) => function () { throw new Error(`${name} needs locale rules the portable sandbox does not have: format or compare by hand, or run --native`); };
  String.prototype.localeCompare = noLocale('localeCompare');
  for (const Type of [Object, Number, BigInt, Array, Real]) Type.prototype.toLocaleString = noLocale('toLocaleString');
  Real.prototype.toLocaleDateString = noLocale('toLocaleDateString');
  Real.prototype.toLocaleTimeString = noLocale('toLocaleTimeString');

  // ---- the run's files: names are relative to /run, and nothing is above it
  const norm = (p, from = '') => {
    p = String(p);
    if (p.startsWith('/') && p !== '/run' && !p.startsWith('/run/')) return null;
    const parts = [];
    for (const s of (p.startsWith('/') ? p.slice(4) : `${from}/${p}`).split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(s);
    }
    return parts.join('/');
  };
  const fail = (code, p, what) => Object.assign(new Error(`${code}: ${what}, '${p}'`), { code });
  const at = (p) => { const n = norm(p); if (n === null) throw fail('ENOENT', p, 'no such file or directory'); return n; };
  const isDir = (n) => n === '' || [...files.keys()].some((k) => k.startsWith(n + '/'));
  const store = (p, text) => {
    if (typeof text !== 'string') throw new TypeError('the portable sandbox writes text only');
    if (!done) files.set(at(p), text);
  };
  const fs = {
    readFileSync: (p) => { const n = at(p); if (!files.has(n)) throw fail('ENOENT', p, 'no such file or directory'); return files.get(n); },
    writeFileSync: (p, data) => store(p, data),
    appendFileSync: (p, data) => store(p, (files.get(at(p)) || '') + data),
    existsSync: (p) => { const n = norm(p); return n !== null && (files.has(n) || isDir(n)); },
    readdirSync: (p) => {
      const n = at(p);
      if (!isDir(n)) throw fail(files.has(n) ? 'ENOTDIR' : 'ENOENT', p, 'not a directory');
      const pre = n ? n + '/' : '';
      return [...new Set([...files.keys()].filter((k) => k.startsWith(pre)).map((k) => k.slice(pre.length).split('/')[0]))].sort();
    },
    unlinkSync: (p) => { if (!done && !files.delete(at(p))) throw fail('ENOENT', p, 'no such file or directory'); },
    mkdirSync: () => undefined, // folders are only the names of the files in them
  };

  const clean = (p) => {
    const abs = p.startsWith('/'), parts = [];
    for (const s of p.split('/')) {
      if (!s || s === '.') continue;
      if (s === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (s !== '..' || !abs) parts.push(s);
    }
    return (abs ? '/' : '') + parts.join('/') || '.';
  };
  const path = {
    sep: '/',
    join: (...a) => clean(a.filter(Boolean).join('/') || '.'),
    resolve: (...a) => clean(a.reduce((acc, s) => (s.startsWith('/') ? s : `${acc}/${s}`), '/run')),
    dirname: (p) => { const i = p.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i); },
    basename: (p, ext) => { const b = p.slice(p.lastIndexOf('/') + 1); return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b; },
    extname: (p) => { const b = p.slice(p.lastIndexOf('/') + 1), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
  };

  // ---- assert, strict where Node's strict functions are
  const deep = (a, b, seen = new Map()) => {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (seen.get(a) === b) return true;
    seen.set(a, b);
    if (a instanceof Real) return Object.is(a.getTime(), b.getTime());
    if (a instanceof RegExp) return String(a) === String(b);
    if (a instanceof Error && (a.message !== b.message || a.name !== b.name)) return false;
    if (a instanceof Set || a instanceof Map) {
      const left = [...b];
      if (a.size !== left.length) return false;
      return [...a].every((x) => { const i = left.findIndex((y) => deep(x, y, new Map(seen))); if (i < 0) return false; left.splice(i, 1); return true; });
    }
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.prototype.propertyIsEnumerable.call(b, k) && deep(a[k], b[k], seen));
  };
  const no = (message, fallback) => { if (message instanceof Error) throw message; throw Object.assign(new Error(message || fallback), { name: 'AssertionError' }); };
  const make = (strict) => {
    const ok = (v, m) => { if (!v) no(m, 'The expression evaluated to a falsy value'); };
    const same = strict ? Object.is : (x, y) => x == y || (Number.isNaN(x) && Number.isNaN(y)); // eslint-disable-line eqeqeq
    const a = (v, m) => ok(v, m);
    a.ok = ok;
    a.equal = (x, y, m) => { if (!same(x, y)) no(m, `Expected ${show(x)} to equal ${show(y)}`); };
    a.notEqual = (x, y, m) => { if (same(x, y)) no(m, `Expected ${show(x)} to differ`); };
    a.strictEqual = (x, y, m) => { if (!Object.is(x, y)) no(m, `Expected values to be strictly equal: ${show(x)} !== ${show(y)}`); };
    a.notStrictEqual = (x, y, m) => { if (Object.is(x, y)) no(m, `Expected ${show(x)} to differ`); };
    a.deepStrictEqual = (x, y, m) => { if (!deep(x, y)) no(m, `Expected values to be strictly deep-equal: ${show(x)} !== ${show(y)}`); };
    if (strict) { a.deepEqual = a.deepStrictEqual; a.equal = a.strictEqual; a.notEqual = a.notStrictEqual; } // loose deepEqual is not offered
    a.notDeepStrictEqual = (x, y, m) => { if (deep(x, y)) no(m, 'Expected values to differ'); };
    a.fail = (m) => no(m, 'Failed');
    a.throws = (f, m) => { try { f(); } catch (e) { if (e === STOP) throw e; return; } no(typeof m === 'string' ? m : undefined, 'Missing expected exception'); };
    a.doesNotThrow = (f, m) => { try { f(); } catch (e) { if (e === STOP) throw e; no(m, `Got unwanted exception: ${show(e)}`); } };
    return a;
  };
  const assert = make(false);
  assert.strict = make(true);

  const builtins = { fs, path, assert, 'assert/strict': assert.strict };
  const builtin = (spec) => {
    const name = spec.startsWith('node:') ? spec.slice(5) : spec;
    if (Object.prototype.hasOwnProperty.call(builtins, name)) return builtins[name];
    throw new Error(`'${spec}' is not in the portable sandbox (it has fs, path, assert and the run's own files)`);
  };

  const cache = new Map(), compiled = new Map();
  let main = null, staged = null; // the entry script's module: `require.main === module` is how a script asks if it is the one run
  const folder = (name) => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '');
  const requireFrom = (dir) => {
    const require = (spec) => {
      if (!spec.startsWith('.') && !spec.startsWith('/')) return builtin(spec);
      const n = norm(spec, spec.startsWith('/') ? '' : dir);
      const found = n !== null && [n, `${n}.js`, `${n}.cjs`, `${n}.json`, `${n}/index.js`].find((c) => files.has(c));
      if (!found) throw Object.assign(new Error(`Cannot find module '${spec}'`), { code: 'MODULE_NOT_FOUND' });
      return load(found);
    };
    require.main = main;
    return require;
  };
  const load = (name) => {
    if (cache.has(name)) return cache.get(name).exports;
    const module = { exports: {} };
    main = main || module;
    cache.set(name, module);
    const source = files.get(name);
    if (name.endsWith('.json')) module.exports = JSON.parse(source);
    else {
      const dir = folder(name), require = requireFrom(dir);
      // compiled by the host under the file's own name, so a trace says where; a file it could not compile
      // is compiled here, where it fails as it would in Node
      const run = compiled.get(name) || new Function('exports', 'require', 'module', '__filename', '__dirname', source.replace(/^#!.*/, '')); // regex-ok: a script's #! line
      run(module.exports, require, module, `/run/${name}`, dir ? `/run/${dir}` : '/run');
    }
    return module.exports;
  };

  const uncaught = (e) => { reserve = null; if (e === STOP || done) return; done = true; exit = 1; out.stderr += `Uncaught ${show(e)}\n`; };
  globalThis.__run = {
    builtin,
    define: (name, f) => { compiled.set(name, f); },
    enter: (name, source) => {
      const module = { exports: {} }, dir = folder(name);
      cache.set(name, module);
      main = module;
      staged = { source, args: [module.exports, requireFrom(dir), module, `/run/${name}`, dir ? `/run/${dir}` : '/run'] };
    },
    take: () => { const { source } = staged; staged.source = undefined; return source; },
    start: (f) => f.apply(staged.args[0], staged.args),
    load: (name) => { try { load(name); } catch (e) { uncaught(e); } },
    uncaught,
    result: () => { reserve = null; return JSON.stringify({ ...out, exit: exit ?? process.exitCode, truncated, files: [...files] }); },
  };
}

// ---- outside the engine ------------------------------------------------------------------------------------------

const FS_NAMES = 'readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, unlinkSync, mkdirSync';
const PATH_NAMES = 'sep, join, resolve, dirname, basename, extname';
const ASSERT_NAMES = 'ok, equal, notEqual, strictEqual, notStrictEqual, deepStrictEqual, notDeepStrictEqual, fail, throws, doesNotThrow';
const SHIMS = { fs: FS_NAMES, path: PATH_NAMES, assert: ASSERT_NAMES, 'assert/strict': `${ASSERT_NAMES}, deepEqual` };

/** what `import` is given for a name: a built-in's shim, a file of the run, or a CommonJS file wrapped as one */
function moduleSource(files, name) {
  const bare = name.startsWith('node:') ? name.slice(5) : name;
  if (Object.prototype.hasOwnProperty.call(SHIMS, bare)) return `const m = __run.builtin(${JSON.stringify(bare)}); export default m; export const { ${SHIMS[bare]} } = m;`;
  if (!files.has(name)) return null;
  const source = files.get(name).replace(/^#!.*/, ''); // regex-ok: a script's #! line
  if (name.endsWith('.json')) return `export default ${source};`;
  const esm = name.endsWith('.mjs') || (!name.endsWith('.cjs') && /^\s*(import|export)\b/m.test(source)); // regex-ok: module syntax of a source file
  return esm ? source : `const m = { exports: {} }; new Function('module', 'exports', ${JSON.stringify(source)})(m, m.exports); export default m.exports;`;
}

const resolveImport = (base, spec) => {
  if (!spec.startsWith('.') && !spec.startsWith('/run/')) return spec;
  const parts = spec.startsWith('/run/') ? [] : base.split('/').slice(0, -1);
  for (const s of (spec.startsWith('/run/') ? spec.slice(5) : spec).split('/')) {
    if (s === '..') parts.pop(); else if (s && s !== '.') parts.push(s);
  }
  return parts.join('/');
};

// What a run is recorded as having run in: the engine, and a fingerprint of this file's own code, which is as much
// part of what a script sees as the engine is. Change either and old results are not repeats of new ones.
/** the engine, in a memory that cannot grow past MEMORY. The engine's own limit does not count what it allocates in
 *  this build (a script took 2 GB under a 256 MB limit), so the cap is on the WebAssembly memory, which the host
 *  enforces. One engine per run. */
export const loadEngine = (core, variant) => core.newQuickJSWASMModuleFromVariant(core.newVariant(variant, {
  wasmMemory: new WebAssembly.Memory({ initial: 256, maximum: MEMORY / 65536 }), // in 64 KiB pages; it starts at 16 MB
}));

export const ENGINE = `quickjs-0.32.0+${Array.from(sha256(new TextEncoder().encode([LIMIT, MEMORY, STACK, loadEngine, world, moduleSource, resolveImport, runInEngine].join('\n'))), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 8)}`;

/**
 * engine: { core, QuickJS } from lib/quickjs. job: { files: [{path, text}], script, timeoutMs }.
 * Returns the same shape as the native sandbox, plus `unseen`: the script uses async code, where a failure that
 * nothing awaits or catches is seen only when it is the entry's last statement, so a clean exit is not proof.
 */
export function runInEngine({ core, QuickJS }, { files, script, timeoutMs }) {
  const given = new Map(files.map((f) => [f.path, f.text]));
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY);
  runtime.setMaxStackSize(STACK);
  const deadline = Date.now() + timeoutMs;
  runtime.setInterruptHandler(core.shouldInterruptAfterDeadline(deadline));
  runtime.setModuleLoader((name) => moduleSource(given, name) ?? { error: new Error(`'${name}' is not in the portable sandbox (it has fs, path, assert and the run's own files)`) }, resolveImport);
  const vm = runtime.newContext();
  const result = { runtime: ENGINE, sandbox: 'wasm', exit: 1, stdout: '', stderr: '', wrote: {}, timedOut: false, truncated: false };
  if ([...given.values()].some((t) => /\basync\b|\bPromise\b|\.then\(/.test(t))) result.unseen = true; // regex-ok: keywords of a source file

  // a failure of the engine's own making (deadline, memory, stack) or of the script's syntax, as the host sees it
  let broken = false;
  const broke = (error) => {
    const e = vm.dump(error);
    error.dispose();
    broken = true;
    if (Date.now() >= deadline) { result.timedOut = true; result.exit = null; } else result.stderr += `Uncaught ${e?.name || 'Error'}: ${e?.message ?? e}\n${e?.stack || ''}`;
  };
  const evaluate = (code, name, type) => {
    const r = vm.evalCode(code, name, { type });
    if (r.error) { broke(r.error); return null; }
    return r.value;
  };
  const call = (code) => { const h = evaluate(code, 'host.js', 'global'); if (!h) return null; const v = vm.dump(h); h.dispose(); return v; };

  try {
    call(`(${world})(${JSON.stringify({ files: [...given], script, limit: LIMIT })});`);
    const entry = given.get(script).replace(/^#!.*/, ''); // regex-ok: a script's #! line
    const asModule = script.endsWith('.mjs') || (!script.endsWith('.cjs') && /^\s*(import|export)\b/m.test(entry)); // regex-ok: module syntax of a source file
    // every CommonJS file, under its own name (the wrapper shares the first line, so line numbers are the file's)
    let unreadable = null; // the entry, when it will not compile as the body of a function
    for (const [name, text] of given) {
      if (!name.endsWith('.js') && !name.endsWith('.cjs')) continue;
      const body = text.replace(/^#!.*/, ''); // regex-ok: a script's #! line
      const r = vm.evalCode(`__run.define(${JSON.stringify(name)}, function (exports, require, module, __filename, __dirname) {${body}\n})`, name);
      if (!r.error) r.value.dispose();
      else if (name === script && !asModule) unreadable = r.error;
      else r.error.dispose(); // not required, or not CommonJS: it fails when and if it is loaded
    }
    // an error thrown out of the entry: the script's world knows an exit from a failure
    const thrown = (error) => {
      if (Date.now() >= deadline) { broke(error); return; }
      runtime.setMemoryLimit(-1); // room to say what went wrong
      vm.setProp(vm.global, '__thrown', error);
      call('__run.uncaught(__thrown)');
      error.dispose();
    };
    let value = null;
    if (asModule) value = evaluate(entry, script, 'module');
    else {
      // eval inside a function gives the entry what Node gives it (`this`, its own variables, five arguments) and
      // hands back the value of its last statement: a promise there that rejects is a failure nothing else would
      // report (`main();`). One that only compiles as a function body (a top-level return) is loaded as a module is.
      const plain = vm.evalCode(entry, script, { type: 'global', compileOnly: true });
      if (!plain.error) {
        plain.value.dispose();
        call(`__run.enter(${JSON.stringify(script)}, ${JSON.stringify(entry)})`);
        const r = vm.evalCode('__run.start(function (exports, require, module, __filename, __dirname) { return eval(__run.take()) })', 'host.js', { type: 'global' });
        if (r.error) thrown(r.error); else value = r.value;
      } else {
        plain.error.dispose();
        if (unreadable) { broke(unreadable); unreadable = null; } // say where; do not run it
        else value = evaluate(`__run.load(${JSON.stringify(script)})`, 'host.js', 'global');
      }
    }
    unreadable?.dispose();
    const jobs = runtime.executePendingJobs();
    if (jobs.error) broke(jobs.error);
    let unsettled = false;
    if (value) {
      const state = vm.getPromiseState(value);
      if (state.type === 'rejected') {
        vm.setProp(vm.global, '__thrown', state.error);
        call('__run.uncaught(__thrown)');
        state.error.dispose();
      } else if (state.type === 'pending') unsettled = asModule;
      else if (!state.notAPromise) state.value.dispose();
      value.dispose();
    }
    // the script is over: collecting what it said must not be cut off by its own limits
    runtime.removeInterruptHandler();
    runtime.setMemoryLimit(-1);
    const told = call('__run.result()');
    if (told !== null) {
      const r = JSON.parse(told);
      result.stdout = r.stdout;
      result.stderr = r.stderr + result.stderr;
      if (!result.timedOut) result.exit = broken ? r.exit || 1 : r.exit; // a crash is never exit 0
      result.truncated = r.truncated;
      const now = new Map(r.files);
      for (const [name, text] of now) if (given.get(name) !== text) result.wrote[name] = text;
      for (const name of given.keys()) if (!now.has(name)) result.wrote[name] = null;
      if (unsettled && !result.timedOut && !r.exit) { result.exit = 13; result.stderr += 'the script never finished: it awaits something that cannot happen here\n'; }
    }
  } catch (e) {
    // the engine itself gave way (memory or stack): what it could not report is said from outside
    if (Date.now() >= deadline) { result.timedOut = true; result.exit = null; } else result.stderr += `the engine stopped: ${e.message || e} (out of memory or stack)\n`;
  }
  return result; // no dispose: one engine per run, and a stopped one cannot be taken apart cleanly
}
