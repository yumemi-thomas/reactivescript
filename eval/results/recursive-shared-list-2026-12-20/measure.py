"""Run paired fresh CLI checks on macOS. See README.md for the phase mode."""
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import signal
import statistics
import subprocess
import sys
import tempfile
import time


def ring(n, copy=False, branches=2, order="normal", scalar=False):
    group = []
    for i in range(n):
        call = f"f{(i+1)%n}(n - 1" + ("" if scalar else ", xs") + ")"
        base = "xs.push(1)" if not scalar and i == 0 else "0"
        params = "n: number" if scalar else "n: number, xs: Q"
        group.append(f"fn f{i}({params}): number => n <= 0 ? {base} : " + " + ".join([call] * branches))
    arg = "" if scalar else ", " + ("[...rows]" if copy else "rows")
    app = """export default component App() {
 source rows := [1, 2]
 source result := 0
 <button onClick={() => { result := f0(3""" + arg + """) }}>{result}</button>
}"""
    if order == "reverse":
        group.reverse()
    if order == "shuffle":
        group = group[1::2] + group[::2]
    group.insert(0 if order == "first" else n, app)
    if not scalar:
        group.insert(0, "type Q = { push: (x: number) => number }")
    return "\n".join(group) + "\n"


def inputs():
    # Bound the expensive baseline. Above 11, measure an existing depth cut
    # as a control, separately from the accepted/mutation series.
    for n in [3, 5, 7, 8, 9, 10, 11, 16]:
        yield f"source{n}", ring(n)
        if n in (5, 9, 10):
            yield f"copy{n}", ring(n, copy=True)
    for order in ["reverse", "first", "shuffle"]:
        yield order, ring(5, order=order)
    yield "single", ring(5, branches=1)
    yield "triple", ring(5, branches=3)
    yield "scalar", ring(5, scalar=True)
    for name in ["kobalte/src/selection", "kobalte/src/collection", "solid-primitives/src/props",
                 "solid-primitives/src/spring", "solid-primitives/src/storage", "solid-primitives/src/i18n"]:
        path = Path("ports", name + ".rx")
        yield path.stem, path.resolve()


def cpu():
    r = resource.getrusage(resource.RUSAGE_CHILDREN)
    return r.ru_utime + r.ru_stime


def run(cmd):
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL,
                          start_new_session=True) as p:
        try:
            out, err = p.communicate(timeout=60)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            raise
    assert p.returncode in (0, 1), (cmd, p.returncode, err[-300:])
    return (p.returncode, out), err.decode()


def trial(cmd):
    result, err = run(["/usr/bin/time", "-l", *cmd])
    instructions = int(re.search(r"(\d+)\s+instructions retired", err)[1])
    rss = int(re.search(r"(\d+)\s+maximum resident set size", err)[1])
    start, t = cpu(), time.monotonic()
    repeated, _ = run(cmd)
    wall, used = time.monotonic() - t, cpu() - start
    assert repeated == result
    return result, [round(x, 3) for x in (instructions / 1e6, used * 1000, wall * 1000, rss / 1048576)]


def phases(cmd):
    result, log = run(cmd)
    samples = []
    for line in log.splitlines():
        if line.startswith("P\t"):
            _, name, cost = line.split("\t")
            samples.append([name, round(int(cost) / 1e6, 3)])
        if line.startswith("counts "):
            samples[-1].extend(json.loads(line[7:]))
    assert samples and all(len(row) == 6 for row in samples)
    return result, samples


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    mode, before, after, *filters = sys.argv[1:]
    assert mode in ("cost", "phases") and sys.platform == "darwin"
    binaries = [Path(x).resolve() for x in (before, after)]
    metrics = (["phase", "M", "transfers", "computes", "partialHits", "confirmations"]
               if mode == "phases" else ["M", "cpuMs", "wallMs", "rssMiB"])
    print(json.dumps(dict(binaries=list(map(digest, binaries)), metrics=metrics)), flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        extra = [(f, Path(f).resolve()) for f in filters if f.endswith(".rx")]
        for i, (name, source) in enumerate([*inputs(), *extra]):
            if filters and name not in filters:
                continue
            path = Path(tmp, "main.rx")
            if isinstance(source, str):
                path.write_text(source)
            else:
                path = source
            rounds = 1 if mode == "phases" or name.endswith(("10", "11")) else 3 if name.endswith(("8", "9")) else 5
            if name.endswith(".rx"):
                rounds = 11
            row = dict(case=name, sha=digest(path), load=os.getloadavg(), samples=[[], []])
            expected = None
            for k in range(rounds):
                for j in [(i+k) % 2, (i+k+1) % 2]:
                    fn = phases if mode == "phases" else trial
                    result, sample = fn([binaries[j], "check", "--json", path])
                    if expected is None:
                        expected = result
                    assert result == expected, (name, result, expected)
                    row["samples"][j].append(sample)
            row["codes"] = [d["code"] for d in json.loads(expected[1])["diagnostics"]]
            if mode == "cost":
                row["medians"] = [[statistics.median(col) for col in zip(*side)] for side in row["samples"]]
            print(json.dumps(row), flush=True)


if __name__ == "__main__":
    main()
