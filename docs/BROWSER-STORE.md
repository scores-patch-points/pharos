# Browser store

`lib/browser-store.mjs` is a pharos store (the seam in `core.mjs`) that persists **encrypted by default**, to OPFS when the device has it and to IndexedDB otherwise. Where there is no IndexedDB at all, it holds the store in memory and keeps nothing ([below](#where-there-is-no-indexeddb)). There is no plaintext mode and no option that turns encryption off.

```js
const { backend, kind } = await autoBackend('myspace');          // OPFS if a real write probe succeeds, else IndexedDB, else memory (check kind)
const store = await openBrowserStore({ name: 'myspace', backend });   // add { passphrase } for passphrase-protected data
const h = pharos.open('myspace', { writer: 'me.tab-3f2a', store });   // one writer id per tab
await store.flush();  store.report();                                 // never silent: unpersisted, lastError, damaged, gaps
store.listen();                                                       // refresh when another tab announces a write
```

## How it works

- The working copy is in memory, so the seam stays synchronous. Each append is queued and saved as one **chunk**: AES-256-GCM, a fresh random 96-bit IV, authenticated with the store name, an opaque stream id and the chunk's sequence number, so chunks cannot be moved, swapped between streams or replayed.
- **Stream names are opaque** (HMAC), and the real name rides inside each encrypted chunk, so writer names are not in the clear either.
- **Keys.** Default: a random device key that cannot be exported, kept in IndexedDB beside the data. With a passphrase: PBKDF2-SHA-256 derives the keys and nothing is stored, so the data is unreadable without it.
- **Saving is never silent.** A failed save stays counted in `report().unpersisted` with the real error, stays in memory, is retried with backoff in the background, and `flush()` rejects with the error. An append made while a save is in flight is kept for the next save (a bug the tests found and fixed). The one case none of this reports is a store held in memory ([below](#where-there-is-no-indexeddb)).
- **Two tabs.** Each tab writes only its own streams (its own writer id). Chunks are create-only, so two tabs writing the SAME stream fail loudly instead of overwriting. On OPFS a per-stream Web Lock makes create-if-absent atomic across tabs. Other tabs' writes arrive by `refresh()`, announced over a BroadcastChannel.
- **Damage is reported, not trusted.** A chunk that fails authentication (tampered, moved, torn mid-write) is skipped and listed in `report().damaged`; a missing sequence number is listed in `report().gaps`; later chunks are still read. A torn leftover is replaced by the next save; a readable chunk by another writer is never overwritten.

## OPFS and IndexedDB

OPFS holds each chunk as a file (`<store>/<stream id>/<seq>`). A non-extractable `CryptoKey` cannot be written to a file, so the (small) key material stays in IndexedDB in a separate database. `autoBackend` probes OPFS with a real write and falls back to IndexedDB on any failure (private browsing, a browser without `createWritable` on the main thread).

## Where there is no IndexedDB

`autoBackend` then returns `kind: 'memory'`. Chunks are encrypted as always, but **nothing survives closing or reloading the page**. The store
cannot notice: saving into memory succeeds, so `report().unpersisted` is 0. **The caller must look at `kind` (or `report().backend`) and tell
the person that nothing is being kept**, before letting them think otherwise.

This covers a browser where `indexedDB` is missing or throws on access. One where it is present but refuses to open is not caught here: opening
the store fails with the browser's own error. OPFS is not used without IndexedDB, because its key material lives there.

## Tested

- 25 Node tests with an in-memory backend that can fail on demand and be tampered with (`test/browser-store.test.mjs`), including mutation checks on every protection.
- A real browser, driven by `test/browser/store.html` (served from the repo root): the app's built-in Chromium-based browser, for **both IndexedDB and OPFS**: write, hard reload (earlier data decrypts, new data saves), nothing readable in the stored bytes (no text, no writer name, no kind names), the device key reports as non-extractable, two tabs writing and seeing each other live with no loss or duplicates, `auto` selecting OPFS, and a wrong or missing passphrase refused.

## Not covered

- **Firefox and Safari were not run.** Whether Safari allows OPFS file writes from the main thread was not checked; the probe is there so it falls back to IndexedDB if not.
- **What encryption does not protect:** someone using the unlocked profile or a compromised page (the device key sits beside the data by design), and metadata: how many chunks exist, their sizes and timing. A passphrase mode moves the key out of the profile.
- **No key rotation** and no upgrade from a device key to a passphrase yet.
- **No compaction:** many small chunks accumulate. The whole log is held in memory, so very large logs need a different design.
- **Persistence is not requested automatically.** `requestPersistence()` is provided; browsers may evict unprotected storage (Safari after seven idle days), so one replica is not durable. Replicate to a carrier.
- **A crash in the middle of an OPFS write** can leave one torn file; it is detected and replaced, but that chunk's entries are lost unless they exist on another replica.
- The browser test page is driven by hand, not run in CI.

## Signatures in the browser

`lib/ed25519.mjs` is a synchronous Ed25519 (and SHA-512) built on `@noble/curves`, vendored in `lib/vendor`, and `lib/identity-pure.mjs` plugs it into the identity layer, so a browser signs and verifies without making the identity and access layers asynchronous. It is byte-identical to Node's Ed25519 on 60 random keys and messages and matches RFC 8032 vectors. The browser and Node providers accept the same signatures: canonical encodings only, S < L, no public key of small order, the cofactorless equation, and keys and signatures that are exactly their bytes in hex (`test/ed25519.test.mjs`). noble keeps the sequence of point operations independent of the secret, but JavaScript BigInt arithmetic is not constant-time: prefer a native implementation where a hostile process could time your signing.
