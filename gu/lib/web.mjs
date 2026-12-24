// web.mjs — the retrieval door: question -> evidence text from the open web, resilient.
// Every fetch may be routed through a proxy: set FETCH_PROXY to a template containing {url},
// e.g. FETCH_PROXY="https://xbcp-fetch.<acct>.workers.dev/?url={url}" (a Cloudflare Worker).
// Without a proxy, the r.jina.ai reader is used server-side (it clears the IP block Wikipedia and
// the engines put on us). Nothing here blind-parses: a 429/captcha/non-JSON FALLS THROUGH.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const PROXY = process.env.FETCH_PROXY || null;
const JINA = 'https://r.jina.ai/';

const decode = (s) => String(s ?? '')
  .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&#\d+;/g, '').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const proxied = (u) => (PROXY ? (PROXY.includes('{url}') ? PROXY.replace('{url}', encodeURIComponent(u)) : PROXY + encodeURIComponent(u)) : null);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'web'; } };

async function getText(url, { ms = 15000, headers = {} } = {}) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: ctrl.signal, redirect: 'follow' });
    return { status: r.status, ct: r.headers.get('content-type') || '', text: await r.text(), url: r.url };
  } finally { clearTimeout(t); }
}
async function getJson(url) {
  const r = await getText(url);
  if (r.status !== 200 || !/json/i.test(r.ct)) throw Object.assign(new Error(`http ${r.status} ${r.ct.slice(0, 24)}`), { status: r.status });
  try { return JSON.parse(r.text); } catch { throw Object.assign(new Error('not_json'), { status: r.status }); }
}
/** fetch a URL server-side: your Cloudflare Worker first, then r.jina.ai. Returns null if both fail. */
async function fetchVia(u, { ms = 30000 } = {}) {
  const p = proxied(u);
  if (p) { try { const r = await getText(p, { ms }); if (r.status === 200 && r.text.length > 300) return r.text; } catch { /* next */ } }
  try { const r = await getText(JINA + u, { ms }); if (r.status === 200 && r.text.length > 300) return r.text; } catch { /* none */ }
  return null;
}
const jinaClean = (t) => t.replace(/^Title:.*\n/m, '').replace(/^URL Source:.*\n/m, '').replace(/^Published Time:.*\n/m, '').replace(/^Warning:.*\n/m, '').replace(/^Markdown Content:\s*/m, '');
const CHROME = /^(page contents not supported|jump to content|main page|appearance|personal tools|navigation|toggle|create account|log in|donate|contents|current events|random article|about wikipedia|contact us|help|learn to edit|community portal|recent changes|upload file|special pages|what links here|related changes|tools|print\/export|languages?)\b/i;
/** strip scripts/styles/HTML/markdown-chrome -> readable prose only. */
const cleanText = (t) => String(t ?? '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(jinaClean ? /^Title:.*$/gmi : /(?!)/, '').replace(/^URL Source:.*$/gmi, '').replace(/^Published Time:.*$/gmi, '').replace(/^Markdown Content:\s*/mi, '')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .split('\n').filter((l) => { const x = l.trim(); if (!x) return false; if (CHROME.test(x)) return false; if (/color automatic light dark|wgMonthNames|clientpref|mw-|vector-feature|document\.|function\s*\(|\.replace\(|addEventListener/i.test(x)) return false; return true; })
  .join(' ').replace(/\s+/g, ' ').trim();
/** Wikipedia's own clean plaintext extract (explaintext), direct or server-side. */
async function wpExtract(title) {
  const u = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&titles=${encodeURIComponent(title)}`;
  try { const j = await getJson(u); const p = Object.values(j.query?.pages ?? {})[0]; if (p?.extract) return p.extract; } catch { /* fall through */ }
  const raw = await fetchVia(u);
  if (raw) { const txt = jinaClean(raw); try { const j = JSON.parse(txt); const p = Object.values(j.query?.pages ?? {})[0]; if (p?.extract) return p.extract; } catch { const m = txt.match(/"extract":"((?:[^"\\]|\\.)*)"/); if (m) { try { return JSON.parse('"' + m[1] + '"'); } catch { /* ignore */ } } } }
  return null;
}

/** search(query) -> Wikipedia titles (direct API). */
export async function search(query, { limit = 3, lang = 'en' } = {}) {
  const j = await getJson(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`);
  return (j.query?.search ?? []).map((x) => x.title);
}
export async function extract(title, { chars = 6000, lang = 'en' } = {}) {
  const j = await getJson(`https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&titles=${encodeURIComponent(title)}`);
  const p = Object.values(j.query?.pages ?? {})[0]; return (p?.extract ?? '').slice(0, chars);
}
export async function wikipedia(query, { limit = 3, chars = 6000 } = {}) {
  const titles = await search(query, { limit });
  const pages = [];
  for (const t of titles) { try { const text = await extract(t, { chars }); if (text) pages.push({ title: t, text, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}`, source: 'wikipedia' }); } catch { /* skip */ } }
  return pages;
}
/** Wikipedia's own search RESULTS page, fetched server-side; parse article titles. */
export async function wikiSearchPage(query, { limit = 5 } = {}) {
  const html = await fetchVia(`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(query)}&ns0=1`);
  if (!html) throw new Error('wiki_search_unreachable');
  const BLOCK = new Set(['Main Page', 'Contents', 'Current events', 'Random article', 'About Wikipedia', 'Contact us', 'Donate', 'Help', 'Learn to edit', 'Community portal', 'Recent changes', 'Upload file', 'Special pages', 'Create account', 'Log in']);
  const seen = new Set(), titles = [];
  for (const m of html.matchAll(/https:\/\/en\.wikipedia\.org\/wiki\/([^)"\s#]+)/g)) {
    let raw; try { raw = decodeURIComponent(m[1]).split('?')[0].split('#')[0].replace(/_/g, ' '); } catch { continue; }
    if (raw.includes(':') || BLOCK.has(raw)) continue;
    if (seen.has(raw)) continue; seen.add(raw); titles.push(raw);
    if (titles.length >= limit) break;
  }
  return titles;
}

function parseBrave(html) {
  const out = [];
  for (const chunk of html.split('class="result-wrapper').slice(1)) {
    const hrefs = [...chunk.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((u) => !/brave\.com|imgs\.search|\.player\.|schema\.org|w3\.org/.test(u)).map((u) => u.split('#')[0]);
    const url = hrefs.find((u) => !/search\.brave/.test(u)) ?? hrefs[0]; if (!url) continue;
    const t = chunk.match(/class="title[^"]*"[^>]*>([\s\S]*?)<\//);
    const sn = chunk.match(/class="snippet-description[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    out.push({ url, title: decode(t?.[1]) || url, snippet: decode(sn?.[1]).slice(0, 400) });
    if (out.length >= 8) break;
  }
  return out;
}
export async function brave(query, { limit = 5 } = {}) {
  const r = await getText('https://search.brave.com/search?q=' + encodeURIComponent(query));
  if (r.status !== 200 || r.text.length < 2000) throw Object.assign(new Error(`brave ${r.status}`), { status: r.status });
  const results = parseBrave(r.text); if (!results.length) throw new Error('brave_no_results');
  return results.slice(0, limit);
}
/** DuckDuckGo (html endpoint) fetched server-side; parse markdown result links. */
export async function ddgSearch(query, { limit = 6 } = {}) {
  const md = await fetchVia(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  if (!md) throw new Error('ddg_unreachable');
  const seen = new Set(), out = [];
  for (const m of md.matchAll(/\[([^\]]{3,120})\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = m[2], title = decode(m[1]);
    if (/duckduckgo|javascript|bing\.com\/ck/.test(url) || seen.has(url)) continue;
    seen.add(url); out.push({ title, url });
    if (out.length >= limit) break;
  }
  if (!out.length) throw new Error('ddg_no_results');
  return out;
}
/** Fetch a page's readable text: proxy -> direct -> r.jina.ai. */
export async function readPage(url, { chars = 6000 } = {}) {
  const wm = url.match(/^https?:\/\/en\.wikipedia\.org\/wiki\/(.+)$/);
  if (wm) { const ex = await wpExtract(decodeURIComponent(wm[1]).replace(/_/g, ' ')); if (ex && ex.length > 200) return cleanText(ex).slice(0, chars); }
  const targets = [];
  const p = proxied(url); if (p) targets.push(p);
  targets.push(url, JINA + url);
  for (const target of targets) {
    try {
      const r = await getText(target, { ms: 20000 });
      if (r.status !== 200 || r.text.length < 400) continue;
      const text = cleanText(target.startsWith(JINA) ? jinaClean(r.text) : r.text);
      if (text.length > 200) return text.slice(0, chars);
    } catch { /* next */ }
  }
  return null;
}
const wikiUrl = (t) => `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}`;

/**
 * retrieve(question) -> [{ title, text, url, source }]. The chain, each falling through on rejection:
 *   Wikipedia API -> Wikipedia search page (server-side) -> Brave -> DuckDuckGo (server-side) -> encyclopedia.com.
 */
export async function retrieve(question, { limit = 2 } = {}) {
  const rejections = [];
  try { const w = await wikipedia(question, { limit }); if (w.length) return w; } catch (e) { rejections.push({ source: 'wikipedia', why: e.message }); }
  try {
    const titles = await wikiSearchPage(question, { limit: Math.max(limit, 4) });
    const pages = [];
    for (const t of titles) { const text = await readPage(wikiUrl(t)); if (text && text.length > 200) pages.push({ title: t, text, url: wikiUrl(t), source: 'wikipedia(server)' }); if (pages.length >= limit) break; }
    if (pages.length) return pages;
  } catch (e) { rejections.push({ source: 'wikipedia(server)', why: e.message }); }
  try {
    const results = await brave(question, { limit: Math.max(limit, 3) });
    const pages = [];
    for (const res of results) { if (!/^https?:/i.test(res.url)) continue; const text = await readPage(res.url) ?? res.snippet; if (text && text.length > 80) pages.push({ title: res.title || res.url, text, url: res.url, source: host(res.url) }); if (pages.length >= limit) break; }
    if (pages.length) return pages;
  } catch (e) { rejections.push({ source: 'brave', why: e.message }); }
  try {
    const results = await ddgSearch(question, { limit: Math.max(limit, 4) });
    const pages = [];
    for (const res of results) { const text = await readPage(res.url); if (text && text.length > 200) pages.push({ title: res.title || res.url, text, url: res.url, source: host(res.url) }); if (pages.length >= limit) break; }
    if (pages.length) return pages;
  } catch (e) { rejections.push({ source: 'ddg', why: e.message }); }
  try {
    const results = await ddgSearch('site:encyclopedia.com ' + question, { limit: 3 });
    const pages = [];
    for (const res of results) { const text = await readPage(res.url); if (text && text.length > 200) pages.push({ title: res.title || res.url, text, url: res.url, source: 'encyclopedia.com' }); if (pages.length >= limit) break; }
    if (pages.length) return pages;
  } catch (e) { rejections.push({ source: 'encyclopedia.com', why: e.message }); }
  retrieve.lastRejections = rejections;
  return [];
}
export default { search, extract, wikipedia, wikiSearchPage, brave, ddgSearch, readPage, retrieve };
