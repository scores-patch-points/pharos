// senses.mjs — Tier 2 (date/quantity arithmetic) and Tier 3 (structure/sight, language,
// cross-lingual) instruments for the falsifier. Deterministic where it can be; a SENSE WITH
// NO MEDIUM OR MODEL IS A TYPED GAP, never a silent pass.

// ── Tier 2: date & quantity arithmetic (exact, no model) ─────────────────────
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
export const weekdayOf = (y, m, d) => DAYS[utc(y, m, d).getUTCDay()];
export function addDays(y, m, d, n) { const t = utc(y, m, d); t.setUTCDate(t.getUTCDate() + n); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; }
export function daysBetween(a, b) { return Math.round((utc(b[0], b[1], b[2]) - utc(a[0], a[1], a[2])) / 86400000); }
/** nthWeekdayOfMonth(2003, 5, 'Sun', 4) -> day-of-month of the 4th Sunday of May 2003, or null */
export function nthWeekdayOfMonth(y, m, weekday, n) {
  if (!DAYS.includes(weekday) || n < 1 || m < 1 || m > 12) return null;
  const first = utc(y, m, 1).getUTCDay(), wd = DAYS.indexOf(weekday);
  const day = 1 + ((wd - first + 7) % 7) + (n - 1) * 7;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return day <= last ? day : null;
}
export const yearsIn = (t) => [...String(t ?? '').matchAll(/\b(1[0-9]{3}|20[0-9]{2})\b/g)].map((x) => +x[1]);
export const numbersIn = (t) => [...String(t ?? '').matchAll(/-?\d+(?:\.\d+)?/g)].map((x) => +x[0]);

/** dateQuantity(claim, texts) -> { status:'refute'|'pass'|'gap', why }. Conservative: refutes
 *  only on a clear year conflict (claim year absent from the material while the material
 *  carries years), never on a guess. */
export function dateQuantity(claim, texts = []) {
  const cy = [...new Set(yearsIn(claim))];
  if (!cy.length) return { status: 'pass', why: 'no_date_in_claim' };
  const ty = [...new Set(texts.flatMap(yearsIn))];
  if (!ty.length) return { status: 'gap', why: 'no_dates_in_material' };
  const missing = cy.filter((y) => !ty.includes(y));
  if (missing.length === cy.length) return { status: 'refute', why: `claim years ${cy} absent; material has ${ty}` };
  return { status: 'pass', why: 'year consistent' };
}

// ── Tier 3: structure (sight of tables/lists), language, cross-lingual ───────
const NON_LATIN = [[/\p{Script=Han}/u, 'Han'], [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 'Kana'], [/\p{Script=Hangul}/u, 'Hangul'], [/\p{Script=Arabic}/u, 'Arabic'], [/\p{Script=Hebrew}/u, 'Hebrew'], [/\p{Script=Cyrillic}/u, 'Cyrillic'], [/\p{Script=Greek}/u, 'Greek'], [/\p{Script=Devanagari}/u, 'Devanagari'], [/\p{Script=Thai}/u, 'Thai']];
/** scriptOf(text) -> 'Latin'|'Han'|… the dominant non-Latin script, else 'Latin'. */
export function scriptOf(text) { for (const [re, name] of NON_LATIN) if (re.test(String(text ?? ''))) return name; return 'Latin'; }

/** tables(text) -> [{ header:[cells], rows:[[cells]] }] — markdown pipe tables and TSV. This
 *  is sight-of-structure: read a table's cells, not its prose. */
export function tables(text) {
  const lines = String(text ?? '').split('\n'); const out = []; let cur = null;
  const cells = (l) => l.includes('\t') ? l.split('\t').map((x) => x.trim()) : l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((x) => x.trim());
  for (const l of lines) {
    const isTable = (l.includes('|') && l.split('|').length > 2) || (l.includes('\t'));
    if (!isTable) { if (cur) { out.push(cur); cur = null; } continue; }
    if (/^\s*\|?\s*:?-{2,}/.test(l)) continue;                       // markdown separator row
    const row = cells(l);
    if (!cur) cur = { header: row, rows: [] }; else cur.rows.push(row);
  }
  if (cur) out.push(cur); return out.filter((t) => t.header.length >= 2);
}

/** crossLingual(claim, text) -> { status, script } — a raw cross-lingual judgement needs a
 *  translator/model; without one it is a TYPED GAP, never an English guess. */
export function crossLingual(claim, text) {
  const cs = scriptOf(claim), ts = scriptOf(text);
  if (cs === ts) return { status: 'pass', script: ts };
  return { status: 'gap', why: 'cross_lingual_no_translator', claimScript: cs, textScript: ts };
}
export default { weekdayOf, addDays, daysBetween, nthWeekdayOfMonth, yearsIn, numbersIn, dateQuantity, scriptOf, tables, crossLingual };
