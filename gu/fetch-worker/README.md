# xbcp-fetch — a Cloudflare Worker that fetches any URL server-side

`gu/lib/web.mjs` routes every fetch through `FETCH_PROXY` when it is set, so a Cloudflare Worker
gives the retriever a clean egress IP (defeating the 429/block Wikipedia and search engines apply
to a shared/VPN IP). Without a proxy, it falls back to the `r.jina.ai` reader.

## Deploy
    cd gu/fetch-worker
    npx wrangler login
    npx wrangler deploy          # prints https://xbcp-fetch.<acct>.workers.dev

## Use
    export FETCH_PROXY="https://xbcp-fetch.<acct>.workers.dev/?url={url}"
    # with a token: set vars.TOKEN in wrangler.toml, then
    # export FETCH_PROXY="https://xbcp-fetch.<acct>.workers.dev/?url={url}&token=<secret>"

## Retrieval chain (each falls through on 429/captcha/non-JSON)
    Wikipedia API -> Wikipedia search page (server-side) -> Brave -> DuckDuckGo (server-side)
    -> encyclopedia.com (site: query)
