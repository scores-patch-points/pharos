# Onboarding, sharing, backup and recovery: what exists, and where it stands against the gate

Companion to the design memo and mockup (`eodb-backup-design`). Each screen maps to code; each claim says whether it is tested. "Tested" means automated tests in this repository using in-memory carriers and in-process replicas: no real server, browser store or network was involved.

## The gate ("secure DB is done when")

| Gate item | Status |
|---|---|
| Identical entry ids in Node and in browsers | Core is portable and was run in one real browser earlier. Not re-run on Firefox or Safari. **Golden vectors now fix the id, canonical JSON, binary record and signature messages** (`test/golden.test.mjs`) so a regression anywhere is a test failure. |
| Entries signed; receivers check signature **and** capability | Built: `identity.mjs` (Ed25519, delegation), `access.mjs` (scope, rights, expiry, narrowing delegation, authorised revocation, invite links). A **bridge refuses** segments containing any entry that would not count (`gate.mjs`, falsifier 8). Replicas that fetch or receive still **hold** unsigned or unauthorised entries and report them as "not counted" rather than refusing them at the door. Ed25519: Node's crypto (`identity-node.mjs`) or a **synchronous JavaScript implementation** (vendored noble, through `ed25519.mjs` and `identity-pure.mjs`) that matches Node and RFC 8032 byte for byte, accepts the same signatures as the Node provider, and was run in a real browser, where it also matched the browser's own WebCrypto Ed25519 signature for signature. Not constant-time (see the file header). |
| Causal fold with tamper and different-order tests | **Built and tested** (`test/fold-order.test.mjs`): 40 seeded random histories (concurrent writers, retractions, conflicting values) each loaded 6 ways (shuffled, split over 1 to 5 streams, duplicated) give an identical fold and state hash; junk next to real entries changes nothing; a forged entry never enters; and breaking the core's tie-break makes it fail. |
| Browser store survives reloads and two tabs, encrypted at rest | **Built and run in a real browser** (`lib/browser-store.mjs`, `docs/BROWSER-STORE.md`): OPFS when available, IndexedDB otherwise, always encrypted. Reload and two live tabs verified on both backends in one Chromium-based browser; **Firefox and Safari not run**. |
| Identity: account key, device keys, add and remove a device, recovery key | **Built and tested**: root key, device capabilities, code-confirmed pairing, revocation, recovery key and N-of-M helpers. |
| Backup and restore of a space end to end | **Built and tested in memory** (`test/e2e-restore.test.mjs`): publish to two carriers, lose everything, rebuild from the carriers plus the recovery key, shut out the lost device, bridge stays correct. Not run against any real carrier. |
| Entry format frozen and versioned | `v: 1` on every entry; golden vectors added. A written spec of the freeze rules is **not written**. |

Receive-time enforcement caveats: the quarantine is in memory and bounded (a restart re-receives what was waiting); the policy re-judges the replica's whole log on every intake, which is fine for tests and small spaces and **will need an incremental version for large logs**; spam signatures and grants are admitted (they grant nothing without a valid chain) so they still cost storage.

Remaining before a real adapter ships: the browser store and key provider were run in **one** Chromium-based browser only (Firefox and Safari not run), the written freeze spec, and making the policy incremental.

## Screens to code

| Screen | Code |
|---|---|
| Invite someone ("Send this link", "They can add and edit", "Change what they can do") | `access.createInvite` / `redeem` / `grantCap` / `revoke`; scope, rights and expiry are in the grant; a doctored link cannot widen it. A link cannot be single-use by the log alone: expiry and revocation are the controls. |
| Who keeps the safe copy | `safecopy.options` / `choose` / `chosen`, resolved from locators announced in the space. **No server is built in**: with nothing announced, "We keep it" is unavailable and says so. The "what they can see" line comes from the transport's descriptor. |
| Status ("Everyone is up to date", "Has not opened the invite") | `status.status` / `invitations` / `summary` from signed acknowledgement entries; an unsigned ack counts for nothing. The headline says "Only on this device so far" until a safe copy holds everything. |
| Add a device | `pairing.startJoin` / `startApproval` / `approve`: three messages (request with a commitment, challenge, reveal), then the approver must confirm the code the new device shows; the request expires, and the approver may grant only within its own limits. The new device needs a way to receive the challenge, and no code exists before it does, so a request cannot be picked out by typing its code. |
| Lost all your devices | `recovery.setup` / `recover` / `admitNewDevice` / `revokeDevices`: a recovery key with a checksum, or N-of-M shares from helpers. Nothing secret is written to the log. With neither, recovery says plainly that nothing can be recovered. |

## Known limits worth knowing

- **Revocation has no time cut.** Revoking a device key stops everything it signed from counting, including old work, until the owner re-vouches with the root (shown in the end-to-end test). A checkpoint authority would allow "valid until" for past entries.
- **A revoked grant stays revoked.** A revocation takes away the grantor's signature over that exact grant, in every entry that carries it, because anyone can copy an entry. Signatures are deterministic, so granting the very same thing again does not bring it back: a new grant has to differ (for a capability, another `from`; a device-key grant comes back only by retracting the retraction).
- **Keys that revoke each other are all out.** If B, revoked by A, revokes A in turn (both entitled), neither counts and nothing either of them revoked comes back, until a root revokes one; the other then returns by itself. Which came first does not matter: each entry records what it had seen, but a modified client can leave your revocation out and look as if it acted at the same time. So a revoked key that is entitled to revoke whoever revoked it can still put them out by doing so, and with them in doubt its other revocations hold too; only a root revocation of that key ends it. Any holder may revoke its own grant.
- **Revoking a key does not undo what it revoked.** A revocation counts only while its signer is entitled, so `revoke` has the revoker revoke those too, and nobody gets back in. Pass `{ undo: true }` for a key that was stolen or misused, to let them return; choose it the first time, because a take-over stays. It takes over only what is certain and has arrived: nothing from a fight, nothing a key revoked after giving up its grant, and nothing the revoker's copy had not received. An admin that is not a root must pass `{ roots }`, or nothing is taken over. A key that has given up its grant can still revoke others until a root revokes it.
- **Entry time is a device clock.** Expiry is judged at the entry's own `at`: it stops honest mistakes and old keys, not a writer who lies about time.
- **`identity.verifyLog` (the earlier, simpler check) still applies every retraction.** `access.verifyAccess` fixes that (only authorised retractions revoke) and should be used; `verifyLog` should be retired. There, an unsigned retraction also keeps the same grant from being made again until it is itself retracted.
- **Members must not declare kinds.** A bridge gate treats `frame` and `kind` entries as data that must count in scope, so the schema (including the infrastructure kinds) is written once by a founder or admin and members only copy it.
- **Single-use invites, spam control and rate limits** need either agreement or a server; none is claimed.
- **Shares and the recovery key are delivered as strings.** Sealing a share to a helper's device key (public-key encryption) is not built.
