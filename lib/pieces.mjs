// pieces.mjs — WHAT WAS MADE IS KEPT ONCE. Some bytes on a log were said by nobody: a part made them, and would make the very same again (how letters follow one another in thirty languages, counted from
// the word lists). The entry that hands them over is their RECIPE: who made them, from what, and the sha256 of the bytes. The bytes stand in one folder for all the logs of an instance, each piece once,
// named by its sha256. A log is told where in the file `pieces.at` (the way there from the log); getBlob looks in the log first and then here, so whoever asks for a piece never sees the difference.
// GONE IS NOT LOST: a log carried off alone, or a folder emptied, lacks these bytes and getBlob says null, as for any blob that is not there. Whoever needs them asks for them again as at first,
// on the log, and the maker makes them again.
// ONLY FOR WHAT ITS MAKER CAN MAKE AGAIN: putMade is the maker saying so. What anyone said, and what came from outside, goes by putBlob and stays in the log.
// Without `pieces.at`, or in a sealed folder (these bytes would lie open), all of it goes into the log as before. TYPED GAP: nothing here is ever cleared out; a piece no log names any more stays.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sealedRoot } from './disk.mjs';

const SIGN = 'pieces.at', hex = (b) => crypto.createHash('sha256').update(b).digest('hex');
/** givePieces(dir, place): the log in folder `dir` keeps what was made in the folder `place` from now on */
export function givePieces(dir, place) { fs.mkdirSync(place, { recursive: true }); fs.mkdirSync(dir, { recursive: true }); const way = path.relative(path.resolve(dir), path.resolve(place)), f = path.join(dir, SIGN); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== way) fs.writeFileSync(f, way); }
/** the folder a log keeps what was made in, or null */
export function placeOf(dir) { let way; try { way = fs.readFileSync(path.join(dir, SIGN), 'utf8'); } catch { return null; } const at = path.resolve(dir, way); return !sealedRoot(dir) && fs.existsSync(at) ? at : null; }
/** the piece of that name, or null: a damaged one is as good as none */
export function pieceAt(place, hash) { if (!place || !/^[0-9a-f]{64}$/.test(hash)) return null; let b; try { b = fs.readFileSync(path.join(place, hash)); } catch { return null; } return hex(b) === hash ? b : null; } // regex-ok: a sha256
export function putPiece(place, bytes) {
  const hash = hex(bytes); if (pieceAt(place, hash)) return hash;
  const own = path.join(place, `${hash}.${process.pid}`); fs.writeFileSync(own, bytes); fs.renameSync(own, path.join(place, hash)); return hash;
}
