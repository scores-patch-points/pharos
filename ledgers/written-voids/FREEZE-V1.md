# FREEZE-V1 (2026-11-28T23:01:59Z; replaces an earlier freeze, see note 5)

| file | sha256 |
|---|---|
| `lib/pharos.mjs` | `786b473b2112b266ca08f2ae1d54bc4a1d54163a9e35acab88a6a4a73811ca7e` |
| `lib/sig.mjs` | `84b7daff69f95fb9194ee5e857356e25d4ff97bd54980dbc42f91d48e830b600` |
| `cells.json` | `a8eb76c95b47ee130a0d75ddfa76eec3fbf5841c3a626d36779d3c7bd6607c44` |
| `test/voids.test.mjs` | `29919fa893f2ad0ae65ea3159027dc24f2f53764b4c0025a611ee6d7ea938d85` |
| `ledgers/written-voids/run-v1.mjs` | `810b4fe690a7f4b453e5e6b932a1bdf3b8befd3b0dbf8bea1f330821873edb29` |
| `ledgers/written-voids/PREREG-V1.md` | `4d0ad4070d065fcf6ab8b35ab767f381b31f9d3dcea118e939c8b88c2bb3aa77` |
| `ledgers/written-voids/PREREG-V1.md.notes` | `c3aab5d184a646da0ed4000ef57719a2c3028b057874e8645a07ce7379137b54` |

Base: pharos origin/main `97a022d`. Suite at freeze: 118 of 118 tests pass; text-regex ratchet: 101 hit(s), 101 carried, 0 NEW, 0 fixed-not-marked.

The one run (the real-log arm on a fresh copy of the local gate log, made just before it):

```
cp -R ~/.pharos/khora <scratch>/real-v1
node ledgers/written-voids/run-v1.mjs 3000 20261129 all ledgers/written-voids/results-v1.json <scratch>/real-v1
```
