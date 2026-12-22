"""Profile a private compiler copy. Supply its parent and binary name."""
import sys,json,subprocess
from pathlib import Path
from scale_probe import source,run
w=Path(sys.argv[1]).resolve()
version=sys.argv[2]
src=w/'compiler/src'
def after(f,p,extra):
    f=src/f
    s=f.read_text()
    assert s.count(p)==1,p
    f.write_text(s.replace(p,p+extra))
with (src/'check.rs').open('a') as f:
    f.write('''
thread_local! {
    static STAT: Cell<[usize; 5]> = const { Cell::new([0; 5]) };
}
fn count(i:usize,n:usize) {
    let mut s=STAT.get();
    if i==2 { s[i]=s[i].max(n); } else { s[i]+=n; }
    STAT.set(s);
}
''')
after('check.rs','self.run_inner(p);',' eprintln!("stats {:?}", STAT.take());')
after('check/held.rs','let v = self.held_uncached(parts, busy);',' count(0,1);')
after('check/held.rs','memo.borrow_mut().insert(key, (v.clone(), cut, height));',' count(1,1); count(2,memo.borrow().len());')
if version=='final':
    after('check/held.rs','let mut root = Prefix::new(start, &graph, &busy.busy);',' count(3,1);')
    after('check/held.rs','fn new(id: SId, graph: &Lists, path: &FxHashSet<SId>) -> Self {',' count(4,1);')
subprocess.run(['cargo','build','--release','--locked','--offline','--bin','rxc','-j4'],cwd=w/'compiler',check=True)
for degree in [2,3]:
    for n in ([6,9,12,15,18,24,30,60] if version=='final' else [6,9,12,15,18] if degree==2 else [6,9,12]):
        p=w/'profile.rx'
        p.write_text(source(n,degree))
        cmd=['check','--json',p]
        rc,out,err=run([w/'compiler/target/release/rxc',*cmd],12,512)
        base=run([w/version,*cmd],12,512)
        assert rc==base[0]==1 and out==base[1],err[:500]
        rows=[json.loads(l[6:]) for l in err.splitlines() if l.startswith(b'stats ')]
        print(json.dumps(dict(version=version,degree=degree,n=n,walks=rows)),flush=True)
