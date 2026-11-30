// Cloudflare Worker: fetch any URL server-side (used by FETCH_PROXY). Optional shared token.
//   deploy:  npx wrangler deploy        (name: xbcp-fetch)
//   use:     FETCH_PROXY="https://xbcp-fetch.<acct>.workers.dev/?url={url}"
//   with token: set TOKEN=<secret> and append &token=<secret> to FETCH_PROXY.
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const target = u.searchParams.get('url');
    if (!target) return new Response('usage: /?url=<encoded-url>', { status: 400 });
    if (env.TOKEN && u.searchParams.get('token') !== env.TOKEN) return new Response('forbidden', { status: 403 });
    if (!/^https?:\/\//i.test(target)) return new Response('bad url', { status: 400 });
    try {
      const r = await fetch(target, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' } });
      const h = new Headers(r.headers); h.set('access-control-allow-origin', '*'); h.delete('content-security-policy');
      return new Response(await r.arrayBuffer(), { status: r.status, headers: h });
    } catch (e) { return new Response('upstream error: ' + e.message, { status: 502 }); }
  },
};
