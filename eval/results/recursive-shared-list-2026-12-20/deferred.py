"""Measure the remaining expansion of deferred calls in a scratch compiler."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
import tempfile

from measure import digest, ring, run


def count(src):
    file = src / "check/types.rs"
    code = file.read_text()
    marker = "        result\n    }"
    assert code.count(marker) == 1
    code = code.replace(marker, """
        crate::RUNS.set(crate::RUNS.get().max(result.runs.len()));
        result
    }""")
    file.write_text(code)
    with (src / "lib.rs").open("a") as out:
        out.write("\nthread_local! { pub static RUNS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }\n")
    file = src / "check.rs"
    code = file.read_text()
    marker = "            self.run_inner(p);"
    assert code.count(marker) == 1
    file.write_text(code.replace(marker, marker + '\n            eprintln!("max-runs {}", crate::RUNS.replace(0));'))


def report(binary, release, tmp):
    print(json.dumps(dict(release=digest(release), traced=digest(binary))))
    for n in [3, 5, 7, 8, 9, 10, 11, 12, 16]:
        path = tmp / "main.rx"
        path.write_text(ring(n))
        args = ["check", "--json", path]
        result, log = run([binary, *args])
        assert result == run([release, *args])[0]
        values = [int(l.split()[-1]) for l in log.splitlines() if l.startswith("max-runs ")]
        assert len(values) == 2
        print(json.dumps(dict(n=n, speculative=values[0], replay=values[1])))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder)
        for name in ["Cargo.toml", "Cargo.lock", "build.rs", "build-lib.mjs"]:
            shutil.copyfile(Path("compiler") / name, tmp / name)
        shutil.copytree("compiler/src", tmp / "src")
        count(tmp / "src")
        subprocess.run(["cargo", "build", "--release", "--locked", "--offline", "--bin", "rxc", "-j", "3"],
                       cwd=tmp, env=dict(os.environ, CARGO_TARGET_DIR=str(tmp / "target")), check=True)
        report(tmp / "target/release/rxc", Path(sys.argv[1]), tmp)
