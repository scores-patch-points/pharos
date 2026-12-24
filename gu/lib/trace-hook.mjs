// gu/lib/trace-hook.mjs: preloaded (node --import) by `gu pin` to record exactly which files a run loads: every module through the loader,
// every other file through readFileSync. Written to $GU_TRACE_OUT at exit. Paths only; nothing is read twice or interpreted.
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const seen = new Set();
registerHooks({ load(url, ctx, next) { if (url.startsWith('file:')) seen.add(fileURLToPath(url)); return next(url, ctx); } });
const read = fs.readFileSync;
fs.readFileSync = function (p, ...rest) { if (typeof p === 'string') seen.add(p); return read.call(this, p, ...rest); };
process.on('exit', () => { if (process.env.GU_TRACE_OUT) fs.writeFileSync(process.env.GU_TRACE_OUT, JSON.stringify([...seen])); });
