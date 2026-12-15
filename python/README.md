# Python in the pharos: one venv, two bodies

The venv is one environment with two bodies, not two environments that happen
to agree: an isolated interpreter plus a pinned package set plus a way to run
the same analysis and get the same answer. The browser body is the vendored
Pyodide runtime with its wheels (`vendor/pyodide/`, same origin, hash-pinned
by `tools/vendor-pyodide.mjs`). The desktop body is `python/.venv`
(gitignored). One pins file drives both, generated from the release lock —
never hand-edited — so "works in the venv" means the same thing on either
host, and `node tools/venv.mjs --check` certifies both bodies in one run., everything encrypted

The rule first: a Python process never decides where bytes rest. In the
browser it runs inside Pyodide with a memory-only filesystem; the only
writes that survive a reload go through the pharos encrypted store
(`lib/browser-store.mjs`, AES-256-GCM, device key or passphrase). On the
desktop the same analysis runs in the venv below and its outputs are woven
as entries (with `of` pointing at the inputs) instead of files. A `.csv`,
`.png` or `.pkl` on a bare disk is a refusal of the design, not an output.

## The two hosts

| | browser | desktop |
|---|---|---|
| runtime | vendored Pyodide (`vendor/pyodide/`, same origin, `tools/vendor-pyodide.mjs`) | `python/.venv` (this folder, gitignored) |
| packages | micropip + same-origin findlinks (`/vendor/pyodide/packages/`) | `pip install -r python/requirements.txt` |
| versions | pyodide-lock.json (`vendor/pyodide/pyodide-lock.json`) | generated from the same lock: identical `==` pins |
| entry point | `ui/workbench.html` (loads `python/analyze.py` as text and runs it) | `python/.venv/bin/python python/analyze.py < view.jsonl` |

No `venv` exists in the browser and none is needed there: micropip plus the
vendored wheel directory is the browser's equivalent, pinned to the same
versions by construction (the requirements file is generated, never typed).

## Desktop setup

```
python3.12 -m venv python/.venv          # or: node tools/venv.mjs --init
python/.venv/bin/pip install -r python/requirements.txt
node tools/venv.mjs --check              # versions match the pins, no network
```

`tools/venv.mjs --init` does the same thing and refuses a non-3.12
interpreter (the pins target cp312, matching the Pyodide build). `--check`
needs no network and fails on any missing or drifted package.

## Parity

`python/analyze.py` is the contract both hosts execute: folded JSONL on
stdin (as `ui/serve.mjs /api/export.jsonl` emits), one JSON verdict on
stdout — sorted keys, no clocks, no randomness. Byte-identical inputs give
byte-identical outputs on either host; the workbench page runs this exact
file (fetched same-origin), and the desktop runs it from disk.
