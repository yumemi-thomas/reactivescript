"""Single-table maxima and answer projections for the remaining stress cases.
Run after probe.py. Only changes a private copy of the counted sources.
"""
from pathlib import Path
from collections import Counter
import json, os, shutil, subprocess, sys
w = Path(sys.argv[1]).resolve()
source = w/"work/probe-final"
dest = w/"work/probe-contexts"
assert source.is_dir() and not dest.exists()
shutil.copytree(source,dest)
src = dest/"src"
def add(file, a, b):
    p=src/file
    text=p.read_text()
    assert text.count(a)==1,a
    p.write_text(text.replace(a,a+b))
with (src/"check.rs").open("a") as f:
    f.write("""
thread_local! {
    static HELD_ANSWERS: RefCell<FxHashSet<(SId, String, bool, usize)>> = Default::default();
    static PARTIAL_ANSWERS: RefCell<FxHashSet<((usize,usize), Vec<At>, usize)>> = Default::default();
    static TABLES: Cell<[(usize,usize);3]> = Default::default();
}
fn table_size(i: usize, n: usize) {
    let mut sizes=TABLES.get();
    sizes[i].0 += usize::from(n==1);
    sizes[i].1 = sizes[i].1.max(n);
    TABLES.set(sizes);
}
""")
add("check.rs","self.run_inner(p);",''' eprintln!("tables {:?} {:?}", TABLES.take(),[HELD_ANSWERS.take().len(), PARTIAL_ANSWERS.take().len()]);''')
add("check/held.rs","let cut = busy.cycles != cycles;",''' HELD_ANSWERS.with_borrow_mut(|m| m.insert((s,format!("{v:?}"),cut,height)));''')
add("check/held.rs","memo.borrow_mut().insert(key, (v.clone(), cut, height));"," table_size(0, memo.borrow().len());")
add("check/mutations.rs","rows.insert(key, out.clone());"," table_size(1,rows.len());")
add("check/mutations.rs","frames.partial.borrow_mut().insert(id, (result.clone(), height));"," table_size(2,frames.partial.borrow().len()); PARTIAL_ANSWERS.with_borrow_mut(|m| m.insert((key,result.clone(),height)));")
target = w/"work"/"target"
for file in ["main.rs","lib.rs"]: (src/file).touch()
subprocess.run(["cargo","build","--offline","-j","4","--release","--locked","--bin","rxc"],cwd=dest,
               env={**os.environ,"CARGO_TARGET_DIR":str(target)},check=True)
sys.path.insert(0,sys.argv[2])
from cases import dense, separate
from measure import run
import ast
def inspect(name,text):
    p=w/"context.rx"
    p.write_text(text)
    args=["check","--json",p]
    expected,_=run([w/"final",*args])
    got,trace=run([target/"release/rxc",*args])
    assert expected==got
    r=[x.removeprefix("tables ") for x in trace.splitlines() if x.startswith("tables ")][-1]
    tables, answers = ast.literal_eval(r.replace("] [","], ["))
    print(json.dumps(dict(name=name,tables=tables,answers=answers)),flush=True)
for n in [5,7,9,11,13,15]:
    inspect("fork"+str(n),dense(n))
    if n<=9: inspect("indirect"+str(n),dense(n,"fallback"))
    for degree in [1,2,3]: inspect(f"held{degree}-{n}",separate(n,degree))
