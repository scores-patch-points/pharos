# Cloud sync: ASCII mock-ups

Companion to `SYNC.md`. Mock-ups only: nothing here is built. The cloud store is a dumb replica that holds sealed bytes; it never reads and never decides. Where a claim depends on a provider (Filen, S3, WebDAV), it is marked ASSUMED.

## 1. The picture

```
   Device A (tab/phone)                                     Device B (laptop)
  +--------------------+                                   +--------------------+
  | pharos replica     |                                   | pharos replica     |
  |  key: dev-A        |                                   |  key: dev-B        |
  |  scope keys: P1,P2 |                                   |  scope keys: P1    |
  +---------+----------+                                   +---------+----------+
            | put new segment                         list / get new   |
            v                                         segments         v
        +-----------------------------------------------------------------+
        |  CLOUD STORE  (Filen folder / S3 bucket / WebDAV)  = dumb carrier |
        |                                                                 |
        |  pharos/<log-id>/                                               |
        |    a-dev-A/  000001-9f3c.seg  000002-77b1.seg  HEAD             |
        |    b-dev-B/  000001-02aa.seg                   HEAD             |
        |    relay/    (optional: another replica, no write keys)         |
        |                                                                 |
        |  sees: object names, sizes, times.   cannot read bodies.        |
        +-----------------------------------------------------------------+
```

Only *new objects* are ever written. Nothing is overwritten, so any storage that can create a file can carry the log.

## 2. What is in a segment, and what the cloud can see

```
   SEGMENT  000002-77b1.seg   (one per flush; immutable)
  +------------------------------------------------------------------+
  | PHR1 | len | entry  entry  entry ... | sha4 |   <- pharos records   |
  |                                                                  |
  |  entry (public part)            entry (sealed part, scope P1)    |
  |   id   = sha256(sealed form)     body  = AEAD(scopeKey P1, ...)  |
  |   cell, kind  (plain: schema)    addr  = plain or sealed         |
  |   of / seen   (plain ids)        sig   = Ed25519(dev-A, id)      |
  +------------------------------------------------------------------+
  object name = <seq>-<first 4 bytes of sha256(segment bytes)>
```

```
   WHO SEES WHAT
                      names/sizes   ids  kind/cell  addr          body
   cloud account         yes        yes    yes     plain scopes    no
                                                   only
   relay replica         yes        yes    yes     plain only      no
   member with scope P1  yes        yes    yes     yes             yes
   member without P1     yes        yes    yes     no (sealed)     no
```

A private scope seals `addr` too; those members cannot do prefix-scoped pulls on it, which is the point.

## 3. The signed head: append-only without trusting the store

```
   HEAD of writer a-dev-A  (a small object, replaced by NEW name each time)

   head-000002-c4e1:
     { writer: a-dev-A, seq: 2, segment: 77b1.., prev: head-000001-5d0e,
       count: 41, sig: Ed25519(dev-A) }

   head-000001 <-- head-000002 <-- head-000003 ...   (hash chain)
```

```
   Honest store:           Store drops a segment:        Store swaps bytes:

   000001 000002 000003    000001 ____   000003          000001 000002' 000003
   head3 -> head2 -> h1    head3 says seq 3, prev h2     hash(000002') != head
                           reader holds head2           -> REJECT, report
                           -> GAP at seq 2: report,
                              ask another replica
```

What this gives: tampering and loss are DETECTED by any replica that saw a later head, and RECOVERED if a second replica holds the missing segment. It does not prevent deletion. ASSUMED: providers offer no per-folder write-only permission we can rely on (none found for Filen; see SYNC.md).

## 4. A sync round, from the tab's point of view

```
   open app
      |
      v
   [1] list carrier:  heads of every writer
      |
      v
   [2] SCHEMA FIRST   fetch segments holding frame / kind / holon / view   (outside budget)
      |                -> now relevance can be decided
      v
   [3] SCOPE KEYS     read sealed key entries addressed to my device key
      |
      v
   [4] DATA, newest first, filter q, budget N
      |                 segment list is already newest-first by seq
      |
      +--> stop at a segment I already hold  (repeat sync = new segments only)
      v
   [5] EFFECTS        retractions whose target I hold
      |
      v
   show:  "replicas: 2 (this device + cloud)   partial: 312 older entries not fetched"
```

```
   write path (offline-first)

   weave locally --> local .phr --> outbox queue --> [online?] --yes--> put new segment
                                                         |                  + put new head
                                                         no --> keep, show "1 replica"
```

## 5. Accounts: nothing to type

```
   NEW DEVICE JOINS

   dev-C: generate keypair  ──────────►  shows a pairing code / QR  (public key + log id)
                                               │
   dev-A (existing member) scans it            │
      │  writes two entries to the log:        │
      │   1. account entry: add dev-C          │   signed by dev-A
      │   2. sealed key entry: P1 key -> dev-C │   encrypted to dev-C's public key
      ▼                                        │
   goes to cloud like any entry ───────────────┘
                                               ▼
   dev-C reads cloud, finds its sealed key entry, opens it with its own private key.
   No password was sent anywhere. Matrix (or anything) may carry the pairing code; it is useless without dev-C's key.
   A carrier in the middle could swap the request, so the person also compares six digits that both screens derive after a
   commitment, a challenge and a reveal (lib/pairing.mjs).
```

```
   THE ONE CREDENTIAL THAT EXISTS: carrier access (the "app password")

   +-----------------------------+      stored in the sync app only
   | Filen/S3/WebDAV credential  | ---> never in pharos, never in an entry
   +-----------------------------+      lets the app list/get/put objects
   Lose it  -> reconnect carrier.  Leak it -> attacker sees ciphertext and can delete (detected, see 3).
```

## 6. Replica count is the honest durability number

```
   status line, always visible

   [ 1 replica ]   this device only        "not durable: browser storage can be evicted"
   [ 2 replicas ]  + cloud store           "durable if the store keeps it"
   [ 3 replicas ]  + another device        "recoverable: deletion by the store is detectable and repairable"
```

## 7. Failure walk-through (each is a test we can write first)

```
   event                                  expected
   ------------------------------------   ---------------------------------------------------
   two devices write offline, then sync   both segments kept; fold shows any DEF conflict as held
   cloud loses segment 2                  reader holding head3 reports GAP seq 2; a replica refills it
   cloud serves altered bytes             hash != head: rejected, counted, not stored
   device removed from account            its later entries are held but not counted; scope key rotated
   removed device keeps old copy          it still reads what it already had (said plainly in the UI)
   carrier unreachable                    writes queue; "1 replica" shown; nothing lost
   two tabs on one device                 Web Locks leader writes; others read through it
```

## 8. Open choices (needs a decision before building)

```
   A. Carrier interface:   list(prefix) / get(name) / put_new(name, bytes)    <- three calls, any provider
   B. Flush cadence:       per N entries, per T seconds, or on idle            (more segments = more objects)
   C. Compaction:          merge old segments into one larger object, keep chain of heads  (never delete originals until 2 replicas confirm)
   D. Seal addr by default?  private scopes: yes; public schema: no
   E. First provider:      Filen (ASSUMED SDK works in a browser, per its docs), or WebDAV for the simplest test
```

## 9. Matrix as the signaling layer, shredded or kept

Matrix does not hold the database and does not decide who anyone is. It is a mailbox for small messages that help replicas find each other. The log copy, in the pharos and in the cloud store, is what lasts; the Matrix copy can be thrown away once the receiver has the bytes. Two modes, chosen per room:

```
   WHAT MATRIX CARRIES (all small, all re-derivable from the log)

   "new data"      { log, carrier: filen://..., writer: a-dev-A, head: head-000003-9a.. }   a doorbell, not the data
   "pair me"       { pubkey of the new device, commitment }, then challenge, then reveal     lib/pairing.mjs
   "key for you"   sealed key entry (already encrypted to the recipient's device key)
   "call me"       WebRTC offer / answer / ICE candidates                                    for direct tab-to-tab links
```

```
   MODE 1: EPHEMERAL  (Matrix copy is shredded once downloaded)

   dev-A weaves + puts segment in cloud
      |
      +--> Matrix room: "new data" doorbell ------------> dev-B receives
                                                            |
                                                            v
                                          fetch segment from cloud, verify hash + signature + capability
                                                            |
                                                            v
                                          merge into local pharos  (durable copy now exists)
                                                            |
                                  ack ("have head-000003")  v
   Matrix event is REDACTED  <-------------------------- dev-B (or dev-A on seeing all acks)
   and, in an encrypted room, the room session key for that window is dropped
        -> the ciphertext left on servers can no longer be opened by anyone

   Matrix afterwards holds: nothing readable. The log has everything.
```

```
   MODE 2: RETAINED  (Matrix is also a replica / carrier)

   same doorbell, but the event body ALSO carries the sealed segment (small writes), or a pointer to it,
   and is kept. A device that never reaches the cloud store can still catch up from the room history.
   Costs: the homeserver keeps ciphertext and metadata (who, when, how much) indefinitely.
```

```
   CHOOSING

                         ephemeral shred              retained
   privacy of metadata   best (little left)           room keeps who/when/size
   catch-up if cloud     no: needs cloud or a peer    yes: room history
     is down
   server load           tiny                         grows with the log
   default               YES for signaling             opt-in, for small private groups
```

What "shredded" can and cannot mean, stated plainly:
- A Matrix **redaction** asks servers to drop an event's content. Compliant servers do; the event shell (id, sender, time) remains, and a server or client that copied the content earlier is not forced to forget. ASSUMED from the Matrix spec's redaction model; not re-checked against a current server in this pass.
- **Dropping the room session key** makes remaining ciphertext unreadable to everyone who deleted the key. It does not reach a device that kept the key, or a screenshot.
- So the promise in the interface is "removed from replicas that comply", the same wording as pharos's own deletion caveat. The durable, verifiable thing is the pharos log; the Matrix copy was only ever a message.

```
   ACCOUNTS vs MATRIX, again (so the seam stays clean)

   identity, grants, scope keys ----> entries in the pharos log, signed by device keys   (Matrix not required)
   finding each other, doorbells  ----> Matrix room (optional), or a pasted code, or a public relay
   bytes                          ----> cloud store segments / direct WebRTC link
   If Matrix vanishes tomorrow: pair with a code, sync from the cloud. Nothing lost.
```

Falsifiers: (1) after the ack and redaction, a fresh reader of the room reconstructs no body and no key from it; (2) a device that was offline during the window still converges from the cloud store alone; (3) removing Matrix from the carrier list changes how fast devices find each other, never what they end up holding.
