# PREREG V1: written voids make asking an absent address cheap, without ever saying "absent" falsely

Written 2026-11-28 on pharos `origin/main` `97a022d`, branch `written-voids`, before the code was run on the measurement worlds. Stamp in `PREREG-V1.md.sha256` and `PREREG-V1.md.time`; the code hashes are written to `FREEZE-V1.md` before the one run.

## Why
S2 (`ledgers/pharos-binary/RESULTS-S2.md`) measured that asking about an **absent** address reads **100%** of the log: absence cannot be proved without reading everything. A JSONL log is also read whole by `askHeads`, and entries written in bulk (`weaveMany`, `weaveUnchained`, the khora gate's path) carry no chained attestation, so no reader may stop early inside them.

## The design under test
- `weaveVoid(h, { addr, cell })`: builds the view, checks `heads(h, addr, cell)` is empty, and only then writes one entry of kind `absence` at cell `NUL·Ground`, address = the asked address, body `{ cell, upTo }`, where `upTo[file] = [offset, check]` is, for every log file, the end of the last complete record before the view was loaded and a hash of the 64 bytes before it. If anything is there, it writes nothing.
- `askAbsent(h, { addr, cell })`: reads every file backward, newest first, until it meets a live absence entry for (addr, cell); then, for each file, reads only what lies **above** that file's recorded offset (a file the void does not list is read whole). It answers **absent, proven by the void** only if no entry at (addr, cell) lies above the offsets, no retraction above them targets anything below them or the void itself, and every recorded offset still matches its check bytes. In every other case it falls back to the full read (`heads`), so its answer is the reference answer.

## Worlds and the run
- **Generated worlds**, one in `jsonl` and one in `phb`, 3,000 steps each, seed 20261129: three writers using `weave`, one writing in bulk (`weaveMany`), one writing unchained (`weaveUnchained`); two forks merged back; retractions and un-retractions. A pool of addresses is asked about at random steps (an asker reads, and writes a void if the address is absent); about 40% of those addresses are written to later.
- **Questions at the end:** every address that ever got a void, 100 addresses never asked and never written, and 200 present addresses. **Truth:** `heads()` from the full view.
- **A copy of the local khora gate log** (JSONL, about 294 files, 130 MB; copied to a scratch folder, the original never written): 20 invented addresses are asked (each gets a void), then synthetic entries worth about 1% of the log's bytes are appended the gate's way, then the 20 are asked again.

## Hypotheses and decision
| id | claim | decides |
|---|---|---|
| V1-1 | `askAbsent` says absent exactly when `heads` is empty, on every question, both formats and the real-log copy: **0 mismatches** | yes: one false "absent" drops the wiring |
| V1-2 | for addresses still absent whose void was written in the last 10% of the log, the **median share of bytes read is under 5%**, in both formats (the bar S2-3 set for hot addresses) | yes |
| V1-3 | on the real-log copy, all 20 re-asked addresses are proven by their void and each reads under 5% of the log | yes |
| V1-4 | share by void age (older voids), cost of the first ask (search plus the view for the write), bytes of one void entry, and seconds per ask | reported only |

**The mutants, each run against the same tests:** M1 ignores an entry at the address above the offsets; M2 ignores retractions above the offsets; M3 writes a void without checking the address is absent; M4 skips the check bytes. **Every mutant must be caught** by the world or by a targeted test, or the verdict is NOT SHIPPABLE.

**One run.** A smoke run of at most 300 steps with a different seed may be used to find bugs before freezing, and every change it causes is listed in `PREREG-V1.md.notes`.

## Limits, stated now
- Nothing in khora, janus or penelope asks the log through `askHeads` today, so no running door will benefit until one calls `askAbsent`. This run measures the mechanism.
- The benefit exists only on a repeated ask: the first proof of absence still reads the whole log, and a void grows with the number of files (one offset per file).
- The check bytes catch a rewritten or truncated tail, not a rewrite deep inside a file. The log is append-only by contract.
- The worlds are generated; the real-log copy checks cost and agreement on one machine's log.
