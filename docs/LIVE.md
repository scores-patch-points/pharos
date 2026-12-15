# Live chat

Chat is entries like everything else: a `chat` kind in a scope, ordered causally by `seen`, deduped by id. What changes is the carrier. Three tiers, chosen per room and shown honestly in the interface:

```
   TIER        latency     what the server or relay can learn                         built?
   ---------   ---------   --------------------------------------------------------   ------
   live        ms          IPs, timing, sizes of the peers' connection (not content)   lane yes (lib/live.mjs), transports no
   fast-private 1-2 s      with constant-rate fixed-size frames and a relay hop:        no
                           that someone is in the room, not who talks to whom
   slow-private minutes    epoch broadcast with dummies (docs/SYNC-CLOUD.md, mailbox)  no
```

## The live lane (built)

- A **channel** is anything that moves a frame to a peer and calls back on arrival: a WebRTC data channel, a WebSocket, a BroadcastChannel to another tab, an in-memory pair in tests. Frames are small JSON; the channel may drop, duplicate and reorder.
- **Local first.** `live.weave` appends to the local log, then pushes. Nothing is held in a send queue: if the channel is gone the entry is still in the log and goes out on the next `resync` or through a durable carrier.
- **Receiving** checks each entry (shape and id = hash of content), appends it, and calls `onEntry`. Duplicates are ignored by id.
- **Repair.** A received entry names what its writer had seen (`seen`). Any of those ids this side lacks are requested (`want`), a few hops deep. A dropped frame therefore heals when the next frame arrives, with no sequence numbers and no timers.
- **Joining late.** `resync` sends a hello with this side's newest ids; the peer sends back what is missing, newest first.
- **Ephemeral signals** (typing, presence, read cursors) are SIG: sent over the channel, delivered to `onSignal`, never appended to any log. They do not exist afterwards.
- **Durable flush** is separate: `durability.publishAll` batches whatever has been written into one segment per interval, so a chat of 500 messages is a handful of objects, not 500.

## Not built

Transports (WebRTC, WebSocket, relay), fixed-rate padded frames (the fast-private tier), group key ratcheting (a per-message ratchet so a later key leak does not read earlier chat; MLS is the standard to evaluate), and presence that does not leak. In live tier, typing and presence are visible to the relay; the fast-private tier must make them constant or drop them.
