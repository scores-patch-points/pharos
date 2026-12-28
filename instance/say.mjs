#!/usr/bin/env node
// say.mjs "…" ["…"]: say something to the instance in a terminal. The reply is read off the log and put in words by whichever part offers "words". RAW=1 prints what was heard as it stands.
import { pathToFileURL } from "node:url"; import { offer } from "./place.mjs"; import { openDoor } from "./door.mjs";
const at = offer("words"); if (!at) { console.error("refused: no repo here offers to put a reply in words"); process.exit(1); }
const { words } = await import(pathToFileURL(at).href), D = await openDoor({ can: process.env.ELINOR_CAN ?? null });
for (const g of D.gaps) console.error("gap: " + g);
for (const t of process.argv.slice(2)) { console.log(`> ${t}`); const r = await D.hear(t, "cli"); console.log(words(r)); if (process.env.RAW) console.log(JSON.stringify(r)); }
process.exit(0);
