"""Instrument a disposable copy only. Run from the checkout root."""
from pathlib import Path
import os, sys, subprocess, shutil, tempfile, json
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "recursive-shared-list-2026-12-20"))
from measure import ring, run, digest
from scale import pairs

def trace(src):
    def change(file, anchor, code):
        path = src / file
        text = path.read_text()
        assert text.count(anchor) == 1, anchor
        path.write_text(text.replace(anchor, anchor + code))
    with (src / 'lib.rs').open('a') as f:
        f.write("""
thread_local! { pub static WORK: std::cell::Cell<[usize;7]> = const { std::cell::Cell::new([0;7]) }; }
pub fn tick(i:usize) { let mut w=WORK.get(); w[i]+=1; WORK.set(w); }
pub fn sizes(n:usize, k:usize) { let mut w=WORK.get(); w[4]=w[4].max(n); w[5]=w[5].max(k); WORK.set(w); }
""")
    new = 'struct DeferredRuns' in (src / 'value.rs').read_text()
    change('check.rs','            self.run_inner(p);','\n            eprintln!("counts {:?}",crate::WORK.replace([0;7]));')
    change('check/mutations.rs','fn frame_transfer(&self, key: FrameKey) -> Vec<At> {',' crate::tick(0);')
    change('check/confine.rs','fn tainted(&mut self, s: SId, k: Taint) -> Option<SId> {',' crate::tick(6);')
    change('check/types.rs','-> (Rc<Value>, DeferredRuns, usize) {',' crate::tick(1);')
    change('value.rs', 'let mut call = |target: &mut Self, args: &mut Actuals| {',' crate::tick(2);')
    change('value.rs', 'for (target, actual, usage) in runs {',' crate::tick(3);')
    change('check/types.rs','result.runs.append_all(runs);',' crate::sizes(result.runs.len(), result.runs.' + ('period().' if new else '') + 'len());')

def build(source, tmp, target):
    tmp.mkdir()
    for name in ['Cargo.toml','Cargo.lock','build.rs','build-lib.mjs']:
        shutil.copyfile(source / name, tmp / name)
    shutil.copytree(source / 'src', tmp / 'src')
    trace(tmp / 'src')
    subprocess.run(['cargo','build','--offline','--locked','--release','--bin','rxc'],cwd=tmp,
                   env=dict(os.environ, CARGO_TARGET_DIR=str(target)),check=True)
    return shutil.copy2(target / 'release/rxc', tmp / 'rxc')

def report(bins,tmp):
    print(json.dumps(dict(binaries=list(map(digest,bins)),metrics=['transfers','computes','visitedCalls','invokedRuns','maxLogical','maxStored','tainted'])))
    cases = [('ring', n, ring(n)) for n in [3,5,7,9,10,11,12,13,16,20,24,32]]
    cases += [('pairs', n, pairs(n)) for n in [3,5,7,9,10,11,12]]
    for name,n,src in cases:
        path = tmp / 'main.rx'
        path.write_text(src)
        samples = []
        expected = None
        for b in bins:
            output, log = run([b,'check','--json',path])
            if expected is None: expected = output
            assert output == expected
            samples.append([json.loads(l[7:]) for l in log.splitlines() if l.startswith('counts ')])
        assert all(samples)
        print(json.dumps(dict(case=name, n=n, samples=samples)))

if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as temp:
        tmp = Path(temp)
        bins = [build(Path(s), tmp / str(i), tmp / 'target') for i,s in enumerate(sys.argv[1:3])]
        report(bins, tmp)
        if len(sys.argv) > 3:
            with open(sys.argv[5], 'w') as f:
                subprocess.run([sys.executable, '-B', Path(__file__).with_name('recursive.py'),
                                *sys.argv[3:5], *bins], stdout=f, check=True)
