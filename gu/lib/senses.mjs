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
export const available = () => ({ ocr: has('tesseract'), pdf: has('pdftotext'), audio: has('whisper-cli'), media: has('ffmpeg'), translate: 'ollama' });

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
export async function translateText(text, model = process.env.FOLD_TRANSLATE_MODEL || 'gemma2:2b') {
  const r = await fetch((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt: `Translate the following into English. Output only the translation, no notes:\n\n${text}`, stream: false }) });
  if (!r.ok) throw gap('no_translator', `ollama ${r.status}`);
  const j = await r.json(); const t = (j.response ?? '').trim(); if (!t) throw gap('translate_empty', text.slice(0, 40)); return t;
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

// ── THE WALL: this apparatus establishes COHERENCE, not CORRESPONDENCE ──
export function oracle() { return { status: 'coherence_only', gap: 'no_oracle', why: 'coherence is not correspondence; only an oracle settles fact' }; }
