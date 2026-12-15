# Transports: nodes that connect through any protocol

A protocol is a pipe. Nothing in it is trusted: entries are signed and content-addressed, and merging is set union. So a protocol adapter only supplies two things, and everything else is shared code.

- **Durable** (`lib/carrier.mjs`): `list()`, `get(name)`, `putNew(name, bytes)`. Immutable named blobs.
- **Live** (`lib/live.mjs`): a channel with `send(frame)` and `onmessage`.

A node that reaches two carriers is a bridge: `transport.bridge(a, b)` copies the verified segments one lacks. It needs no translator, and rings and echoes are harmless because duplicates are dropped by id.

## Built (`lib/transport.mjs`, `lib/locator.mjs`; tests in `test/transport.test.mjs`, behaviour models only, no real server contacted)

| Piece | Does |
|---|---|
| `descriptor({id, live, durable, maxBlob, ordered, retention, exposes})` | What a transport can do and what its operator can see. Validated; no silent defaults. |
| `chunked(carrier, {maxBlob})` | Splits blobs over a protocol's size limit into parts and reassembles. A segment missing a part is not listed (`incomplete()` names it), so a half-delivered file never arrives corrupt. |
| `bridge(from, to)` | Copies verified segments; corrupt ones are reported, never propagated; a repeat copies nothing. |
| `union(carriers, {minOk})` | Several carriers as one: write to all, succeed if `minOk` accept, read the first copy that verifies. |
| `announce` / `locators` | "This scope is reachable at `matrix:!room:host`, `ap:https://host/actor`, `nostr:wss://relay`, `folder:/path`" as entries: replicated, retractable, newest per uri. Credentials never appear. |
| `plan(locators, registry, {live, minDurable, forbidExposes})` | Chooses transports that meet the requirements; skips others with the reason; lists what is unmet. |

## No server is special

Nothing in this repository names, defaults to, or depends on any particular server or operator. A server appears only as a **locator** (`matrix:!room:any.example`, `ap:https://any.example/actor`, `nostr:wss://any.example`), which is data in the log that any member can add or retract, and the node holds its own credentials for each. Rules for every adapter:

- No default server, no built-in server list, no operator-only API (for example, nothing that only one Matrix server implementation offers). Only what the protocol's own specification guarantees.
- A server is replaceable at any time by announcing a new locator and bridging: `bridge(old, new)` moves everything, and the old one can be retracted. The log, not any server, is the database.
- A server is assumed hostile for content (it holds sealed bytes only) and unreliable for availability (so durability counts replicas across several).
- Servers are interchangeable in tests: the models in `test/transport.test.mjs` use placeholder hosts (`example.org`).

## Real adapters: not built

Each needs its protocol's account and a real server to test against. What each has to do (protocol details from memory, not re-checked):

- **Matrix**: a custom event type per segment; media upload for large blobs; `chunked` to the event size limit (about 64 KB); Matrix's own E2EE off, because our entries are already sealed and AB lost data to Megolm key custody (`docs/LESSONS-AB.md`).
- **ActivityPub**: an actor's outbox is an ordered, pageable, append-only collection, which is close to a carrier; deliver pushes by POST to inboxes; encode the sealed bytes in an opaque field (servers sanitise `content`); expect moderation and suspension policies.
- **Nostr**: signed events on dumb relays; nearly native.
- **Email, WebDAV, S3**: slow, robust durable floors.
- **MeshCore / BLE / LoRa**: tiny live frames; chunk them.

## What this does not remove

- Per-protocol credentials (held by the node, never in the log).
- Per-protocol metadata and policy: a federated server sees who talks to it and when, and may rate-limit or suspend. The privacy tiers in `docs/SYNC-CLOUD.md` and `docs/LIVE.md` still apply per transport.
- Latency differs widely between transports.
