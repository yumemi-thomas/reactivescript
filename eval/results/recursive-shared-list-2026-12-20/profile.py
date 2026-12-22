"""Build instrumented temporary compilers and run the phase comparison."""
from pathlib import Path
import os
import runpy
import shutil
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
helpers = runpy.run_path(str(here.parent / "app-work-2026-12-19/boundaries/phases.py"))


def instrument(src):
    # Read macOS proc_pid_rusage in scratch only. Reset all counters at each label.
    with (src / "lib.rs").open("a") as f:
        f.write(helpers["PROBE"] + """
thread_local!{pub static COUNTS: std::cell::Cell<[usize;4]> = const { std::cell::Cell::new([0;4]) };}
pub fn inc(i:usize){ let mut c=COUNTS.get(); c[i]+=1;COUNTS.set(c); }
pub fn report(label:&str){phase(label);eprintln!("counts {:?}",COUNTS.replace([0;4]));}
""")

    def change(name, text, new):
        path = src / name
        path.write_text(helpers["replace"](path.read_text(), text, new))

    frames = "check/mutations.rs"
    for i, (file, marker) in enumerate([
        (frames, "fn frame_transfer(&self, key: FrameKey) -> Vec<At> {"),
        ("check/types.rs", "-> (Rc<Value>, DeferredRuns, usize) {"),
        (frames, "if let Some((result, height)) = frames.partial.borrow().get(id) {"),
        ("check/depth.rs", "pub(super) fn confirm(&self) {"),
    ]):
        change(file, marker, marker + f" crate::inc({i});")
    change("check.rs", "            self.run_inner(p);", """
            crate::report(if self.sharing.replaying() {"replay"} else {"start"});
            self.run_inner(p);
            crate::report("after-walk");""")
    change(frames, "        self.check_recursive_depth();", """
        crate::report(if self.recheck() {"pre-committed"} else {"pre"});
        self.check_recursive_depth();
        crate::report(if self.recheck() {"depth-committed"} else {"depth"});""")
    change(frames, "                    self.value_of(f, site.env);", """
                    crate::report("dfs");
                    self.value_of(f, site.env);
                    crate::report("value_of");""")
    change("check.rs", "        self.frame_fixpoint();", '        self.frame_fixpoint(); crate::report("fixpoint");')


def build(source, out, target):
    out.mkdir()
    for name in ["Cargo.toml", "Cargo.lock", "build.rs", "build-lib.mjs"]:
        shutil.copyfile(source / name, out / name)
    shutil.copytree(source / "src", out / "src")
    instrument(out / "src")
    subprocess.run(["cargo", "build", "--release", "--locked", "--offline", "--bin", "rxc", "-j", "3"],
                   cwd=out, env=dict(os.environ, CARGO_TARGET_DIR=str(target)), check=True)
    return shutil.copy2(target / "release/rxc", out / "rxc")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        bins = [build(Path(source), tmp / side, tmp / "target")
                for side, source in zip(["before", "after"], sys.argv[1:3])]
        subprocess.run([sys.executable, here / "measure.py", "phases", *bins,
                        "source3", "source5", "source7", "source9", "source10", "source16",
                        "first", "single", "triple", "scalar"], check=True)
