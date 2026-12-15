#!/usr/bin/env node
// One portable run in its own process: the job as JSON on stdin, the result as JSON on stdout.
import fs from 'node:fs';
import { loadEngine, runInEngine } from '../lib/sandbox-quickjs.mjs';
import * as core from '../lib/quickjs/core/index.mjs';
import variant from '../lib/quickjs/release-sync/index.mjs';

const job = JSON.parse(fs.readFileSync(0, 'utf8'));
const QuickJS = await loadEngine(core, variant);
process.stdout.write(JSON.stringify(runInEngine({ core, QuickJS }, job)), () => process.exit(0));
