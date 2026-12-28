# An instance: repos that each declare their own steps, met on one log

A repo joins an instance by holding `instance.json` at its root. Nothing here lists or names a repo: `make.mjs` takes every
repo of an owner that has that file, at the head of its default branch, and records which commits it used (`lock.json`).

```
gh auth login
git clone https://github.com/<owner>/pharos && node pharos/instance/make.mjs <folder> --from <owner>
```

| in the instance folder | |
|---|---|
| `node parts/pharos/instance/start.mjs` | start: each part's own start step, then one sentence through the log. Whole or not at all |
| `node parts/pharos/instance/say.mjs "…"` | say something in a terminal |
| `node parts/pharos/instance/update.mjs` | build the current repos beside, start and test them there, take them only if all holds |
| `node parts/pharos/instance/update.mjs --back` | put the one before back |

`instance.json`: `config` (defaults for instance.config.json), `env` (names every step is handed; `{here}`, `{root}`, `{config:key}`),
`data` (release files), `install` and `start` (steps with `needs`/`makes`; each a process of its own), `saying` (the step that stays and takes a saying up off the log),
`offers` (files another door may be handed by path, by role), `tests` (folders). A step is run when what it needs has been made: no step names another part.
