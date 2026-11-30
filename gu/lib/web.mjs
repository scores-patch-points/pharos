// web.mjs — the retrieval door: question -> evidence text from the open web.
// Wikipedia's public API (no key). Records nothing here; the caller reads it.
const UA = { "User-Agent": "fold-research/1 (scores-patch-points)" };
const get = async (u) => (await fetch(u, { headers: UA })).json();

/** search(query) -> page titles (top N). */
export async function search(query, { limit = 3, lang = "en" } = {}) {
  const u = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`;
  const j = await get(u); return (j.query?.search ?? []).map((x) => x.title);
}
/** extract(title) -> plain text of the page (first `chars`). */
export async function extract(title, { chars = 4000, lang = "en" } = {}) {
  const u = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&titles=${encodeURIComponent(title)}`;
  const j = await get(u); const p = Object.values(j.query?.pages ?? {})[0]; return (p?.extract ?? "").slice(0, chars);
}
/** retrieve(question) -> [{ title, text }] for the top pages that have text. */
export async function retrieve(question, { limit = 2 } = {}) {
  const titles = await search(question, { limit });
  const out = [];
  for (const t of titles) { try { const text = await extract(t); if (text) out.push({ title: t, text }); } catch { /* skip */ } }
  return out;
}
export default { search, extract, retrieve };
