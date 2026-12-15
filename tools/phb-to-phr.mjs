#!/usr/bin/env node
// Carry a log written by the previous pharos (.phb and .jsonl files) into this one.
// Entry ids and causal links are kept. The old files are only read.
//   node tools/phb-to-phr.mjs <previous pharos checkout> <old log folder> <new log folder>
// Run it when nothing is writing the old log; running it again adds only what is new.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as P from '../lib/pharos.mjs';

const [prev, from, to] = process.argv.slice(2).map((p) => path.resolve(p));
if (!to) { console.error('usage: node tools/phb-to-phr.mjs <previous pharos checkout> <old log folder> <new log folder>'); process.exit(2); }
const Old = await import(pathToFileURL(path.join(prev, 'lib', 'pharos.mjs')));

let added = 0, blobs = 0, damaged = 0;
for (const file of fs.readdirSync(from).sort()) {
  const ext = path.extname(file);
  if (ext !== '.phb' && ext !== '.jsonl') continue;
  const writer = path.basename(file, ext);
  if (!/^[A-Za-z0-9._-]+$/.test(writer)) { console.error(`skipped, not a writer name: ${file}`); continue; }
  const h = P.open('converted', { dir: to, writer, frame: false });
  const { entries, corrupt } = Old.fileEntries(path.join(from, file));
  damaged += corrupt.length;
  const have = new Set(P.entries(h).map((e) => e.id));
  const fresh = entries.filter((e) => !have.has(e.id));
  P.appendTo(h, `${writer}.phr`, fresh);
  added += fresh.length;
  if (ext === '.phb') {
    for (const r of Old.phbRecords(fs.readFileSync(path.join(from, file)), { file }).records) {
      if (r.kind === 2) { P.putBlob(h, r.payload); blobs++; }
    }
  }
}
console.log(`carried ${added} entries and ${blobs} blobs; ${damaged} damaged records in the old files were left behind`);
