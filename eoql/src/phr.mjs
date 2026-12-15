// phr.mjs: the bridge from EOQL to pharos's binary core (<writer>.phr). EOQL's vendored copy of the library is the frozen
// jsonl one (pinned, never edited); this file is the only place that uses the live library in this repo, and only for what
// the frozen copy cannot do: parse .phr bytes, append .phr records, and weave into a folder as .phr.
import path from 'node:path';
import * as live from '../../lib/pharos.mjs';

/** parse one <name>.phr stream of a folder (through the library's own cached, incremental reader); returns { ents, corrupt:[{file,line:null,offset,reason}], torn:{...}|null } */
export function readPhr(dir, name) {
  const f = name + '.phr';
  const c = live.streamInfo({ store: live.fsStore(dir) }, f);
  return {
    ents: c.ents,
    corrupt: c.corrupt.map((x) => ({ file: name, line: null, offset: x.offset, reason: x.reason })),
    torn: c.pending ? { file: name, line: null, offset: c.pending.offset, reason: c.pending.reason } : null,
  };
}

/** a live-library handle on a pharos folder (frame and kinds woven if absent, as lib.open always did) */
export function openPhr(dir, writer) { return live.open(path.basename(dir), { dir, writer }); }

/** append whole entries, verbatim, to <writer>.phr in the folder (one write, so a reader never sees half a batch) */
export function appendPhr(dir, writer, ents) {
  if (!ents.length) return;
  const h = live.open(path.basename(dir), { dir, writer, frame: false });
  live.appendTo(h, writer + '.phr', ents);
}
export const weavePhr = live.weave;
