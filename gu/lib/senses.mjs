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

// ── Tier 3 instruments: sight (OCR/PDF), hearing (ASR), translation — REAL where installed ──
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const has = (bin) => { try { execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const gap = (name, why) => Object.assign(new Error(`${name}: ${why}`), { gap: name, why });
export const available = () => ({ ocr: has('tesseract'), pdf: has('pdftotext'), audio: has('whisper-cli'), media: has('ffmpeg'), translate: 'hyperlexicon' });

// ── Translation by the HYPERLEXICON (not a model): walk each word's node over `link:translation`
//    to its nodes in other languages (HyperlexiconBin@2, ~/hyperlexicon/v2 or HYPERLEXICON_BIN).
//    Concept-level: where the store has no link for a word/language, that is a typed gap, never a guess.
let __hl;
export async function hyperlexiconStore() {
  if (__hl !== undefined) return __hl;
  const dir = process.env.HYPERLEXICON_BIN || process.env.HYPERLEXICON_DIR || (process.env.HOME + '/hyperlexicon/v2');
  if (!fs.existsSync(dir)) { __hl = null; return null; }
  try { const B = await import(new URL('../../../janus/native/organs/hyperlexicon/bin.mjs', import.meta.url).href); __hl = B.openHyperlexiconBin(dir); }
  catch { __hl = null; }
  return __hl;
}
const HL_LANGS = ['zh', 'cmn', 'ja', 'lzh', 'yue', 'nan', 'en'];
const hlNames = (H, w, l) => H.answer({ op: 'names', surfaces: [w], lang: l })?.surfaces?.[w]?.written ?? [];
const hlHas = (H, w) => HL_LANGS.some((l) => hlNames(H, w, l).length > 0);
/** Segment unspaced Han/Kana runs by greedy longest-match against the store's own vocabulary (the store IS the dictionary). */
function segmentStore(H, text) {
  const out = [], re = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[^\s\p{P}\p{S}]+/gu;
  let m; while ((m = re.exec(String(text ?? '')))) {
    const run = m[0];
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(run)) { out.push(run); continue; }
    let i = 0; while (i < run.length) { let hit = null; for (let k = Math.min(run.length, i + 6); k > i; k--) { const s = run.slice(i, k); if (hlHas(H, s)) { hit = s; break; } } if (hit) { out.push(hit); i += hit.length; } else { out.push(run[i]); i += 1; } }
  }
  return out;
}
export async function hyperlexiconTranslate(text, { from = 'en', to = 'en' } = {}) {
  const H = await hyperlexiconStore();
  if (!H) return { gap: 'hyperlexicon-absent', why: 'no HyperlexiconBin@2 at HYPERLEXICON_BIN / ~/hyperlexicon/v2' };
  const toks = segmentStore(H, text);
  if (!toks.length) return { from, to, head: H.head, total: 0, covered: 0, gap: 'empty_text', rows: [] };
  const rows = [];
  for (const w of toks) {
    const nodes = [];
    for (const l of HL_LANGS) for (const r of hlNames(H, w, l)) if (r.kind === 'lemma') nodes.push({ node: r.node, lang: l });
    const translations = [];
    for (const { node } of nodes) for (const l of H.answer({ op: 'relations', id: node })?.links ?? []) if (l.kind === 'link:translation' && (!to || l.lang === to)) translations.push({ node: l.to, lang: l.lang });
    rows.push({ word: w, nodes, translations });
  }
  const covered = rows.filter((r) => r.nodes.length).length;   // words the store knows (a node), regardless of link direction
  return { from, to, head: H.head, total: toks.length, covered, gap: covered ? null : 'no_words_in_store', rows };
}


export function ocrFile(file) { if (!has('tesseract')) throw gap('no_ocr_medium', 'tesseract not installed'); return execFileSync('tesseract', [file, 'stdout'], { encoding: 'utf8' }); }
export function pdfFile(file) { if (!has('pdftotext')) throw gap('no_pdf_medium', 'pdftotext not installed'); return execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' }); }
export async function audioFile(file) {
  if (!has('whisper-cli')) throw gap('no_audio_medium', 'whisper-cli not installed');
  const def = process.env.HOME + '/.cache/whisper/ggml-base.en.bin';
  const model = process.env.WHISPER_MODEL || (fs.existsSync(def) ? def : null);
  if (!model) throw gap('no_asr_model', 'set WHISPER_MODEL to a ggml whisper model');
  try { const out = execFileSync('whisper-cli', ['-m', model, '-f', file, '-nt'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); if (out && out.trim()) return out.trim(); } catch { /* fall through */ }
  const f = file.replace(/\.[^.]+$/, '') + '.txt'; try { return fs.readFileSync(f, 'utf8'); } catch { throw gap('asr_empty', file); }
}
/** materialize({path, kind}) -> { text, sense, model? } — a media source becomes text through
 *  its instrument; an absent tool is a TYPED GAP, never a silent skip. */
export async function materialize(src = {}) {
  const p = String(src.path ?? ''); const ext = (p.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() ?? '';
  try {
    if (['png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'gif', 'webp'].includes(ext)) return { text: ocrFile(p), sense: 'sight' };
    if (ext === 'pdf') return { text: pdfFile(p), sense: 'sight' };
    if (['wav', 'mp3', 'm4a', 'flac', 'ogg', 'aac'].includes(ext)) return { text: await audioFile(p), sense: 'hearing' };
    if (src.text != null) return { text: src.text, sense: 'text' };
  } catch (e) { return { gap: e.gap ?? 'materialize_failed', why: e.why ?? String(e), sense: ext }; }
  return { gap: 'unknown_medium', path: p };
}

/** translateWord(word, {from,to}) -> { surface, node, lang } | { gap }
 *  A word -> its lemma node -> a link:translation to a node in `to` -> that node's own surface in `to`.
 *  This is the hyperlexicon speaking another language; a missing link is a typed gap, never invented. */
export async function translateWord(word, { from = 'en', to = 'en' } = {}) {
  const H = await hyperlexiconStore();
  if (!H) return { gap: 'hyperlexicon-absent' };
  const written = H.answer({ op: 'names', surfaces: [String(word)], lang: from })?.surfaces?.[word]?.written ?? [];
  for (const r of written.filter((x) => x.kind === 'lemma')) {
    for (const l of H.answer({ op: 'relations', id: r.node })?.links ?? []) {
      if (l.kind !== 'link:translation' || l.lang !== to) continue;
      const sf = H.answer({ op: 'surfaces', id: l.to, lang: to })?.surfaces ?? [];
      const lemma = sf.find((x) => x.kind === 'lemma') ?? sf[0];
      if (lemma) return { surface: lemma.surface, node: l.to, lang: to };
    }
  }
  return { gap: 'no_translation_link', word, to };
}

// ── THE WALL: this apparatus establishes COHERENCE, not CORRESPONDENCE ──
export function oracle() { return { status: 'coherence_only', gap: 'no_oracle', why: 'coherence is not correspondence; only an oracle settles fact' }; }
