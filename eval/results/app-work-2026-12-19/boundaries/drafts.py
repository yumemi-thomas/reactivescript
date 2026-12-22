"""Time declaration generation and a UI SDK check with one pinned compiler.
Run from the checkout, passing rxc and two language-server directories with
their dependencies installed. Every timed invocation starts a fresh process.
"""
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

SCRIPT = r"""
const { createHash } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")
const { ensureDeclarations } = require("@reactivescript/language-server/src/generate.js")
const inputs = process.argv[1] === "watch" ? new Set() : undefined
const files = ensureDeclarations(path.resolve("src/index.rx"), { inputs })
const hash = data => createHash("sha256").update(data).digest("hex")
const paths = inputs && [...inputs].map(f => path.relative(process.cwd(), f)).sort()
console.log(JSON.stringify({
  states: files.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {}),
  bytes: hash(JSON.stringify(files.map(r => [r.spec, hash(fs.readFileSync(r.file))]))),
  watched: paths?.length,
  paths: paths && hash(JSON.stringify(paths))
}))
"""

def sha(data):
    return hashlib.sha256(data).hexdigest()

def cpu():
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    return usage.ru_utime + usage.ru_stime

def once(mode, binary, base):
    env = dict(os.environ, RXC=str(binary), RX_GENERATE="1")
    if mode == "prepared":
        env["RX_GENERATE"] = "0"
    cmd = ([binary, "check", "--json", "src/index.rx"] if mode in ("check", "prepared")
           else ["node", "--input-type=commonjs", "-e", SCRIPT, "--", mode])
    start_cpu, start = cpu(), time.perf_counter()
    process = subprocess.run(cmd, cwd=base, env=env, capture_output=True, check=True, timeout=90)
    wall, work = time.perf_counter() - start, cpu() - start_cpu
    if cmd[0] == binary:
        result = {"check": sha(process.stdout)}
    else:
        result = json.loads(process.stdout)
        assert result["states"] == {"written" if mode == "cold" else "current": 59}, result
    return {"wallMs": round(1000 * wall, 2), "cpuMs": round(1000 * work, 2)}, result

def main(binary, old, current):
    roots = {"before": old, "current": current}
    sdk = Path("ports/ui-sdk").resolve()
    samples = {name: {} for name in roots}
    expected = {}
    with tempfile.TemporaryDirectory(prefix="rx-sdk-") as folder:
        base = Path(folder).resolve()
        for name in ("src", "package.json", "tsconfig.json", "rx-types"):
            source = sdk / name
            if source.exists():
                (shutil.copytree if source.is_dir() else shutil.copy)(source, base / name)
        modules = base / "node_modules"
        link = modules / "@reactivescript/language-server"
        link.parent.mkdir(parents=True)
        for source in (sdk / "node_modules").iterdir():
            if not source.name.startswith(".") and source.name != "@reactivescript":
                (modules / source.name).symlink_to(source)
        for i in range(int(os.environ.get("RX_DRAFT_RUNS", 5))):
            for name in list(roots)[::1 if i % 2 == 0 else -1]:
                link.unlink(missing_ok=True)
                link.symlink_to(roots[name])
                drafts = modules / ".rx-types"
                if drafts.is_dir():
                    shutil.rmtree(drafts)
                for mode in ("cold", "warm", "watch", "check", "prepared"):
                    sample, result = once(mode, binary, base)
                    assert result == expected.setdefault(mode, result), (mode, result, expected)
                    samples[name].setdefault(mode, []).append(sample)
                    print(i, name, mode, sample, file=sys.stderr, flush=True)
    assert expected["prepared"] == expected["check"]
    assert len({expected[m]["bytes"] for m in ("cold", "warm", "watch")}) == 1
    medians = {name: {mode: {unit: statistics.median(r[unit] for r in rows) for unit in rows[0]}
                      for mode, rows in modes.items()} for name, modes in samples.items()}
    sources = {k: {file: sha((r / "src" / file).read_bytes()) for file in ("generate.js", "rxc.js", "declare.js")}
               for k, r in roots.items()}
    print(json.dumps(dict(compiler=sha(binary.read_bytes()), sources=sources,
                          equality=expected, medians=medians, samples=samples), indent=2))

if __name__ == "__main__":
    main(*(Path(path).resolve() for path in sys.argv[1:]))
