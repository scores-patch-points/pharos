# pharos

The one shared log. Every other repo knows only this: it can **weave** an entry, **watch** for entries, and **fold** what is there. No repo knows any other repo. The hub is nothing (the Void); pharos does not steer anyone.

**Name.** φᾶρος (*phâros*, later φάρος): the large woven cloth, cloak, cover, and above all the cloth for the dead, which is the one Penelope weaves and unweaves in the *Odyssey*. Entries are woven into it. Unweaving is allowed only as a typed retraction entry, never an erase. The Alexandrian lighthouse (Φάρος, the island Menelaus is becalmed off in the *Odyssey*) is most likely a different word, so it is not the etymology; it is a deliberate pun, and we use it. One name, two roles: the **cloth** is the record (what is woven, append-only), and the **light** is the watching (every worker sees the same light and knows nothing of the other ships). `weave` is the cloth; `watch` is the light. Etymology of φᾶρος is uncertain (Linear B *pa-we-a* is the probable Mycenaean plural); line references are to be checked in LSJ before quoting.

Rules of the design (user decisions, 2026-11-12):

1. **No wrong door.** Any repo or surface can open a pharos. An isolated instance gets its own. Two pharos merge by union.
2. **No repeated code.** This repo is the only implementation of the protocol. Other repos carry a pinned pointer to it plus a `holon.json` declaration, never a copy of its logic.
3. **Zero dependencies.** Node built-ins only. A few hundred lines. Nothing here may import another repo. (One exception: Ed25519 is vendored noble code in `lib/vendor`, pinned by hash, so no cryptography is hand-written here.)
4. **Ignorant.** A repo that uses pharos does not import, call, or name a sibling repo. What it reads from the log it reads by cell and kind, never by author. `by` is provenance, never dispatch.
5. **Earned, never typed.** `seen` and `at` are computed by `weave`, never accepted from the caller. Kinds are declared as entries, not hard-coded. The 27 cells are data (`cells.json`), not code.

## The entry (a weft)

```
{ v:1, cell, kind, addr, body, of, basis, seen, by, at, id }
```

| field | meaning |
|---|---|
| `cell` | one of the 27 ids in `cells.json`, e.g. `INS·Figure`. The operator and grain of what this entry does. |
| `kind` | what sort of mark. Declared by a `kind` entry (see below) in the same pharos. |
| `addr` | what the entry is about, as an address string (content hash or path-like). |
| `body` | the payload (JSON value). |
| `of` | ids of earlier entries this one read or answers (may be empty). |
| `basis` | the priors and instrument versions the writer stood on (JSON object, may be empty). |
| `seen` | the causal frontier at write time: ids of the current maximal entries this writer could perceive. Computed by `weave`. |
| `by` | who wrote it (provenance). Never used to decide who acts. |
| `at` | write time, ISO. Computed. Informational only: order is causal, not clock. |
| `id` | `sha256` of the canonical JSON of the entry without `id`. Content-addressed, so a duplicate is the same entry. |

Unweaving is a **retraction entry** (kind `retract`, `of` the retracted id), never an erase. The log is append-only.

## Storage

The root is **binary**. One append-only file per writer under `$PHAROS` (default `~/.pharos/<name>/`): `<writer>.phr`, a concatenation of records:

```
'PHR1' | u32be length | payload | first 4 bytes of sha256(payload)
```

The payload is the entry in a small canonical binary encoding (tags: null, false, true, uint, negint, float64, string, **bytes**, array, map with sorted keys; integers are LEB128 varints). `body` may therefore be any JSON value or raw bytes. The entry `id` is still `sha256` of the canonical JSON of the entry without `id`, with bytes written as `{"$bytes":"<base64>"}` in that canonical form, so ids of existing entries are unchanged.

One writer never writes another's file, so merge is a grow-only set union (no locking, no conflicts). A reader reads every `*.phr` and dedups by `id`. A torn or damaged record is reported in `corrupt` and skipped by resyncing on the next `PHR1`; it never hides later records.

JSON and JSONL are **views**, folded out on demand (`toJSON`, `toJSONL`, CLI `export --format json|jsonl`) and never read back. Legacy `<writer>.jsonl` files are ignored by the core; `migrate` (CLI `migrate`) imports them verbatim into `<writer>.phr`, non-destructively and idempotently, preserving ids and every `of`/`seen` reference.

### The store seam

A pharos lives in a **store**: a set of named append-only byte streams, one per writer (`<writer>.phr`). The core reads and writes only through the store, so the same log can live in a folder, in memory, or wherever a host can keep bytes. A store is:

| | |
|---|---|
| `id` | a string unique to the store (parsed streams are cached by it) |
| `dir` | the folder, for the folder store; `null` otherwise |
| `ensure()` | make the container exist |
| `list()` | the stream names, **sorted** |
| `stat(name)` | `{ size, gen, stamp }`: `gen` changes if the stream was replaced, `stamp` if it changed; throws if it is gone |
| `read(name, from, to)` | the bytes `[from, to)` |
| `append(name, bytes)` | one append; a reader sees whole records or a torn tail it can resync past |

`open(name, { store })` takes one. `fsStore(dir)` is the default (`open(name, { dir })` builds it, so nothing changes for existing callers). `memoryStore({ onAppend })` keeps the streams in memory; `onAppend(name, bytes)` fires after each append so a host can persist the new bytes asynchronously, and `restore(name, bytes)` rebuilds a store from persisted bytes without firing it. `dump()` returns every stream. A memory pharos and a folder pharos given the same operations produce **byte-identical streams** (tested, with a fixed clock). What needs a folder (`migrate`, `exportAll` to an out folder, `watch` by file events, `install`) says so: `migrate` on a store with no folder is a typed `NEEDS_DIR` refusal, and `watch` falls back to `poll()`.

### The portable core

`lib/core.mjs` is the whole log (canonical JSON and ids, the binary codec, records, causal order, retraction, conflicts, `weave`, `fold`, `merge`, `watch`, `memoryStore`) with **no Node built-ins, no `Buffer`, no `process`, no `fs`**. It runs wherever JavaScript runs. It needs two things from the host: the cell table, `configure({ cells })` with the contents of `cells.json` (data, never code), and a store passed to `open`. Everything else is built in, including a synchronous pure-JavaScript `sha256` (tested against Node's on the standard vectors and every length around the block boundaries); a host may pass a faster one, `configure({ sha256 })`, which must return the same 32 bytes. Raw bytes in a body are `Uint8Array`; `configure({ bytes })` lets a host choose another type (the Node entry point uses `Buffer`, as before).

`lib/pharos.mjs` is the Node entry point and the file doors pin. It configures the core, supplies `fsStore`, the default `open` (writer and folder defaults), and the tools that need a folder: `migrate`, `exportAll` to a folder, `install`, `undo`, `libHash`. **It embeds the sha256 of `core.mjs` (`CORE_SHA`) and refuses to load if they disagree (`CORE_DRIFT`)**, so a pinned door still covers all of the code. After editing `core.mjs`, run `node tools/seal-core.mjs` (or `npm run seal`).

Checked: the same scenario (two writers, an update, a retraction, raw bytes, floats, unicode, a fixed clock) gives the same ids, **byte-identical streams** and the same fold in Node, in a bare JavaScript context with none of Node's globals, and in a real browser engine (Chrome 156, `Buffer`, `process` and `require` undefined). The encoding is also held to an independent reference encoder written with Node's `Buffer`.

**A browser host** loads `core.mjs` directly and calls `configure`. It should pin the hash of `core.mjs` itself; the door kind for that is not defined yet.

## Order and fold

Order is causal: entry A precedes B if `A.id` is in the transitive `seen` or `of` of B. Concurrent entries are ordered by cell `rank`, then `id` (deterministic). `fold(view)` returns the entries in that order with retractions applied and **reports** concurrent entries that disagree on the same `addr` and cell as conflicts. It never resolves them silently.

A read as of a cursor (`asof`: an entry id, or a prefix of exactly one) is the same view over that entry's past only: itself and everything in its transitive `seen` and `of`. Retractions and conflicts are judged inside that past, so nothing woven later changes it. Clock time never enters. A result read this way carries the full cursor id in `asof`, and in `missing` the ids that past leads to which this copy does not hold: empty means the whole past is here. A reader says so when it is not; an incomplete past is a gap, never silence.

## API (`lib/pharos.mjs`)

- `open(name?, {dir, writer})` returns a handle.
- `weave(h, {cell, kind, addr, body, of?, basis?})` computes `seen`, `at`, `id`, validates `cell` against `cells.json` and `kind` against declared kinds, appends, returns the entry.
- `ground(h, {asof}?)` the Void: the declared kinds, holons and frame, plus the frontier. What a worker reads first.
- `watch(h, {cell?, kind?, since?}, fn)` calls `fn(entry)` for entries not yet seen by this watcher (poll on a file-change event, no daemon).
- `fold(h, filter?)` causal order, retractions applied, conflicts reported; `filter.asof` reads as of a cursor.
- `toJSON(h, filter?)`, `toJSONL(h, filter?)` the JSON / JSONL views of `fold`; `migrate(h)` legacy JSONL into binary; `encode`/`decode` the codec.
- `merge(hA, hB)` union of two pharos into the first.
- `frame(h)` the declared frame: name, writer, epoch.
- `status(h)` counts, frontier, writers, conflicts.
- `install(dir)` writes the door into a repo: `pharos.json` pointer (pinned to a content hash of this repo's `lib/pharos.mjs`) and a `holon.json` stub. `undo` removes exactly what `install` wrote and nothing else.

## Declarations are entries

- `kind` entry: `body = {name, cell, schema?}`. A kind is only valid once declared.
- `holon` entry: `body = {name, ground: [kinds read], figure: [kinds sensed], pattern: [kinds written], out: [kinds handed on]}`. The holon contract: a loop rebuilds its ground from the log, senses, writes its pattern, and that pattern is the next loop's ground.
- `frame` entry (first entry of a pharos): name, epoch, and an explicit `assumed` list for any cross-frame identity claimed on a merge. Assumed, never silent.

## The ignorance lint (`tools/ignorance.mjs`)

For a repo: list every `import`/`require`/path/URL/CLI call that reaches a sibling repo (a name from a roster supplied by the caller, never hard-coded here). Report in log-only mode by default; `--enforce` fails. A repo is ignorant when its only reach out is `pharos`.

## Not in this repo

No reading, no embeddings, no perceiver logic, no editing tools. Those are holons that live elsewhere and talk through here.
