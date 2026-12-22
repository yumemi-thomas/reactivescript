"""A recursive higher-order control. Never increase the ring after timeout."""
from pathlib import Path
import sys, json, tempfile, subprocess
from scale import trial, digest
from measure import run

def source(n,swap,actual):
    helpers = []
    for i in range(n):
        second = 'b, a' if swap and i == 0 else 'a, b'
        base = 'k(a, a)' if i == n-1 else '0'
        target = f'f{(i+1)%n}'
        export = 'export ' if i == 0 else ''
        helpers.append(f'{export}fn f{i}(n: number, k: (a: Q, b: Q) => number, a: Q, b: Q): number => n <= 0 ? {base} : {target}(n - 1, k, a, b) + {target}(n - 1, k, {second})')
    return '\n'.join(['type Q = { push: (x: number) => number }', *helpers,
        'fn change(a: { push: (x: number) => number }, b): number => a.push(1)',
        'export default component App() {', ' source rows := [1,2]', ' source result := 0',
        f' <button onClick={{() => {{ result := f0(3, change, {actual}) }}}}>{{result}}</button>', '}', ''])

if __name__ == '__main__':
    bins = list(map(Path, sys.argv[1:]))
    print(json.dumps(dict(binaries=list(map(digest,bins)))))
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'main.rx'
        for n in [2,3,4]:
            path.write_text(source(n,False,'rows, [...rows]'))
            expected = None
            samples = []
            for i,b in enumerate(bins):
                cmd = [b,'check','--json',path]
                try:
                    if i<2: result,sample=trial(cmd)
                    else:
                        result,log=run(cmd)
                        sample=[json.loads(line[7:]) for line in log.splitlines() if line.startswith('counts ')]
                    if expected is None: expected=result
                    assert expected == result
                    assert [x['code'] for x in json.loads(result[1])['diagnostics']]==['MUTATION_IN_PLACE']
                except subprocess.TimeoutExpired:
                    sample='timeout'
                samples.append(sample)
            print(json.dumps(dict(n=n,sha=digest(path),samples=samples)),flush=True)
            if 'timeout' in samples: break
