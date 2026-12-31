"""Run Pocketwright through the real GBEmulatorShootout loop.

Upstream's own Emulator.run(), Test.checkResult() and test lists are used
unmodified: 0.1 s wall-clock polling and wall-clock deadlines. Only the
adapter below is ours. tools/shootout-run.ts counts emulated frames, so it
cannot see an emulator that is too slow; this can.

  python tools/shootout/upstream/run.py --shootout <checkout> \
      [--test substring] [--jobs N] [--out results.json]

Needs bun, plus the packages in upstream's requirements-core.txt (off
Windows, pyautogui is not needed). Keep --jobs well below the core count.
"""
import argparse
import json
import os
import queue
import subprocess
import sys
import threading
import time
import types
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
FRAME_BYTES = 160 * 144 * 3

parser = argparse.ArgumentParser()
parser.add_argument("--shootout", required=True)
parser.add_argument("--test", action="append")
parser.add_argument("--jobs", type=int, default=1)
parser.add_argument("--out")
args = parser.parse_args()
out = os.path.abspath(args.out) if args.out else None

os.chdir(args.shootout)
sys.path.insert(0, os.getcwd())
if sys.platform != "win32":
    # util.py imports pyautogui for desktop screenshots, which we never take.
    sys.modules["pyautogui"] = types.ModuleType("pyautogui")

import PIL.Image  # noqa: E402
import main as shootout  # noqa: E402
from emulator import Emulator  # noqa: E402
from test import PCM  # noqa: E402


class Pocketwright(Emulator):
    """One instance per test: it holds that test's process."""

    def __init__(self):
        super().__init__("Pocketwright", "https://github.com/jeremychan/pocketwright",
                         startup_time=1.0, features={PCM})

    def startProcess(self, rom, *, model, required_features):
        self.p = subprocess.Popen(
            ["bun", os.path.join(HERE, "bridge.ts"), os.path.abspath(rom), model],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.ready = threading.Event()
        self.frames = queue.Queue()
        threading.Thread(target=self._read, args=(self.p,), daemon=True).start()
        return self.p

    def _read(self, p):
        if p.stdout.read(1) == b"R":
            self.ready.set()
        while True:
            data = p.stdout.read(FRAME_BYTES)
            if len(data) < FRAME_BYTES:
                return
            self.frames.put(data)

    def isWindowOpen(self):
        return self.ready.is_set()

    def getScreenshot(self):
        self.p.stdin.write(b"s")
        self.p.stdin.flush()
        return PIL.Image.frombytes("RGB", (160, 144), self.frames.get(timeout=10))

    def endProcess(self, p):
        p.terminate()
        p.wait()


def run(test):
    emulator = Pocketwright()
    try:
        r = emulator.run(test)
        return {"name": str(test), "model": test.model, "result": r.result,
                "seconds": round(r.runtime, 2), "limit": test.runtime + 6.0}
    except Exception as e:  # upstream records no row; we count it as an error
        if getattr(emulator, "p", None) and emulator.p.poll() is None:
            emulator.p.kill()
        return {"name": str(test), "model": test.model, "result": "ERROR", "error": repr(e)}


tests = [t for t in shootout.tests if not args.test or any(s in str(t) for s in args.test)]
started = time.monotonic()
with ThreadPoolExecutor(args.jobs) as pool:
    results = list(pool.map(run, tests))

counts = {k: sum(r["result"] == k for r in results) for k in ("PASS", "INFO", "FAIL", "ERROR")}
print("\nNot passed:")
for r in results:
    if r["result"] not in ("PASS", "INFO"):
        print("  %s %s %s" % (r["result"], r["name"], r.get("error", "")))
close = [r for r in results if r["result"] == "PASS" and r["seconds"] > r["limit"] - 1.5]
print("Passed within 1.5 s of the deadline: %s" % ([r["name"] for r in close] or "none"))
print("Headline %d/%d %s in %.0f s on %s" % (
    counts["PASS"] + counts["INFO"], len(results), counts, time.monotonic() - started, sys.platform))
if out:
    with open(out, "w") as f:
        json.dump({"platform": sys.platform, "counts": counts, "results": results}, f, indent=1)
sys.exit(1 if counts["ERROR"] else 0)
