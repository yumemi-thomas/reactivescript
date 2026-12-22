"""Build temporary copies with instruction counters at checker phase boundaries.

Run from the checkout root on macOS. Each pair is a compiler directory and
the corresponding unmodified rxc. Supply After alone or Before and After.
"""
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
import json
import os
import shutil
import subprocess
import sys

PROBE = r"""
pub fn phase(label: &str) {
    use std::cell::Cell;
    thread_local! { static LAST: Cell<u64> = const { Cell::new(0) }; }
    fn instructions() -> u64 {
        // macOS rusage_info_v4, ri_instructions. The buffer is larger than v4.
        let mut data = [0u64; 64];
        unsafe {
            extern "C" { fn proc_pid_rusage(pid: i32, flavor: i32, data: *mut u64) -> i32; }
            assert_eq!(proc_pid_rusage(std::process::id() as i32, 4, data.as_mut_ptr()), 0);
        }
        data[31]
    }
    let cost = instructions() - LAST.get();
    eprintln!("P\t{label}\t{cost}");
    LAST.set(instructions());
}
"""

# End of each bucket. The snapshots and call rows are summed in the report.
ENDS = {
    "init": "self.held.read_types(shapes::TypeScope::module(&p.decls, &self.opts));",
    "walk": "self.block(&p.decls, &p.view, root, Ctx::reactive());",
    "held": "self.collect_held(p, root);",
    "sinks": "self.renders_sinks();",
    "frames": "self.frame_fixpoint();",
    "writes": "self.lost_updates();",
    "rows": "self.resolve_fn_contexts();",
    "resolve": "self.resolve_calls();",
    "drops": "self.resolve_drops();",
    "retained": "self.retained();",
    "tree": "self.resolve_tree();",
    "end": "self.controlled_check();",
    "sig": "let sig = c.signature(p);",
    "model": "let model = c.build_model(&file);",
    "peeks": "let peeks = c.peek_facts(p);",
}

def replace(text, marker, replacement):
    assert text.count(marker) == 1, marker
    return text.replace(marker, replacement)

def instrument(src):
    lib = src / "lib.rs"
    lib.write_text(lib.read_text() + PROBE)
    main = src / "main.rs"
    text = main.read_text()
    cmd = '"check" | "model" => {'
    text = replace(text, cmd, cmd + ' reactivescript::phase("start");')
    for key, marker in (("load", "package_trust.extend(set.package_trust.iter().cloned());"),
                        ("finish", "// MO-8l: permissive checking")):
        text = replace(text, marker, f'reactivescript::phase("{key}"); ' + marker)
    main.write_text(text)

    check = src / "check.rs"
    text = check.read_text()
    entry = 'let file = opts.file.clone().unwrap_or_else(|| "main.rx".into());'
    text = replace(text, entry, entry + """ crate::phase(&format!("@{}", file.rsplit('/').next().unwrap()));""")
    values = "c.checked(p, |c| (c.signature(p), c.build_model(&file), c.peek_facts(p)))"
    if values in text:
        parts = " ".join(ENDS[k] for k in ("sig", "model", "peeks"))
        text = replace(text, values, "c.checked(p, |c| { " + parts + " (sig, model, peeks) })")
    snapshots = "self.isolated(|c| c.check_snapshots());"
    if snapshots not in text:
        snapshots = "self.check_snapshots();"
    writes = ENDS["writes"]
    text = replace(text, writes, 'crate::phase("later"); ' + writes)
    for key, marker in {**ENDS, "snapshots": snapshots}.items():
        text = replace(text, marker, marker + f' crate::phase("{key}");')
    check.write_text(text)

def read(log):
    groups = defaultdict(dict)
    name = "process"
    for line in log.decode().splitlines():
        if not line.startswith("P\t"):
            continue
        _, key, count = line.split("\t")
        if key.startswith("@"):
            name, key = key[1:], "open"
        if key == "finish":
            name = "process"
        assert key not in groups[name], (name, key)
        groups[name][key] = int(count)
    assert set(groups["process"]) == {"start", "load", "finish"}
    return groups

def measure(release, binary, path):
    cmd = ["check", "--json", "ports/" + path + ".rx"]
    expected = subprocess.check_output([release, *cmd])
    samples = []
    for _ in range(3):
        run = subprocess.run([binary, *cmd], check=True, capture_output=True)
        assert run.stdout == expected, path
        samples.append(read(run.stderr))
    return {name: {k: median(s[name][k] for s in samples) for k in values}
            for name, values in samples[0].items()}

def profile(folder, release, out, target, instrument=instrument, measure=measure):
    for name in ("Cargo.toml", "Cargo.lock", "build.rs", "build-lib.mjs"):
        shutil.copyfile(folder / name, out / name)
    shutil.copytree(folder / "src", out / "src")
    instrument(out / "src")
    subprocess.run(["cargo", "build", "--release", "--offline", "--locked", "--bin", "rxc"],
                   cwd=out, env=dict(os.environ, CARGO_TARGET_DIR=str(target)), check=True)
    binary = target / "release" / "rxc"
    paths = ["kobalte/src/selection", "solid-primitives/src/props", "solid-primitives/src/spring", "kobalte/src/index"]
    return {"release": sha256(release.read_bytes()).hexdigest(),
            "instrumented": sha256(binary.read_bytes()).hexdigest(),
            "medians": {Path(path).name: measure(release, binary, path) for path in paths}}

def run(instrument, measure):
    assert sys.platform == "darwin" and len(sys.argv) in (3, 5)
    args = [Path(p).resolve() for p in sys.argv[1:]]
    result = {}
    with TemporaryDirectory(prefix="rx-phases-") as tmp:
        for label, src, release in zip(("before", "after")[-len(args)//2:], args[::2], args[1::2]):
            out = Path(tmp, label)
            out.mkdir()
            result[label] = profile(src, release, out, Path(tmp, "target"), instrument, measure)
    print(json.dumps(result, indent=2))

if __name__ == "__main__":
    run(instrument, measure)
