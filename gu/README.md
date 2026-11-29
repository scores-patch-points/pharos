# gǔ

Chat with a document from inside pharos: **encounter** it (khora), **reason** over it (the fold's frames), **generate** an answer or a consequence (khora, penelope). No sibling code is copied here; gǔ finds the checkouts beside pharos, checks them against `gu.json`, and imports them in place. A missing or changed one is a typed refusal that says how to fix it.

```
node gu/bin/gu.mjs where                         # pins, checkouts, priors home; exit 1 if anything is absent or drifted
node gu/bin/gu.mjs chat doc.txt -q "Who ...?"    # read the document, answer each -q (no -q, on a terminal: ask on stdin)
node gu/bin/gu.mjs derive chain.txt --relation succeed --giver owner:you   # one sentence per line
node gu/bin/gu.mjs pin                           # re-measure what gǔ needs and rewrite gu.json (deliberate, like `pharos ack`)
```

## Any language

khora's own gate (`reading.js readerFor`) places each document and each question; gǔ never assumes English.

| the text is | gǔ does | measured (khora `bdc2d92`) |
|---|---|---|
| English | khora's chat thread: read, then answer questions from the fold | "Who told Mrs. Bennet about Netherfield?" gives "Mrs. Long." |
| another language khora has a codec for (French, Greek, ...) | `readDocument`: the cast and the competency tier are reported; **a question over it is a typed gap, `no_answering_engine`**, that says what was read | French: tier `pronouns`, clauses by the positional reader, unvalidated for French; Greek: tier `lexical` |
| a language with no codec (Russian), or one the gate cannot place | a typed gap, `no_codec` or `no_language`; nothing is read | Russian: `no_codec` |

So gǔ **reads** in any language khora can and **answers** in English only. That is not a choice in gǔ: nothing in the nexus answers questions over a non-English read (khora's chat refuses other languages by design, and its answering engine rests on the English parser). A non-English answering engine belongs in khora; gǔ will route to it when it exists.

## What gǔ needs (measured by `pin`, not declared)

`pin` traces gǔ's own scenario (English chat and derive; French and Greek read; a French question; Russian refused) and records every file that run loaded at its sha256. Run at khora `bdc2d92`, penelope `1f2d8bc`, Zenodotus `f4fc99f`:

| from | what | measured |
|---|---|---|
| khora | 158 files: the document chat, the reader and the language gate | loaded by the trace |
| penelope | `organs/derive-say.mjs`, `organs/kernel-reach.mjs` | loaded by the trace |
| Zenodotus | `derived-priors/act-priors/act-prior-en.json` | loaded by the trace |
| priors | 69 files: English (`pos-eng`, `pos-eng-lexicon`, `morphology`, `punctuation`, `dotted`, `conventions`, `reading-rules`, `parser-eng-ewt`), French (`contractions`, `frame`, `punctuation`, `refusal`, `role-config`), `time-prior`, and the 57 `pos-<lang>` files the language gate scans | loaded by the trace |
| janus | **no code**: 0 modules loaded; janus is only where the priors sit today | loaded by the trace |

A language gets a reader only if its priors are in the home; one the gate scans but has no reader for is `no_codec`.

Ablation (one scenario, EXPLORATORY, not a held-out result): with khora's `canon/*.txt` (about 7 MB, read by `grounding.js`) and `antistrauss-physics.txt` blocked, the English answer and derivation are unchanged, so they are `unpinned` in `gu.json`. Not ablated: the Zenodotus act prior and the small khora data files. An earlier English-only run needed only 8 priors; reading other languages is what brings in the rest.

## Open

- **Non-English answering** does not exist anywhere (above): a request for khora.
- **French read, cast.** On "Marie a donné un livre à Pierre. Il l'a lu." the French read's cast holds Pierre and not Marie (one text, EXPLORATORY): recall on names, as khora's own competency note says for non-English.
- **Priors home.** Zenodotus is the declared home (`derived-priors/read-priors`), but it does not hold these files; today they resolve to `janus/priors`. `KHORA_PRIORS_DIR` overrides. khora also reads `native/priors/parser-eng-ewt.json` through a symlink into janus.
- **Janus's reasoning** (spiral, kinship) is not used: khora answers from its own fold. Mounting it needs janus's `pharos.json` pointer and is not needed to chat.
- The log (`~/.pharos/gu` by default, `--log` moves it) holds hashes and counts of the document, never its words.
