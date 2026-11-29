# The cube ledger: who writes which cell, and what has to move (2026-11-29)

**The rule (the owner, 2026-11-29).** The cube's three domains are three owners. **khora writes Existence** (NUL, SIG, INS), **janus writes Structure** (SEG, CON, SYN), **penelope writes Interpretation** (DEF, EVA, REC). Every repo may READ every cell; it WRITES only its own domain. `tools/domain-ledger.mjs` is the check (write-side only, a ratchet: today's out-of-domain writes are recorded and carried, a new one fails, the count may only shrink).

**How this was measured.** `node tools/domain-ledger.mjs --repo <dir> --domain <D> --list`: a text scan of each repo's source for a `kind` bound to a `cell`. It cannot see a kind or cell built at run time. The "who reads it" and "proposed owner" columns are my reading of the code, NOT the owner's ruling; each row says how sure.

**Today:** khora 18 of 26 kinds are out of its domain; janus 3 of 7; penelope 3 of 31.

## The 24 out-of-domain writes

Move types: **protocol** = pharos's own entry, written by whoever uses the protocol (decide once, below); **move writer** = the code that writes it belongs in another repo; **relabel** = same meaning, a cell in the owner's own domain; **retire** = nothing reads it.

### khora (should write Existence only): 18

| kind | cell now | where (file) | what it is, from the code | proposed |
|---|---|---|---|---|
| `kind` | DEF·Figure | fold-door, pharos-frame, ocr-reread... | a kind declaration entry | **protocol** |
| `frame` | SYN·Pattern | record.mjs | a frame of the read (also pharos's own `frame` at NUL·Ground) | unclear: check against pharos's frame entry |
| `karaka` | SYN·Pattern | pharos-gate.mjs, record.mjs | each distinct role edge of the parse (149 per run in my sample) | **move writer** to janus (a link) |
| `identity` | SYN·Pattern | pharos-gate.mjs, record.mjs | identity edges between referents | **move writer** to janus |
| `binding` | CON·Figure | pharos-gate.mjs, record.mjs | a pronoun bound to a referent | **move writer** to janus |
| `contest` | CON·Figure | standing-cube.js | the chat's "cube" moves | **move writer** (with the chat thread) |
| `cut` | SEG·Figure | standing-cube.js | same | **move writer** (with the chat thread) |
| `candidate` | SEG·Pattern | ideation.mjs, record.mjs | the chat's ideation candidates | **move writer** (with the chat thread) |
| `gender` | DEF·Figure | pharos-gate.mjs | a being's attested gender class | ambiguous: an attribute of a being (Existence?) or a definition (Interpretation) |
| `proform` | DEF·Figure | pharos-gate.mjs | a pronoun's agreement bundle; nothing reads it | **retire**, or as `gender` |
| `void` | DEF·Ground | record.mjs, standing-cube.js | the chat's "void" (nothing to say) | **move writer** (with the chat thread) |
| `assessment` | EVA·Figure | ideation.mjs, record.mjs | the chat judging a candidate | **move writer** to penelope |
| `pin` | EVA·Figure | record.mjs | a pinned fact in the chat | **move writer** to penelope |
| `polarity` | EVA·Figure | polarity.js | the evaluative sign of a word (a giver over embeddings) | **move writer** to penelope |
| `verdict` | EVA·Figure | record.mjs | the chat's verdict on a question | **move writer** to penelope (its own `conv-eva` does this) |
| `correction` | REC·Figure | thread.mjs, record.mjs | the user's correction, read back at the start of every thread ("the system will be right next time", the owner, 2026-11-24) | **move writer** to penelope; a feature, not a label |
| `utterance` | REC·Figure | record.mjs | what was said in the chat | **relabel** (an utterance existing is Existence: INS, like `statement`) |

Two clusters: **(A) the chat thread** (`native/chat/record.mjs`, `ideation.mjs`, `standing-cube.js`, `thread.mjs`) writes 12 of these, and does the same job as penelope's `converse`; **(B) the read gate** (`native/the-fold/pharos-gate.mjs`) writes `karaka`, `identity`, `binding`, `gender`, `proform`.

### janus (should write Structure only): 3

| kind | cell now | where | what | proposed |
|---|---|---|---|---|
| `kind` | DEF·Figure | (declaration) | a kind declaration | **protocol** |
| `being` | INS·Figure | claim-links.mjs | an entity from a claim; khora writes the same kind | **relabel** to a Structure cell (a link end), or read khora's `being` |
| `probe-answer` | INS·Figure | probe-answers.mjs | the answer a reading gave to a probe; penelope declares the kind ("written by whoever read") | **move writer** to khora (a reading is Existence), penelope only reads it |

### penelope (should write Interpretation only): 3

| kind | cell now | where | what | proposed |
|---|---|---|---|---|
| `conv-say` | INS·Figure | converse.mjs | the written answer; the code says its cell is "a PROPOSAL, the owner has not chosen it" | **relabel** to an Interpretation cell (REC·Pattern is my proposal: Generate mode, Interpretation domain) |
| `probe-answer` | INS·Figure | perspective-eva.mjs | the declaration of the kind janus writes | follows the janus row |
| `retract` | NUL·Figure | weave-mark.mjs | pharos's retraction entry | **protocol** |

## Decisions that unlock the rest

1. **Protocol entries** (`kind` declarations at DEF·Figure, `retract` at NUL·Figure, pharos's `frame` at NUL·Ground): **exempt, as the protocol's own (the owner, 2026-11-29: "make it so")**, by the exact (kind, cell) pair. khora's `frame` at SYN·Pattern is a different pair and still counts.
2. **The chat thread cluster (A):** retire khora's chat as an answerer and let penelope's `converse` be the one chat (it already does read, relate, judge, write), or move the chat's Interpretation writers into penelope and keep khora's chat as a thin reader. Either way khora's `correction` memory has to survive: it is an owner rule.
3. **The read gate cluster (B):** the parse's role edges (`karaka`), identity and bindings are links, so Structure, so janus. That moves the code that computes them (khora's `karaka-total`, the pronoun binder, the UD parser's role labelling) into janus, with khora keeping beings, referents, signs and statements. It is the largest change.
4. **`gender`:** an attribute of a being (Existence) or a definition (Interpretation)?

## Not a cube question but found on the way

- `janus/native/organs/corroboration.js` is a 99% copy of khora's (1,235 vs 1,223 lines); the project's own rule ("one home, janus shims") says it should be a shim.
- `text-regex-ratchet.mjs` and `hook-no-text-regex.mjs` are byte-identical in all four repos.
- 16 modules redefine the nine-operator list that `cells.json` already holds as data.
- 8 modules each locate a sibling checkout their own way (one of them is gǔ's `reach.mjs`).

## Order I would do it in

1. Wire the check into each repo with its current writes as the baseline (no behaviour change): the count can then only fall.
2. janus's and penelope's six writes (small, by the table above).
3. The chat cluster (A), then the read gate cluster (B), each with its repo's gate compared before and after (counts, failing sets), as the khora cleanup was.
