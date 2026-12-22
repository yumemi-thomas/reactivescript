"""Instrument disposable copies only. Run at the checkout root with Python -B."""
from pathlib import Path
import shutil, subprocess, sys, os

analysis, work, compiler, label = sys.argv[1:]
analysis, work, compiler = map(lambda p: Path(p).resolve(), [analysis, work, compiler])
dest = work / "work" / ("probe-" + label)
dest.mkdir(parents=True)
for file in ["Cargo.toml", "Cargo.lock", "build.rs", "build-lib.mjs"]:
    shutil.copyfile(compiler/file, dest/file)
src = dest/"src"
shutil.copytree(compiler/"src", src)
# Keep the research snapshot's anchors and its scratch-only guard.
for script in ["instrument.py", "extra.py", "states.py"]:
    if script == "states.py" and label == "base":
        continue
    code = (analysis/script).read_text()
    if "Forwarding<" in (src/"check/shapes.rs").read_text():
        code = code.replace("via: &mut Vec<(From<\\'s>, String)>", "via: &mut Forwarding<\\'s>")
    (work/script).write_text(code)
    subprocess.run([sys.executable, "-B", work/script, src if script=="instrument.py" else dest], check=True)

if label == "final":
    for file in ["lib.rs", "check.rs"]:
        p = src/file
        p.write_text(p.read_text().replace("[usize;37]", "[usize;42]").replace("[0;37]", "[0;42]"))
    def tick(file, anchor, n):
        p = src/"check"/(file+".rs")
        code = p.read_text()
        assert code.count(anchor) == 1, anchor
        p.write_text(code.replace(anchor, anchor + f" crate::tick({n});"))
    tick("held", "if let Some((v, cut, h)) = memo.borrow().get(&key).cloned() {", 37)
    tick("mutations", "if let Some(row) = rows.get(&key) {", 38)
    tick("mutations", "if self.depth.level() + height <= INFER_LIMIT {", 39)
    tick("mutations", "pub(super) fn next_query(&self) {", 40)
    tick("sharing", "pub(super) fn freeze(&self, on: bool) {", 41)
for file in ["main.rs", "lib.rs"]:
    (src/file).touch()
target = work/"work"/"target"
subprocess.run(["cargo","build","-j","4","--locked","--offline","--release","--bin","rxc"],
               cwd=dest, env={**os.environ,"CARGO_TARGET_DIR":str(target)},check=True)
shutil.copy2(target/"release/rxc", work/(label+"Count"))
