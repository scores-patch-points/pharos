// carrier-fs: a folder as a carrier (Node). Point it at a directory inside iCloud Drive, Dropbox, Syncthing, a Filen sync folder,
// a network share or a USB stick: those tools copy files, and segments are immutable and uniquely named, so they cannot conflict.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function folderCarrier(dir) {
  const root = path.resolve(dir);
  const abs = (n) => path.join(root, ...n.split('/'));
  return {
    root,
    list() {
      if (!fs.existsSync(root)) return [];
      const out = [];
      for (const w of fs.readdirSync(root, { withFileTypes: true })) {
        if (!w.isDirectory() || w.name.startsWith('.')) continue;
        for (const f of fs.readdirSync(path.join(root, w.name))) if (f.endsWith('.seg')) out.push(`${w.name}/${f}`); // temp and conflict-copy names do not match
      }
      return out;
    },
    get(n) { try { return new Uint8Array(fs.readFileSync(abs(n))); } catch (e) { return null; } },
    putNew(n, bytes) {
      const p = abs(n); fs.mkdirSync(path.dirname(p), { recursive: true });
      if (fs.existsSync(p)) { if (Buffer.compare(fs.readFileSync(p), Buffer.from(bytes)) === 0) return; throw new Error(`${n} exists with different bytes; carriers never overwrite`); }
      const tmp = path.join(path.dirname(p), `.tmp-${crypto.randomBytes(6).toString('hex')}`); // written whole, then renamed: no reader of this folder sees half a file
      fs.writeFileSync(tmp, bytes, { flag: 'wx' }); fs.renameSync(tmp, p);
    },
  };
}
