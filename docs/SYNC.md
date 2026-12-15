# Sync: only as much as you need, only what is relevant

Status: the pull and reconcile code in `lib/sync.mjs` is built and tested (`test/sync.test.mjs`). Everything under "Designed, not built" below is a design, with the falsifier that would show it wrong.

## Built

`lib/sync.mjs` is portable (no Node built-ins) and has no transport. A *remote* is any object with `ids`, `get`, `citing`-style queries, `fingerprint` and `idsIn`; `serve(handle)` makes one from a local handle for tests.

- **`pull(h, remote, {q, budget})`: backward and scoped.** Newest first. Only entries matching the filter `q` (addr prefix, kind, cell, writer). Then what those entries are *about* (`of`), so a reply arrives with its subject. Then retractions whose target you hold, even though the retraction itself is outside `q`. Stops at the budget and says what is left (`more`, `horizon`, `missing`, `complete`).
- **A partial replica is never wrong, only partial.** `gaps(h)` lists what the held entries cite but the replica lacks. `seen` links (what the writer had seen) are not chased: they chain to the whole history and the fold tolerates them missing.
- **A repeat pull costs the new entries**, not the history: it stops at the first page it already holds. Tested: second pull moves under a third of the first's bytes.
- **`reconcile(h, remote)`: full sync.** Fingerprints (count and 64-bit sum) of id-prefix ranges; recurse only into ranges that differ. Tested: the bytes for 3+3 differing entries stay flat as the shared log grows from 40 to 300 entries.
- **Entries from a stranger are checked** (shape, and id = hash of content) before storing; a forged body is counted as rejected, never kept.

## Designed, not built

### 1. Schema syncs first

Relevance cannot be decided without the schema: `cell` filters need the kind-to-cell map, an entry of an undeclared kind is invalid under `weave`, and EOQL views and read schemas are themselves entries (`view:*`, `schema:*`). So a pull has a phase 0 before the data pages:

1. `frame`, `kind`, `holon`, `view`, and schema `REC` entries, newest first, **outside the budget** (they are small and bounded), plus retractions of them.
2. Then data, filtered by `q`.
3. Result reports `undeclared`: kinds present in held entries with no declaration held. A replica with undeclared kinds is read-only for those kinds.

A joining replica opens with `frame: false` and pulls the frame instead of weaving its own (two frames mean two histories). Falsifier: a replica that pulls only data entries and then runs `weave` on one of their kinds must be refused, and must succeed after phase 0.

### 2. Accounts without Matrix

An account is a keypair, not a server row.

- **Identity** = a signing key held by a device. An account = a small set of device keys, bound by a signed `holon`-kind entry (`account:<id>` lists device keys; added or removed by an entry signed by an existing member). No registration, no homeserver. Matrix stays one optional carrier for *distributing* things, never the source of who a person is.
- **Entries are signed**: the writer signs the entry id; receivers verify before accepting (the same place `accept()` checks the id now).
- **Capabilities are entries too**: a grant `{subject, scope: q, rights: read|write, from, until}` signed by the issuer, chaining to the log's root authority (Meadowcap-shaped, as the EODB spec already adopts). Whether an entry counts is a fold over grants, so it replicates like everything else. Falsifier: an entry signed by a key with no grant covering its address is held but not counted, and the conflict is reported.
- **Seamless credentials:** keys for a scope are distributed as *sealed key entries*: the scope key encrypted to each member device's public key and written to the log. A new member reads their sealed entry with their own device key; nobody types a credential. Transport of that entry can be any carrier, including Matrix, because the entry is useless without the device key.

### 3. Encryption and scoping

- **Scope = a filter plus a key.** Each scope (a project, a folder of addresses) has a symmetric key. Bodies in the scope are sealed with it (the sealed-body design already in the EODB spec: the id is a hash of the sealed form, so replicas and relays handle ciphertext and ids only).
- **What a relay or cloud store can see:** ids, `cell`, `kind`, `addr`, `of`/`seen` unless those are also sealed. Sealing `addr` hides structure but breaks prefix-scoped pulls for anyone without the key, which is the right trade for private scopes. Public structure (kinds, schema) stays plain so phase 0 works for everyone.
- **Scoped pull and keys line up:** you can only pull and read what your capabilities and keys cover; the relay serves ciphertext by id and cannot tell what is relevant to you.
- **Removal:** rotating a scope key stops *future* entries being readable to a removed member. Past entries they already copied stay readable to them. The interface should say so.

### 4. A cloud copy that is append-only (the Filen idea)

The cloud holder is a dumb replica: it stores bytes, never reads, never decides.

- **Layout:** one immutable object per segment, `<writer>/<seq>-<hash>.phr`, never overwritten. A reader lists, fetches missing segments, verifies hashes and signatures, and merges. This maps directly onto the per-writer stream files pharos already has.
- **Encrypted at rest:** bodies are already sealed; segment names carry no content. A storage account like Filen adds its own end-to-end encryption on top; the app password lives with the app, so the store holds ciphertext only.
- **A caution from checking:** I found no documentation of an upload-only or append-only permission on Filen shared folders (a web search turned up the TypeScript SDK, the whitepaper and rclone's backend, but nothing on write-only sharing; the whitepaper's collaboration section was not in the results and I did not read it). So do not rely on the store to enforce append-only. Enforce it in the protocol: each writer publishes a signed head `{writer, seq, hash}` with every segment, hash-chained to the previous one, so a deleted or swapped segment is *detected* by any replica that saw the earlier head. Detection plus a second replica is what makes loss recoverable; the store alone is one replica.
- **What the account password is:** the credential for the *carrier*, held by the sync app, not by pharos. Pharos never sees it.
- **Falsifier:** delete a segment from the store; a reader that has seen a later signed head must report the gap, and a second replica must restore it.

### 5. Order of work

1. Phase-0 schema pull and `undeclared` reporting (small, extends `sync.mjs`).
2. Signed entries and device-key accounts, with the grant fold.
3. Scope keys and sealed bodies.
4. Segment-object carrier with signed heads (Filen as one backend among others; the interface is list, get, put-new-object).
5. Matrix and other carriers for key and signal distribution.

Not verified here: Filen's behaviour beyond what its public docs say; WebCrypto Ed25519 support in the target browsers; any of the carrier code.
