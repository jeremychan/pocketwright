#!/usr/bin/env python3
"""Regenerate tools/shootout/tests.json from the local GBEmulatorShootout
reference checkout (tools/shootout-reference/, gitignored).

The reference test definitions live in Python modules that import GUI
helpers (pyautogui etc.) via util.py; stub those modules so the test
lists can be enumerated headlessly. Only metadata is emitted (name, rom
path, model, runtime, result image paths) -- no ROM or image data.
"""
import json
import os
import sys
import types

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
REF = os.path.join(ROOT, "tools", "shootout-reference")

for name in ("pyautogui", "requests", "tqdm"):
    stub = types.ModuleType(name)
    stub.__getattr__ = lambda attr: (lambda *a, **k: None)
    sys.modules[name] = stub

sys.path.insert(0, REF)
os.chdir(REF)

import testroms.acid  # noqa: E402
import testroms.ashiepaws  # noqa: E402
import testroms.ax6  # noqa: E402
import testroms.blargg  # noqa: E402
import testroms.cpp  # noqa: E402
import testroms.daid  # noqa: E402
import testroms.mealybug  # noqa: E402
import testroms.mooneye  # noqa: E402
import testroms.samesuite  # noqa: E402

SUITES = [
    ("acid", testroms.acid),
    ("blargg", testroms.blargg),
    ("daid", testroms.daid),
    ("ax6", testroms.ax6),
    ("mooneye", testroms.mooneye),
    ("samesuite", testroms.samesuite),
    ("ashiepaws", testroms.ashiepaws),
    ("cpp", testroms.cpp),
    ("mealybug", testroms.mealybug),
]


def rel(path):
    return os.path.relpath(os.path.abspath(os.path.join(REF, path)), ROOT)


out = []
for suite, mod in SUITES:
    for t in mod.all:
        out.append(
            {
                "suite": suite,
                "name": t.name,
                "rom": rel(t.rom),
                "model": t.model,
                "runtime": t.runtime,
                "pcm": "PCM" in t.required_features,
                "results": [rel(r.filename) for r in t.pass_result],
                "failResults": [rel(r.filename) for r in t.fail_result],
            }
        )

dest = os.path.join(ROOT, "tools", "shootout", "tests.json")
with open(dest, "w") as f:
    json.dump(out, f, indent=1)
    f.write("\n")
print(f"wrote {len(out)} tests to {dest}")
