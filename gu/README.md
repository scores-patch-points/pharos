# gǔ

Chat with a document from inside pharos: **encounter** it (khora), **reason** over it (the fold's frames), **generate** an answer or a consequence (khora, penelope). No sibling code is copied here; gǔ finds the checkouts beside pharos, checks them against `gu.json`, and imports them in place. A missing or changed one is a typed refusal that says how to fix it.

```
node gu/bin/gu.mjs where                         # pins, checkouts, priors home; exit 1 if anything is absent or drifted
node gu/bin/gu.mjs chat doc.txt -q "Who ...?"    # read the document, answer each -q (no -q, on a terminal: ask on stdin)
node gu/bin/gu.mjs derive chain.txt --relation succeed --giver owner:you   # one sentence per line
node gu/bin/gu.mjs pin                           # re-measure what gǔ needs and rewrite gu.json (deliberate, like `pharos ack`)
```

## Any language

khora's own gate (`reading.js readerFor`) places each document and each question; gǔ never assumes English. A question is answered in the language of the document.

| the text is | gǔ does | measured |
|---|---|---|
| English | khora's chat thread: read, then answer from the fold | "Who told Mrs. Bennet about Netherfield?" gives "Mrs. Long." |
| a language khora has a UD parser for (French, German, Spanish, ...) | khora's `thread-lang.mjs`: the language's own fold; a who/what/where question is answered with the span of the document that fills the asked role, with its byte address | fresh preregistered set, EXPLORATORY: 32 of 35 right, 0 wrong, 3 typed gaps; control 0 right (khora `eval/lang-chat/RESULTS-LANG-CHAT.md`) |
| a language whose codec is catalogued but not built on this machine (Russian, Italian, Polish, Arabic, Hebrew, Hindi, Latin, ... 15 of the 56 the gate places) | a typed gap, `codec_not_vendored`, naming the licence (CC BY-NC-SA, not redistributable) and the command that builds it: `node janus/scripts/vendor-ud-codec.mjs <code>` | Russian: `codec_not_vendored` |
| a language the gate places with no catalogued codec (Greek, Portuguese, Norwegian, Serbian, ...) | read by `readDocument` where it can (Greek: tier `lexical`); its questions are a typed gap `no_codec` | Greek: tier `lexical` |
| Ancient Greek | the case-marked seam reads it, but the chat does not ask for it: a gap | not wired |
| a language the gate cannot place | a typed gap, `no_language`; nothing is read | |

Limits, from the same results: yes/no questions are a typed gap; pronouns are not bound outside English; the set is mostly subject questions, and an object question ("Was gab Maria Peter?") was answered WRONG on development data (German parser tags the question word as the subject). The answering engine is khora's (`native/chat/thread-lang.mjs`, `engine.mjs lang`); gǔ only routes to it.

Why "no codec" was wrong (measured over the 56 languages khora's gate places, khora `8b1e2ee`+): 32 have a parser; **15 have a codec that is catalogued but not built here** (the treebanks are non-commercial and not redistributable, so each machine builds its own; the chat said "no reader" for them); **Persian and Simplified Chinese had their codecs on disk under another code** (`fas`/`pes`, `cmn-hans`/`cmn`), now read; 8 have no catalogue row (Greek, Portuguese, Norwegian Bokmål, Serbian, Classical Chinese, Uyghur); Ancient Greek has a reader the chat never asks for. Building the 15 means downloading treebanks (a corpus), which needs your word.

## What gǔ needs (measured by `pin`, not declared)

`pin` traces gǔ's own scenario (English chat and derive; French and Greek read; a French question; Russian refused) and records every file that run loaded at its sha256. Run at khora `bdc2d92`, penelope `1f2d8bc`, Zenodotus `f4fc99f`:

| from | what | measured |
|---|---|---|
| khora | 159 files: the document chat, the language fold, the reader and the language gate | loaded by the trace |
| penelope | `organs/derive-say.mjs`, `organs/kernel-reach.mjs` | loaded by the trace |
| Zenodotus | `derived-priors/act-priors/act-prior-en.json` | loaded by the trace |
| priors | 69 files: English (`pos-eng`, `pos-eng-lexicon`, `morphology`, `punctuation`, `dotted`, `conventions`, `reading-rules`, `parser-eng-ewt`), French (`contractions`, `frame`, `punctuation`, `refusal`, `role-config`), `time-prior`, and the 57 `pos-<lang>` files the language gate scans | loaded by the trace |
| janus | **no code**: 0 modules loaded; janus is only where the priors sit today | loaded by the trace |

A language gets a reader only if its priors are in the home; one the gate scans but has no reader for is `no_codec`.

Ablation (one scenario, EXPLORATORY, not a held-out result): with khora's `canon/*.txt` (about 7 MB, read by `grounding.js`) and `antistrauss-physics.txt` blocked, the English answer and derivation are unchanged, so they are `unpinned` in `gu.json`. Not ablated: the Zenodotus act prior and the small khora data files. An earlier English-only run needed only 8 priors; reading other languages is what brings in the rest.

## Open

- **Object questions and yes/no questions** in other languages: not measured / not answered (above).
- **Greek and other languages with no UD parser** are read, not answered.
- **Priors home.** Zenodotus is the declared home (`derived-priors/read-priors`), but it does not hold these files; today they resolve to `janus/priors`. `KHORA_PRIORS_DIR` overrides. khora also reads `native/priors/parser-eng-ewt.json` through a symlink into janus.
- **Janus's reasoning** (spiral, kinship) is not used: khora answers from its own fold. Mounting it needs janus's `pharos.json` pointer and is not needed to chat.
- The log (`~/.pharos/gu` by default, `--log` moves it) holds hashes and counts of the document, never its words.
