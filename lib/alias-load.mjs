// alias-load.mjs — load per-language alias files (the only I/O in the alias layer).
// glyph.mjs stays pure; this reads aliases/<lang>.json and registers the names.
import fs from "node:fs";
import path from "node:path";
import { registerLanguage, languagesWithAliases } from "./glyph.mjs";

/** loadAliasDir(dir) -> [lang...]. Reads every <lang>.json in dir and registers it. */
export function loadAliasDir(dir) {
  if (!fs.existsSync(dir)) return [];
  const loaded = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const json = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      const lang = json.lang || f.replace(/\.json$/, "");
      if (json.operators && json.grains) { registerLanguage(lang, { operators: json.operators, grains: json.grains }); loaded.push(lang); }
    } catch { /* a bad alias file is skipped, not fatal */ }
  }
  return loaded;
}

export { languagesWithAliases };
