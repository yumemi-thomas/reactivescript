"""Paired CLI and reference measurements. See README for units and limits."""
from pathlib import Path
import os, sys, json, statistics, tempfile
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'recursive-shared-list-2026-12-20'))
from measure import ring, inputs, digest, trial

def pairs(n):
    # No recursive mutation graph. A repeated two-call block alternates
    # actuals, and one actual is repeated within each first call.
    rows = ['type Q = { push: (x: number) => number }']
    for i in range(n):
        call = f'f{i-1}(k, a, b)'
        body = f'{call} + {call}' if i else 'k(a, a) + k(b, a)'
        rows.append(f'fn f{i}(k: (a: Q, b: Q) => number, a: Q, b: Q): number => {body}')
    rows += ['fn change(a: Q, b: Q): number => a.push(1)',
             'export default component App() {', ' source rows := [1,2]', ' source result := 0',
             f' <button onClick={{() => {{ result := f{n-1}(change, [...rows], rows) }}}}>{{result}}</button>', '}']
    return '\n'.join(rows) + '\n'

def cases():
    yield from inputs()
    yield 'copy11', ring(11, copy=True)
    for n in [12, 13, 14, 15, 20, 24, 32]:
        yield f'source{n}', ring(n)
    for n in [3,5,7,9,10,11,12]:
        yield f'pairs{n}', pairs(n)

def main():
    mode, before, after = sys.argv[1:]
    paths = [Path(s).resolve() for s in [before, after]]
    assert mode in ['rust','ref']
    print(json.dumps(dict(mode=mode, hashes=[digest(p if mode == 'rust' else p / 'value.ts') for p in paths],
                          metrics=['M','cpuMs','wallMs','rssMiB'])))
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        runner = tmp / 'check.mjs'
        runner.write_text("""
import { readFileSync } from 'node:fs'
const { checkModules } = await import(process.argv[2] + '/check.ts')
const { loadModules } = await import(process.argv[2] + '/modules.ts')
const main = readFileSync(process.argv[3], 'utf8')
const result = checkModules(loadModules('main.rx', name => name === 'main.rx' ? main : undefined), false)
console.log(JSON.stringify({diagnostics:result.diags}))
""")
        for i,(name,source) in enumerate(cases()):
            if mode == 'ref' and name not in ['source5','source9','source11','source12','source16','pairs5','pairs9','pairs10']:
                continue
            path = tmp / 'main.rx'
            if isinstance(source,str): path.write_text(source)
            else: path = source
            row = dict(case=name,sha=digest(path),load=os.getloadavg(),samples=[[],[]])
            expected = None
            for k in range(3 if mode == 'ref' else 5):
                for j in [(i+k)%2, (i+k+1)%2]:
                    cmd = [paths[j], 'check', '--json', path] if mode == 'rust' else ['node','--max-old-space-size=768',runner,paths[j],path]
                    result, sample = trial(cmd)
                    if expected is None: expected = result
                    assert expected == result, (name, expected, result)
                    row['samples'][j].append(sample)
            ds = json.loads(expected[1])['diagnostics']
            row['codes'] = [diag['code'] for diag in ds]
            row['lines'] = [diag.get('line') for diag in ds]
            row['medians'] = [[statistics.median(col) for col in zip(*side)] for side in row['samples']]
            print(json.dumps(row), flush=True)

if __name__ == '__main__': main()
