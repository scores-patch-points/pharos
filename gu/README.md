# gǔ

**Not Elinor's chat.** gǔ finds checkouts beside pharos and imports them in place: parts put together by hand. Not the way to Elinor. Hub: scores-patch-points/elinor (private). Reader: readDocument, reader/reading.js, scores-patch-points/Panini. Map: scores-patch-points/scores-patch-points.

Chat with a document from inside pharos: **encounter** it (khora), **reason** over it (the fold's frames), **generate** an answer or a consequence (khora, penelope). No sibling code is copied here; gǔ finds the checkouts beside pharos, checks them against `gu.json`, and imports them in place. A missing or changed one is a typed refusal that says how to fix it.

```
node gu/bin/gu.mjs where                         # pins, checkouts, priors home; exit 1 if anything is absent or drifted
node gu/bin/gu.mjs chat doc.txt -q "Who ...?"    # read the document, answer each -q (no -q, on a terminal: ask on stdin)
node gu/bin/gu.mjs derive chain.txt --relation succeed --giver owner:you   # one sentence per line
node gu/bin/gu.mjs pin                           # re-measure what gǔ needs and rewrite gu.json (deliberate, like `pharos ack`)
```

## The pipeline (English)

For an English document gǔ is penelope's whole spine, driven turn by turn (`organs/converse.mjs`):

| stage | who | what happens |
|---|---|---|
| READ | khora | each paragraph of the document is read by the canonical reader |
| HEAR | penelope | statements become premises on a ledger; a denial takes a premise back |
| DEF | the asker | a relation is declared composable, with a giver (`gu chat ... --define succeed:adjacency:owner:you`); without it nothing composes |
| SYN | the derivation floor | the premises are closed under the declared relation, with provenance |
| EVA | penelope | each question is judged: **stated**, **follows**, **denied**, **both** or **none** (open world: none is never "no") |
| SAY | penelope | the answer is WRITTEN from a meaning record through the language's grammar (never a stock sentence); a none writes nothing |

Measured on a small chain (`Zorblat succeeded Quenlo. Quenlo succeeded Marivel.`, relation declared): "Did Zorblat succeed Quenlo?" is **stated**; "Did Zorblat succeed Marivel?" **follows**, in a sentence the document never wrote; "Did Marivel succeed Zorblat?" has no support, and gǔ says so.

**It is stricter than khora's fold.** It answers only what it can put on the ledger as a relation between admitted referents (a name used only to start a sentence is not yet admitted), so it said nothing for "Mrs. Long told Mrs. Bennet about Netherfield." When the pipeline has nothing, gǔ falls back to khora's fold and **labels the answer `via: fold`** (`--no-fallback` turns that off, `--fold` asks the fold only). Its sentences are the clause core of a premise ("Mina gave a book." for "Who gave Jonathan a book?": the recipient is left out by design).

**What "janus" is here.** The relate step runs khora's `native/organs/derivation.js`, the file penelope's pipeline calls "janus's derivation floor". That is by the project's design: janus's own `derivation.js` is a one-line shim that re-exports khora's ("the organ has ONE home: khora; janus imports it, never copies it"), and 17 of janus's 55 organ files are shims of that kind. So a traced run loads no code from the janus repo, only its priors, because janus's relate organs live in khora. (An earlier version of this README said the two files had drifted. That was wrong: the hashes differ because one is a shim.)

**English only.** `converse` writes through the English grammar, so another language uses khora's per-language fold (below), which reads and answers but is not this pipeline.

## Any language

khora's own gate (`reading.js readerFor`) places each document and each question; gǔ never assumes English. A question is answered in the language of the document.

| the text is | gǔ does | measured |
|---|---|---|
| English | the pipeline above (khora reads, the derivation floor relates, penelope judges and writes); khora's chat thread as the labelled fallback | chain: stated / follows / none as above; fold fallback: "Who told Mrs. Bennet about Netherfield?" gives "Mrs. Long." |
| a language khora has a UD parser for (French, German, Spanish, ...) | khora's `thread-lang.mjs`: the language's own fold; a who/what/where question is answered with the span of the document that fills the asked role, with its byte address | fresh preregistered set, EXPLORATORY: 32 of 35 right, 0 wrong, 3 typed gaps; control 0 right (khora `eval/lang-chat/RESULTS-LANG-CHAT.md`) |
| a language whose codec is catalogued but not built on this machine (Russian, Italian, Polish, Arabic, Hebrew, Hindi, Latin, ... 15 of the 56 the gate places) | a typed gap, `codec_not_vendored`, naming the licence (CC BY-NC-SA, not redistributable) and the command that builds it: `node janus/scripts/vendor-ud-codec.mjs <code>` | Russian: `codec_not_vendored` |
| a language the gate places with no catalogued codec (Greek, Portuguese, Norwegian, Serbian, ...) | a typed gap, `no_codec`; nothing is read (khora's gate refuses it before any read) | Greek: `no_codec` |
| Ancient Greek | the case-marked seam reads it, but the chat does not ask for it: a gap | not wired |
| a language the gate cannot place | a typed gap, `no_language`; nothing is read | |

Limits, from the same results: yes/no questions are a typed gap; pronouns are not bound outside English; the set is mostly subject questions, and an object question ("Was gab Maria Peter?") was answered WRONG on development data (German parser tags the question word as the subject). The answering engine is khora's (`native/chat/thread-lang.mjs`, `engine.mjs lang`); gǔ only routes to it.

Why "no codec" was wrong (measured over the 56 languages khora's gate places, khora `8b1e2ee`+): 32 have a parser; **15 have a codec that is catalogued but not built here** (the treebanks are non-commercial and not redistributable, so each machine builds its own; the chat said "no reader" for them); **Persian and Simplified Chinese had their codecs on disk under another code** (`fas`/`pes`, `cmn-hans`/`cmn`), now read; 8 have no catalogue row (Greek, Portuguese, Norwegian Bokmål, Serbian, Classical Chinese, Uyghur); Ancient Greek has a reader the chat never asks for. Building the 15 means downloading treebanks (a corpus), which needs your word.

## What gǔ needs (measured by `pin`, not declared)

`pin` traces gǔ's own scenario (English chat and derive; French and Greek read; a French question; Russian refused) and records every file that run loaded at its sha256. Run at khora `bdc2d92`, penelope `1f2d8bc`, Zenodotus `f4fc99f`:

| from | what | measured |
|---|---|---|
| khora | 170 files: the reader, the derivation floor, the document chat, the language fold and the language gate | loaded by the trace |
| penelope | 5 files: `organs/converse.mjs` (the pipeline), `say-eot.mjs` (the writer), `weave-mark.mjs`, `derive-say.mjs`, `kernel-reach.mjs` | loaded by the trace |
| Zenodotus | `derived-priors/act-priors/act-prior-en.json` | loaded by the trace |
| priors | 77 files: English (`pos-eng`, `pos-eng-lexicon`, `morphology`, `punctuation`, `dotted`, `conventions`, `reading-rules`, `parser-eng-ewt`), French (`contractions`, `frame`, `punctuation`, `refusal`, `role-config`), `time-prior`, and the 57 `pos-<lang>` files the language gate scans | loaded by the trace |
| janus | **no code**: 0 modules loaded; janus is only where the priors sit today | loaded by the trace |

A language gets a reader only if its priors are in the home; one the gate scans but has no reader for is `no_codec`.

Ablation (one scenario, EXPLORATORY, not a held-out result): with khora's `canon/*.txt` (about 7 MB, read by `grounding.js`) and `antistrauss-physics.txt` blocked, the English answer and derivation are unchanged, so they are `unpinned` in `gu.json`. Not ablated: the Zenodotus act prior and the small khora data files. An earlier English-only run needed only 8 priors; reading other languages is what brings in the rest.

## Open

- **Object questions and yes/no questions** in other languages: not measured / not answered (above).
- **Greek and other languages with no UD parser** are read, not answered.
- **Priors home.** Zenodotus is the declared home (`derived-priors/read-priors`), but it does not hold these files; today they resolve to `janus/priors`. `KHORA_PRIORS_DIR` overrides. khora also reads `native/priors/parser-eng-ewt.json` through a symlink into janus.
- **Janus's reasoning** (spiral, kinship) is not used: khora answers from its own fold. Mounting it needs janus's `pharos.json` pointer and is not needed to chat.
- The log (`~/.pharos/gu` by default, `--log` moves it) holds hashes and counts of the document, never its words.

## The Fold — the one pipeline

`gu fold` is The Fold: **khora reads** each source into EOT through the codec, **janus reasons**
(cues → readings → facts), the ant swarm attests across independent eyes and sources with a
measured null, and **penelope judges** — asserting only when the evidence beats the null across
sources with no contradiction, otherwise **reopening** it. Every stage is written to pharos by
its owner; the spoken assertion is only the last entry.

```
gu fold -q "Which novelist wrote under Currer Bell?" --verb write --kind novelist --s "charlotte brontë" --o "jane eyre" --from "currer bell" --web
```
