#!/usr/bin/env python3
"""One analysis, two hosts: folded JSONL entries in, a JSON verdict out.

Reads canonical pharos entries (one JSON object per line, as ui/serve.mjs
/api/export.jsonl emits) from stdin, writes one JSON object to stdout.
Runs unchanged in Pyodide (micropip, same-origin findlinks) and in
python/.venv (pip, python/requirements.txt): pure pandas/numpy over plain
data, sorted keys, no clocks, no randomness, so identical inputs give
byte-identical outputs on either host.
"""
import hashlib
import json
import sys

TOOL = "pharos-analyze/1"


def main():
    lines = [ln for ln in sys.stdin.read().splitlines() if ln.strip()]
    entries = [json.loads(ln) for ln in lines]
    by_kind, by_cell, by_day = {}, {}, {}
    nums = []
    for e in entries:
        k = e.get("kind", "")
        by_kind[k] = by_kind.get(k, 0) + 1
        c = e.get("cell", "")
        by_cell[c] = by_cell.get(c, 0) + 1
        day = str(e.get("at", ""))[:10]
        by_day[day] = by_day.get(day, 0) + 1
        body = e.get("body")
        if isinstance(body, dict):
            for v in body.values():
                if isinstance(v, bool):
                    continue
                if isinstance(v, (int, float)):
                    nums.append(float(v))
    numeric = None
    if nums:
        import numpy as np

        a = np.asarray(nums, dtype=float)
        numeric = {
            "n": int(a.size),
            "min": float(np.min(a)),
            "max": float(np.max(a)),
            "mean": float(np.mean(a)),
        }
    kinds = None
    if entries:
        import pandas as pd

        s = pd.Series([e.get("kind", "") for e in entries])
        kinds = {k: int(v) for k, v in sorted(s.value_counts().items())}
    canon = sorted(
        json.dumps(e.get("body"), sort_keys=True, separators=(",", ":"))
        for e in entries
    )
    out = {
        "entries": len(entries),
        "by_kind": dict(sorted(by_kind.items())),
        "by_cell": dict(sorted(by_cell.items())),
        "by_day": dict(sorted(by_day.items())),
        "kinds_pandas": kinds,
        "numeric": numeric,
        "bodies_sha256": hashlib.sha256("\n".join(canon).encode()).hexdigest(),
        "tool": TOOL,
    }
    sys.stdout.write(json.dumps(out, sort_keys=True, indent=2) + "\n")


if __name__ == "__main__":
    main()
