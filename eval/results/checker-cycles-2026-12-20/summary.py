"""Check the captured results and compute project costs. Run after repro.sh."""
from pathlib import Path
from collections import defaultdict
from statistics import mean, median
import gzip, json, sys
o=Path(sys.argv[1])
def read(name):
    return json.loads((o/(name+'.json')).read_text())
def rows(name):
    return [json.loads(x) for x in (o/(name+'.jsonl')).read_text().splitlines()]
def check_rows(data):
    groups=defaultdict(dict)
    for r in data:
        if 'stop' not in r: groups[r['case']][r['version']]=r
    matches=0
    for key,group in groups.items():
        assert all(r['diagnostics']==next(iter(group.values()))['diagnostics'] for r in group.values()),key
        for a,b in [('base','final'),('refBase','refFinal')]:
            if a in group and b in group:
                assert group[a]['sha']==group[b]['sha'],key
                matches+=1
    return matches
before=rows('before')
after=rows('after')
assert len(after)==60
assert {(r['case'],r['version']) for r in after}=={
    (kind+'-'+str(n),version)
    for kind in ['callback2','callback3','late2'] for version in ['final','refFinal']
    for n in [6,9,12,15,18,21,24,30,45,60]}
for row in after:
    n=int(row['case'].split('-')[1])
    assert row['diagnostics']==[['EFFECT_WRITES_OWN_SOURCE',2*n+3]]
edges=rows('edges')+rows('boundary')
assert all('stop' not in r for r in edges)
for r in edges:
    c=r['case']
    if c.startswith('depth'):
        n=int(c[5:])
        code='ANALYSIS_TOO_DEEP' if n>=127 else 'EFFECT_WRITES_OWN_SOURCE'
        assert r['diagnostics']==[[code,{125:253,126:255,127:255,128:130,129:259}[n]]]
    if c.startswith(('quiet','safe-keeper')): assert r['diagnostics']==[]
    if c.startswith('keeper'): assert r['diagnostics'][0][0]=='REGION_ESCAPE'
    if c.startswith(('two','inline','alias','early','field')): assert r['diagnostics'][0][0]=='EFFECT_WRITES_OWN_SOURCE'
assert len(edges)==80 and len(rows('profile-after'))==16
for r in rows('profile-after'):
    calls,inserts,maximum,queries,nodes=r['walks'][-1]
    assert calls==1 and inserts==maximum==0 and 0<queries<nodes
    assert nodes<=queries*(1+512*r['degree'])
totals={}
for suite in ['equivalence','limits','orders','rings']:
    data=read(suite)
    groups=[v for v in data.values() if isinstance(v,dict)]
    for g in groups: assert g['inputs']==g['matches'] and not g['changed'] and not g['panics']
    totals[suite]=sum(g['inputs'] for g in groups)
editor=read('editor')
assert not editor['changed'] and all(g['inputs']==g['matches'] for g in editor['summary'].values())
totals.update(editor=editor['comparisons'],focused=read('cycles')['total'],controls=read('controls')['total'],
              targeted=read('targeted')['cases'],installed=len(read('installed')['cases']),
              cycleClients=sum(len(r['checks']) for r in read('installed-cycles')))
assert totals==dict(equivalence=5725,limits=1640,orders=2592,rings=248,editor=3960,
                    focused=372,controls=1786,targeted=600,installed=12,cycleClients=16)
audit=read('inspect')
assert audit['total']==134 and all(audit[k]>0 for k in ['tracking','beforeTracking','withWildcard'])
p=json.load(gzip.open(o/'cost.json.gz'))
assert not p['different'] and not p['artifacts']['changed'] and p['comparable']==p['inputs']
assert p['artifacts']['beforeDigest']==p['artifacts']['afterDigest']
def pct(a,b): return round(100*(b/a-1),3)
def diff(x,i):
    return pct(*(median(t[i] for t in x[k]) for k in ['base','final']))
def stats(samples,n):
    assert all(len(r[k])==n for r in samples for k in ['base','final'])
    def interval(i):
        ds=[diff(r,i) for r in samples]
        return [min(ds),max(ds)] if ds else []
    return dict(entries=len(samples),pairs=n,instructionsPct=interval(0),rssPct=interval(1))
peak={k:round(mean(r[k]['peakBytes'] for r in p['rows'])/2**20,3) for k in ['before','after']}
cost=dict(entries=p['inputs'],accepted=p['accepted'],packages=len(p['packages']),artifacts=p['artifacts']['after'],
          instructions=p['instructions'],changePct=pct(p['instructions']['before'],p['instructions']['after']),
          meanPeakMiB=peak,repeat=stats(list(read('repeat').values()),11),samePath=stats(rows('outliers'),41))
summary=dict(scalePairs=check_rows(before+after),baselineStops=sum('stop' in r for r in before),
             edgePairs=check_rows(edges),checks=totals,readAudit=audit,cost=cost)
if '--partial' not in sys.argv:
    assert read('checkpoint')['differing']==0
    full=(o/'full.log').read_text()
    assert 'FAIL' not in full and '78 commands in' in full
    assert sum(line.startswith('ok ') for line in full.splitlines())==48
    verified=(o/'verification.txt').read_text()
    assert '4221 safety' in verified and '85 passed' in verified and '60776 cut programs' in verified
    summary['verification']=full.strip().splitlines()[-1]
print(json.dumps(summary,indent=2))
