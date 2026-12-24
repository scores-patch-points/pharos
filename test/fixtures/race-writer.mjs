// race-writer.mjs — one of several processes writing under the writer name "w" (test/concurrent.test.mjs, test/lock.test.mjs).
//   node race-writer.mjs <dir> <format> <bulk|weave> <tag> <rounds>
import fs from 'node:fs';
import path from 'node:path';
import { open, putBlob, weave, weaveMany } from '../../lib/pharos.mjs';

const [dir, format, mode, tag, rounds] = process.argv.slice(2);
const h = open('t', { dir, writer: 'w', format, frame: false });
fs.writeFileSync(path.join(dir, `${tag}.ready`), '');
while (!fs.existsSync(path.join(dir, 'go'))) { /* start together */ }
const hashes = [];
for (let i = 0; i < Number(rounds); i++) {
  const note = { cell: 'INS·Figure', kind: 'note', addr: `${tag}:${i}`, body: { i, pad: 'x'.repeat(3000) } };
  if (mode === 'weave') weave(h, note);
  else { hashes.push(putBlob(h, Buffer.alloc(20000, `${tag}-${i};`))); weaveMany(h, [note]); }
}
fs.writeFileSync(path.join(dir, `${tag}.hashes`), JSON.stringify(hashes));
