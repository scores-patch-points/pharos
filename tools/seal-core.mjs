#!/usr/bin/env node
// Re-seal: write the sha256 of lib/core.mjs into lib/pharos.mjs (CORE_SHA). Run after editing core.mjs.
// lib/pharos.mjs refuses to load when the two disagree, so a pinned door still covers all of the code.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib');
const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(lib, 'core.mjs'))).digest('hex');
const file = path.join(lib, 'pharos.mjs'), src = fs.readFileSync(file, 'utf8');
const next = src.replace(/const CORE_SHA = '[0-9a-fA-FPLACEHOLDER]*';/, `const CORE_SHA = '${sha}';`);
if (next === src && !src.includes(sha)) { console.error('could not find CORE_SHA in lib/pharos.mjs'); process.exit(1); }
fs.writeFileSync(file, next);
console.log(`sealed core.mjs ${sha.slice(0, 16)} into lib/pharos.mjs`);
