#!/usr/bin/env node
// say-file.mjs <in> <out.jsonl>: SAY A FILE OF SAYINGS TO THE INSTANCE BY ITS OWN DOOR, AND KEEP WHAT CAME BACK AS IT CAME (owner, 2026-12-30: a scoreboard must not need a part to start the others). Nothing here reads,
// scores or shortens an answer.
//   <in>    a JSON list of sayings, or one saying a line. A saying: a text, or { id?, text, asker?, locale?, warm? }; whatever else stands on it is left alone. Without an id it is told by its place, from 0
//             asker   whose saying it is; without one every saying is somebody new, so none is answered from another
//             warm    said first and not kept: something to say in a language before it is tried in it, so that what the parts learn when it is first spoken is learnt
//   <out>   one line a saying: { id, heard, language, words, ms } or { id, stopped, ms }     heard: the reply as it stands; words: the same in the words of whichever part offers "words"
//   --wait <seconds>    how long to wait, before each saying, for the parts to have nothing left to do between sayings (standing.mjs). `waited: false` on the line of one that was said before they had. None given: 0
// Taken up again where it stopped: an id already in <out> is not said again. MS=<milliseconds>: stop before the next saying when that is over.
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url"; import { offer } from "./place.mjs"; import { openDoor } from "./door.mjs";
const a = process.argv.slice(2), i = a.indexOf("--wait"), wait = i < 0 ? 0 : Number(a.splice(i, 2)[1]) * 1000, [from, to] = a; if (!from || !to || a.length > 2 || !(wait >= 0)) { console.error("refused: usage: node say-file.mjs <in> <out.jsonl> [--wait <seconds>]"); process.exit(2); }
const raw = fs.readFileSync(from, "utf8"), read = raw.trimStart().startsWith("[") ? JSON.parse(raw) : raw.split("\n").filter((l) => l.trim()).map((l) => (l.trimStart().startsWith("{") ? JSON.parse(l) : l)), list = read.map((x, n) => ({ id: n, ...(typeof x === "string" ? { text: x } : x) })), lines = fs.existsSync(to) ? fs.readFileSync(to, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [], done = new Set(lines.map((l) => l.id)), todo = list.filter((x) => !x.warm && !done.has(x.id)), end = Date.now() + Number(process.env.MS ?? Infinity), run = `${path.basename(to)}-${lines.length}`;
if (todo.length) { const at = offer("words"), words = at ? (await import(pathToFileURL(at).href)).words : null, D = await openDoor({}); for (const g of D.gaps) console.error(`gap: ${g}`); await D.settled(wait);
  for (const [n, x] of list.filter((x) => x.warm).entries()) { try { await D.hear(x.text, `${run}-warm-${n}`, null, x.locale ?? null); } catch (e) { console.error(`not kept, and stopped: ${e.message}`); } }
  for (const x of todo) { if (Date.now() > end) break; const calm = await D.settled(wait), t = Date.now(); let out; try { const r = await D.hear(x.text, x.asker ?? `${run}-${x.id}`, null, x.locale ?? null); out = { heard: r, language: r.language ?? null, ...(words ? { words: words(r) } : {}) }; } catch (e) { out = { stopped: String(e.message).slice(0, 400) }; }
    fs.appendFileSync(to, `${JSON.stringify({ id: x.id, ...out, ...(calm ? {} : { waited: false }), ms: Date.now() - t })}\n`); done.add(x.id); }
  D.close(); }
console.log(`said ${list.filter((x) => !x.warm && done.has(x.id)).length} of ${list.filter((x) => !x.warm).length}`); process.exit(0);
