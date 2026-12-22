"""Build each paired mutation in a private tree. Start from the guard snapshot."""
import json, os, shutil, sys, tempfile
from pathlib import Path
from bounded import run

root,work=map(lambda x:Path(x).resolve(),sys.argv[1:3])
target=work/'target'
os.environ.update(CARGO_TARGET_DIR=str(target),CARGO_BUILD_JOBS='4')
edits=json.loads(Path(__file__).with_name('mutants.json').read_text())
for name,changes in edits.items():
    if len(sys.argv)>3 and name.split('-')[0] not in sys.argv[3:]: continue
    with tempfile.TemporaryDirectory(dir=work) as temp:
        d=Path(temp)
        for area,files in [('compiler',['src','Cargo.toml','Cargo.lock','build.rs','build-lib.mjs']),('ref',['src','compile','package.json'])]:
            (d/area).mkdir()
            for x in files:
                src=root/area/x
                (shutil.copytree if src.is_dir() else shutil.copy)(src,d/area/x)
            (d/area/'node_modules').symlink_to(Path.cwd()/area/'node_modules')
        (d/'tooling').symlink_to(Path.cwd()/'tooling')
        (d/'compiler/test').mkdir()
        for x in ['safety.mjs','callbacks.mjs']: shutil.copy(Path('compiler/test')/x,d/'compiler/test'/x)
        for path,old,new in changes:
            f=d/path
            s=f.read_text()
            assert s.count(old)==1,(name,path,old)
            f.write_text(s.replace(old,new))
        rc,out,err=run(['cargo','build','--offline','--locked','--release','--bin','rxc','--manifest-path',d/'compiler/Cargo.toml'],300,4096)
        assert rc==0,err[-1500:]
        (d/'compiler/target').symlink_to(target)
        rc,out,err=run(['node',d/'compiler/test/safety.mjs'],180,2200)
        lines=(out+err).decode().splitlines()
        result=next((l for l in lines if 'AssertionError [ERR_ASSERTION]' in l or l.startswith('✓')),None)
        assert result,lines[-20:]
        print(json.dumps(dict(mutant=name,rc=rc,result=result[:200])),flush=True)
