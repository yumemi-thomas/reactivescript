"""Time the editor opening and repeating a module with many imports.

Run on macOS from the repo root, with two compilers of the same signature
version. The last binary builds each package once, outside measured calls.
    python3 barrels.py ./pre-opt/rxc ./current/rxc
"""
import json
from collections import defaultdict
from pathlib import Path
import os
import re
import subprocess
import sys
import tempfile
import time

from timing import BINS, M, digest, rpc, snapshot

def fixture(directory, count):
    dep = directory / "node_modules"
    pkg = dep / "@acme/forms"
    src = pkg / "src"
    src.mkdir(parents=True)
    for name in ("solid-js", "@solidjs", "seroval", "seroval-plugins", "tsrs"):
        base = "ref" if name == "tsrs" else "runtime"
        (dep / name).symlink_to((Path.cwd()/base/"node_modules"/name).resolve(), target_is_directory=True)
    (pkg/"package.json").write_bytes(Path("examples/packages/forms/package.json").read_bytes())
    names = [f"item{i}" for i in range(count)]
    listing = ", ".join(names)
    (src/"core.rx").write_text("".join(f"export fn {name}(x: number) => x + {i}\n" for i, name in enumerate(names)))
    (src/"index.rx").write_text('export { ' + listing + ' } from "./core.rx"\n')
    subprocess.run([BINS[-1],"build","--lib"],cwd=pkg,check=True,stdout=subprocess.DEVNULL)
    for mode, source in (("direct","./node_modules/@acme/forms/src/core.rx"), ("barrel","./node_modules/@acme/forms/src/index.rx"), ("installed","@acme/forms")):
        entry = directory / (mode + ".rx")
        entry.write_text('import { ' + listing + ' } from "'+source+'"\nexport default component App() { <p>{item0(2)}</p> }\n')
        yield mode, entry, names

def measure(binary, mode, entry, names):
    # Validate every forwarded location after stopping the request timer.
    def validate(report):
        found = {s["name"]:s["trace"] for s in report["symbols"] if s.get("imported")}
        assert found.keys() == set(names)
        lines = {}
        for i, name in enumerate(names):
            trace = found[name]
            assert len(trace) == (1 if mode == "direct" else 2)
            for pos, row in enumerate(trace):
                p = Path(row["file"])
                end = pos == len(trace)-1
                assert row["name"] == name
                assert p.name == ("core" if end else "index")+(".d.rx" if mode == "installed" else ".rx")
                if p not in lines: lines[p] = p.read_text().splitlines()
                text = lines[p][row["line"]-1]
                if mode == "installed": assert text.startswith("export pure fn " + name + "("), row
                elif end: assert row["line"] == i + 1 and text.startswith("export fn " + name + "("), row
                else: assert text[row["column"]:].startswith(name), row
    start = time.perf_counter_ns()
    with subprocess.Popen([binary, "serve"],stdin=subprocess.PIPE,stdout=subprocess.PIPE) as child:
        try:
            first = rpc(child, entry, {}, start, inspect=validate)
            again = rpc(child, entry, {}, inspect=validate)
            assert again["parsed"] == again["checked"] == 0
        finally:
            child.stdin.close()
        assert child.wait(timeout=60) == 0
    return first, again

out = dict(binaries=[digest(p.read_bytes()) for p in BINS], repeats=M, samples=[])
for n in map(int, os.getenv("RX_IMPORT_COUNTS","8 32 128 256").split()):
    with tempfile.TemporaryDirectory(prefix="rx-barrels-") as root:
        for mode, entry, names in fixture(Path(root).resolve(), n):
            samples = [defaultdict(list) for _ in BINS]
            for j in range(-1, M):
                for k in range(len(BINS)):
                    i = (k+j) % len(BINS)
                    a,b = measure(BINS[i], mode, entry, names)
                    if j >= 0:
                        samples[i]["open"].append(a)
                        samples[i]["repeat"].append(b)
            row = dict(count=n,mode=mode,median=[snapshot(b) for b in samples],raw=samples)
            print(n,mode,[round(x["repeat"]["instructions"]/1e6,2) for x in row["median"]],file=sys.stderr)
            out["samples"].append(row)
print(json.dumps(out,indent=2))
