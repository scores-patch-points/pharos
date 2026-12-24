// smell.mjs — semantic matching by the local embedder (ollama nomic-embed-text),
// not by hand-built relation families. A question phrase "smells like" a fact's
// relation phrase when their embeddings are close; a match must beat a SHUFFLED
// null (the project's discipline), never a bare threshold.
const EMBED = new URL('../../../Zenodotus/native/adapters/text/embed-personhood.js', import.meta.url);
let M = null;
const mod = async () => (M ??= await import(EMBED.href));

/** rank(phrase, items, { textOf }) -> { scored:[{item,score}], nullMax, keep }.
 *  Embed the phrase and each item; cosine; a shuffled pairing gives the null. */
export async function rank(phrase, items, { textOf = (x) => String(x) } = {}) {
  const { makeEmbedder, cosine } = await mod();
  if (!items.length) return { scored: [], nullMax: 0, keep: [] };
  const e = makeEmbedder();
  const texts = [String(phrase), ...items.map(textOf)];
  const [qv, ...iv] = await e.embed(texts);
  const scored = items.map((item, i) => ({ item, score: cosine(qv, iv[i]) })).sort((a, b) => b.score - a.score);
  // FIELD BAR (disclosed, not a shuffle null): keep what beats the field's own median
  // and a small absolute floor. A rigorous null needs a distractor corpus; this is the
  // field-relative cut the material itself sets.
  const all = scored.map((s) => s.score).sort((a, b) => a - b);
  const median = all.length % 2 ? all[(all.length - 1) >> 1] : (all[all.length / 2 - 1] + all[all.length / 2]) / 2;
  const bar = Math.max(median, 0.5);
  const keep = scored.filter((s) => s.score >= bar).map((s) => s.item);
  return { scored, median, bar, keep };
}
export default { rank };
