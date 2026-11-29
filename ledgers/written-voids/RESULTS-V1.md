# RESULTS V1: written voids (one run, 2026-11-28)

`PREREG-V1.md` (sha256 `4d0ad407...b3aa77`, stamped 2026-11-28T22:29:22Z), changes in `PREREG-V1.md.notes`, code frozen in `FREEZE-V1.md`. Run 23:02:12Z to 23:40:05Z, seed 20261129, every frozen hash matching at the start (and still matching afterwards). **No deviation during the run.**

## Verdict: correct, but it FAILS the stamped cost bar. Not shippable as preregistered.

| id | claim | result | verdict |
|---|---|---|---|
| V1-1 | never says "absent" falsely | 0 mismatches in 631 questions (jsonl), 617 (phb) and 20 (real-log copy) | **HOLDS** |
| V1-2 | recent voids: median share of the log read under 5% | **10.5%** (jsonl, n = 36), **8.4%** (phb, n = 51) | **FAILS** |
| V1-3 | real-log copy: all 20 proven by their void, each under 5% | all 20 proven; median 1.6%, minimum 1.5%, **maximum 5.9%** | **FAILS** (the maximum) |
| mutants | M1 to M4 caught | all four caught (M2, M3, M4 by the targeted tests only) | HOLDS |

## Merged after the run
`main` moved to `97fa8df` (`latestOf`) after the run. It was merged into this branch with one conflict (both added a block at the same place; both kept). **The numbers above belong to the frozen code**, not the merged file, which passes the suite (123 of 123) and was not re-measured.

## A false absence found after the run, and fixed
The pull request's check (Linux) failed the rewrite test that passes on macOS: **a log file rewritten in place** (same inode, longer) made `askAbsent` answer "absent" for an entry the file holds. The reader had seen the change and fell back to the full read, but pharos' parse cache reads only the tail of a file that grew, so the full read used the old copy. V1-1's "never says absent falsely" **held in the run, whose worlds never rewrite a file, and did not hold for this case.** Fix: whenever the reader itself has seen an entry at the address, or a change below an offset, it drops that file's cached parse before the full read. The test now rewrites in place and failed on the old code on macOS too; the four mutants are still caught. The fix was not re-measured.

**Not fixed here:** `heads()` and other cached readers still answer from the old copy after an in-place rewrite. The log is append-only by contract.

## Reported, no decision (V1-4)
- **Cost grows with the void's age**, because a re-ask reads everything written since the void. Median share by age (jsonl / phb): under a tenth of the log 11% / 8%; to a quarter 36% / 32%; to a half 71% / 67%; older 97% / 97%.
- **Real-log copy** (296 files, 135 MB): a re-ask took a median **40 ms** against **10.6 s** for one full view. The **first** ask took **42 s** and writing the void **21 s**: the first ask reads the whole log backward before falling back to the full view. On those figures a void pays for itself only after about five re-asks of the same absent address. A void was **18.8 KB** (one offset per file). Timings were taken while other work ran on the machine.
- Addresses never given a void read 100%, as in S2.

## Not traced
- Why one real-log re-ask read 5.9% when the median was 1.6%.

## What this suggests for a V2 (not done, needs its own preregistration)
- Do not search the whole log for a void before the full read: that is most of the first-ask cost.
- A recent void's cost is the bytes written since it plus a fixed read per file. Below 5% in a small log needs a smaller per-file read, or a void that is refreshed when it ages.
- Nothing in khora, janus or Penelope calls this reader today.
