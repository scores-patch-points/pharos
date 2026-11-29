# aliases/ — human-readable names, one file per language

The RECORD is glyphs (∅−○+◉*, no words). This directory is only for display
aliases, so a surface can show the glyph plus a word in the reader's language.

Every language gets a slot here. A language with a file shows localized names;
a language without one is a TYPED GAP (`alias_absent`), never an English guess.

The glyph, the three-letter code (NUL…REC) and the Greek symbol (ν…Ω) are
language-neutral and always available — they are every language's alias. Only
`name` is per-language.

## Schema: `<lang>.json`
```json
{
  "lang": "en",
  "operators": { "NUL": "withdraw determination", "SIG": "register signal", "...": "..." },
  "grains":    { "Ground": "ambient condition", "Figure": "bounded particular", "Pattern": "recurring regularity" }
}
```

Register at load with `registerLanguage(lang, json)` from `lib/glyph.mjs`, or
bulk-load a directory with `lib/alias-load.mjs`. Nothing here changes the
record; it only names what the glyph already is.
