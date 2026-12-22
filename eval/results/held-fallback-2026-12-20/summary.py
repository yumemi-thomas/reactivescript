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
def check_rows(files,allow_changes=False):
    groups=defaultdict(dict)
    for f in files:
        for r in rows(f):
            assert 'error' not in r and 'stop' not in r,r
            key=(r['case'],r['n'],r.get('d',2))
            groups[key][r['version']]=r
    matches=0
    changed=[]
    for key,g in groups.items():
        assert g['final']['diagnostics']==g['refFinal']['diagnostics'],key
        for a,b in [('base','final'),('refBase','refFinal')]:
            if a not in g: continue
            if g[a]['sha']!=g[b]['sha']:
                assert allow_changes and key[1:]==(12,3) and g[b]['diagnostics'][0][0]=='ANALYSIS_TOO_DEEP',key
                changed.append(key)
            else: matches+=1
    return dict(programs=len(groups),baselineMatches=matches,changed=changed)
scale=check_rows(['before','after'])
extra=check_rows(['extra'])
edges=check_rows(['boundary','deep'],True)
assert [r['programs'] for r in (scale,extra,edges)]==[84,36,56]
assert len(edges['changed'])==4
for r in rows('after'):
    if r['case'] in ('parameter','mixed'): continue
    want=[['EFFECT_WRITES_OWN_SOURCE',2*r['n']+3]]
    if r['case']=='prev':want.append(['EFFECT_WRITES_OWN_SOURCE',2*r['n']+5])
    assert r['diagnostics']==want,r
for r in rows('profile-after'):
    assert r['walks'] and max(w[2] for w in r['walks'])<=65536//17
    if r['case'] not in ('parameter','mixed'):
        assert r['walks'][0][0]==1 and len(r['walks'])==1
assert len(rows('profile-before'))==21 and len(rows('profile-after'))==42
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
totals.update(variants=read('focused')['total'],variantClients=sum(len(r['checks']) for r in read('installed-held')))
assert read('installed-held')[-1]['refusedRebuild']['priorSignaturesPreserved']
assert totals['variants']==508 and totals['variantClients']==16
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
assert read("audit")["skipped"]==0 and read("audit")["withWildcard"]>0
assert read("mixed-audit")["skipped"]==0 and read("mixed-audit")["total"]==56
summary=dict(mixedAudit=read("mixed-audit"),scale=scale,additional=extra,boundary=edges,checks=totals,originalAudit=audit,variants=read("audit"),cost=cost)
if '--partial' not in sys.argv:
    assert read('checkpoint')['differing']==0
    full=(o/'full.log').read_text()
    assert 'FAIL' not in full and '78 commands in' in full
    assert sum(line.startswith('ok ') for line in full.splitlines())==48
    verified=(o/'verification.txt').read_text()
    assert '4259 safety' in verified and '86 passed' in verified and '60776 cut programs' in verified
    summary['verification']=full.strip().splitlines()[-1]
print(json.dumps(summary,indent=2))
