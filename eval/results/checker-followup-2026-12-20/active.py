"""Check each retained guard separately in each language on the final tree."""
from pathlib import Path
import sys,json,shutil,os,tempfile
from bounded import run
w=Path(sys.argv[1]).resolve()
e=Path(__file__).resolve().parent
root=Path.cwd()
edits=json.loads((e/'mutants.json').read_text())
del edits['m9-forward-save-at-zero'],edits['m13-eq-no-cut'],edits['m15-owned-selection-no-cut']
edits['m8-forward-save-despite-cuts']=[
 ('compiler/src/check/shapes.rs','if mark == via.cuts {','{'),
 ('ref/src/shapes.ts','if (mark === via.cuts) via.memo','via.memo')]
os.environ.update(CARGO_BUILD_JOBS='3',CARGO_PROFILE_DEV_DEBUG='0')
with tempfile.TemporaryDirectory(dir=w) as tmp:
    d=Path(tmp)
    for area,files in [('compiler',['src','build.rs','build-lib.mjs','Cargo.toml','Cargo.lock']),('ref',['src','compile','package.json'])]:
        (d/area).mkdir()
        for x in files:
            src=root/area/x
            (shutil.copytree if src.is_dir() else shutil.copy)(src,d/area/x)
        (d/area/'node_modules').symlink_to(root/area/'node_modules')
    (d/'tooling').symlink_to(root/'tooling')
    s=Path('compiler/test/safety.mjs').read_text()
    # Use the exact regression cases. Compare each language against
    # the unmodified native compiler, so one cannot hide the other.
    tests=s[s.index('const cases = [];'):s.index('for (const [target, warns]')]
    tests+=s[s.index('const typeConsumer ='):s.index('\n',s.index('const typeConsumer ='))]
    tests+=s[s.index('// Each sink starts a fresh search.'):s.index('// Declaration words start after')]
    tests+=s[s.index('  for (const n of [254, 255])'):s.index('// Only the exact literal projection')].rsplit('}',1)[0]
    tests='const lib = "export fn stashJs(x: any): void\\n";\n'+tests
    (d/'focus.mjs').write_text(tests+(e/'compare-guard.mjs').read_text())
    for name,changes in edits.items():
        for path,old,new in changes:
            f=d/path
            s=f.read_text()
            assert s.count(old)==1,(name,path,old)
            f.write_text(s.replace(old,new))
        rc,out,err=run(['cargo','build','--offline','--locked','--bin','rxc','--manifest-path',d/'compiler/Cargo.toml'],300,3600)
        assert not rc,err[-1200:]
        rc,out,err=run(['node',d/'focus.mjs',w/'final',d/'compiler/target/debug/rxc'],90,1500)
        assert not rc,err[-1200:]
        print(json.dumps(dict(name=name,**json.loads(out))),flush=True)
        for path in set(edit[0] for edit in changes): shutil.copy(root/path,d/path)
