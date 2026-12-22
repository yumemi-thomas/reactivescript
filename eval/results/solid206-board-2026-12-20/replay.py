"""Regrade round 19 in an isolated archive. See README.md for prerequisites."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, json, os, shutil, subprocess, tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
REV = '0e0934da7fa0977fa9e84d5820472a5109df9ae3'
ROUND = 'results/round19-board-v2-2026-12-19'
BASE = {'repaired':'board-rx-opus-6','repaired-h3':'board-rx-haiku-3',
        'cross-a':'fresh-a','ported-c':'fresh-c'}

def run(*args, **kw):
    subprocess.run(args, check=True, **kw)

def replay(tmp, output, workers, selected, controls):
    with open(tmp/'upstream.tar','wb') as f:
        run('git','archive',REV,cwd=ROOT,stdout=f)
    run('tar','-xf',tmp/'upstream.tar','-C',tmp)
    run('git','apply','--no-index',HERE/'upstream.patch',cwd=tmp)
    env = os.environ.copy()
    for key in ('RXC','RT_WEB','DEV_BUILD','CARGO_TARGET_DIR'):
        env.pop(key,None)
    run('cargo','build','--release','--locked','--bin','rxc',cwd=tmp/'compiler',env=env)
    harness = tmp/'eval'
    run('npm','ci','--ignore-scripts','--no-audit','--no-fund',cwd=harness)
    (tmp/'ref/node_modules').symlink_to(harness/'node_modules',target_is_directory=True)
    for name,base in BASE.items():
        path = tmp/name
        source = HERE/'authors'/base[-1]/'src' if base.startswith('fresh-') else harness/ROUND/'apps'/base
        shutil.copytree(source,path)
        shutil.copytree(HERE/'repairs'/name,path,dirs_exist_ok=True)
    def grade(pair):
        stack,name = pair
        cmd = ['node',HERE/'grade.mjs',stack,name]
        if name.startswith('fresh-'):
            cmd.append(HERE/'authors'/name[-1]/'src')
        elif name in BASE:
            cmd.append(tmp/name)
        local = env.copy()
        if stack == 'fork':
            local.update(RXC=str(ROOT/'compiler/target/release/rxc'),RT_WEB=str(ROOT/'ref/compile/rt-web.ts'))
        run(*cmd,cwd=harness,env=local)
        file = Path(stack)/(name+'.json')
        raw = (harness/'scores'/file).read_text()
        data = json.loads(raw)
        assert 'build' in data or 'defects' in data
        (output/stack).mkdir(parents=True,exist_ok=True)
        (output/file).write_text(raw.replace(str(tmp),'$DESKS').replace(str(ROOT),'$FORK'))
    jobs = []
    for name in (harness/ROUND/'order.txt').read_text().splitlines():
        if name.startswith('board-rx-'):
            jobs.extend([(s,name) for s in ('upstream','fork')])
        if name.startswith('board-react-'):
            jobs.append(('react',name))
    assert len(jobs)==36
    jobs += [(s,'reference') for s in ('upstream','fork','react')]
    jobs += [(s,'fresh-'+k) for s in ('upstream','fork') for k in 'ac'] + [('react','fresh-b')]
    jobs += [('fork','repaired'),('fork','repaired-h3'),('fork','cross-a'),('upstream','ported-c')]
    if selected:
        jobs = [pair for pair in jobs if '/'.join(pair) in selected]
        assert jobs, 'use names such as fork/board-rx-opus-4'
    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(grade,jobs))

    if controls:
        folder = output/'controls'
        folder.mkdir()
        local = dict(env,RXC=str(ROOT/'compiler/target/release/rxc'),RT_WEB=str(ROOT/'ref/compile/rt-web.ts'))
        for key in 'abc':
            with open(folder/('empty-'+key+'.json'),'w') as out:
                run('node',HERE/'empty.mjs',key,cwd=harness,env=local if key=='c' else env,stdout=out)
        for stack in ['upstream','fork']:
            for trial in ['1','2','3','11','other-runtime']:
                desk = harness/'work'/stack/('board-rx-opus-4' if trial=='11' else 'board-rx-opus-2')
                trialenv = (env if stack=='upstream' else local).copy()
                if trial=='other-runtime':
                    trialenv['RT_WEB']=str((ROOT if stack=='upstream' else tmp)/'ref/compile/rt-web.ts')
                outfile = folder/('repeat-'+stack+'-'+trial+'.json')
                mode = ['--from','11'] if trial=='11' else ['--from','19','--limit']
                run('node','harness/fuzz-board.mjs',desk,'--seeds','1','--r15',*mode,'--json',outfile,cwd=harness,env=trialenv)
                outfile.write_text(outfile.read_text().replace(str(tmp),'$DESKS').replace(str(ROOT),'$FORK'))

if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('output',type=Path,help='A new output directory')
    p.add_argument('--jobs',type=int,default=2)
    p.add_argument('--only',nargs='+')
    p.add_argument('--controls',action='store_true',help='Also rerun the empty-input checks and repeated seeds')
    args = p.parse_args()
    if args.controls and args.only:
        p.error('the controls use the complete replay desks')
    args.output.mkdir(parents=True)
    with tempfile.TemporaryDirectory(prefix='board206-') as d:
        replay(Path(d).resolve(),args.output.resolve(),args.jobs,args.only,args.controls)
