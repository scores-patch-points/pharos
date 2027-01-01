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
| `node parts/pharos/instance/say-file.mjs <in> <out.jsonl> [--wait <seconds>]` | say a file of sayings, and keep what came back as it came |
| `node parts/pharos/instance/update.mjs` | build the current repos beside, start and test them there, take them only if all holds |
| `node parts/pharos/instance/update.mjs --back` | put the one before back, all of it |
| `node parts/pharos/instance/update.mjs --part janus [--at <commit>]` | put back one part alone; the others stay. It must start whole; the tests are not run |

`instance.json`: `config` (defaults for instance.config.json), `env` (names every step is handed; `{here}`, `{root}`, `{config:key}`),
`data` (release files), `install` and `start` (steps with `needs`/`after`/`makes`, `after` being waited for only where something makes it; each a process of its own), `saying` (the step that stays and takes a saying up off the log),
`standing` (steps that answer what other parts ask on the instance's log between sayings, and learn: started when wanted, sent home when not; `standing.mjs`),
`holds` (things that change by themselves, such as a dictionary: the small file in which the part writes which state each is in; every saying rests on the states that stood when it was said, kind `instance.held`),
`offers` (files another door may be handed by path, by role), `tests` (folders). A step is run when what it needs has been made: no step names another part.

An edition is named by the instance and a version number for each repo, its count of commits: `Elinor:37.108.120`, for the repos `edition` in a repo's config lists (those that make what is said), in that order. `start.mjs` prints it.

Any version of a part works with any version of another. Each update starts the new set once more with each changed part as it was, and says which could not be put back alone (`run/alone.json`). A version from before
`instance.json` is started by what the one in use says of itself; `lock.json` then names whose words those are (`<part>.instance`).
