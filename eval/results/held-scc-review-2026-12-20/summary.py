"""Recheck the saved evidence, including exact IDs from the previous review."""
import json, gzip, sys
from pathlib import Path
from collections import Counter
here=Path(__file__).resolve().parent
prior=here.parent/'held-scc-2026-12-20'
o=Path(sys.argv[1]) if len(sys.argv)>1 else here
def read(name,folder=o): return json.loads((folder/(name+'.json')).read_text())
def lines(name,folder=o): return [json.loads(row) for row in (folder/(name+'.jsonl')).read_text().splitlines()]
def codes(rows): return [x[0] for x in rows]
out={}
W,K,D='EFFECT_WRITES_OWN_SOURCE','REGION_ESCAPE','ANALYSIS_TOO_DEEP'
base,final=[row.split()[0] for row in (o/'binaries.sha256').read_text().splitlines()]
for suite,rows,old,key,expected,miss in [
 ('oracle', read('oracle'), read('oracle',prior), 'base',W,58),
 ('retention', lines('retention'), lines('retention',prior), 'before',K,12)]:
    assert len(rows)==len(old)==(144 if suite=='oracle' else 24)
    for a,b in zip(old,rows):
        assert {k:v for k,v in a.items() if k!=key}=={k:v for k,v in b.items() if k!=key}
        assert codes(b['after'])==codes(b[key])==([] if b['safe'] else [expected])
    caught=sum(not x['safe'] and not x[key] for x in old)
    assert caught==miss
    out[suite]=dict(inputs=len(rows),preservedCatches=caught,controls=sum(x['safe'] for x in rows))
assert len(lines('spread'))==12 and all(x['before']==x['after'] for x in lines('spread'))
assert len(lines('runtime'))==4 and len(lines('stale'))==16
frontier=lines("frontier")
assert len(frontier)==40 and all(x["codes"]==([] if x["safe"] else [K if x["keeper"] else W]) for x in frontier)
out["resultFrontier"]=len(frontier)
perms=lines('permutations')
assert all(x['distinct']==1 for x in perms) and sum(x['permutations'] for x in perms)==198
out['permutations']=perms
removed=0
for name,n in [('cycles',372),('focused',508),('targeted',600)]:
    a,b=read(name,prior),read(name)
    assert a['total']==b['total']==n
    changes={x['id']:x for x in b['changed']}
    assert not any(x['other'] for x in changes.values())
    saved={x['id'] for x in a['changed'] if x['diags']}
    assert all(not changes.get(i,{}).get('diags') for i in saved)
    removed+=len(saved)
    diag={i:x['diags'] for i,x in changes.items() if x['diags']}
    assert set(diag)==(set(range(26,223,28)) if name=='cycles' else set())
    assert all(not before and codes(after)==[W] and 'cleanup' in after[0][2] for before,after in diag.values())
    sigs={(x['id'],f):(s,t) for x in b['changed'] for f,s,t in x['sigs']}
    sizes=[]
    for x in a['changed']:
        for f,original,old in x['sigs']:
            previous,new=sigs[x['id'],f]
            assert previous==old and new
            sizes.append((original,old,new))
    out[name]=dict(inputs=n,preservedRemovals=len(saved),newCleanups=len(diag),previouslyChanged=len(sizes),
                   originalToV11ToV12=list(map(sum,zip(*sizes))),largestV12=max(x[2] for x in sizes))
assert removed==64
out['signatures']=list(map(sum,zip(*(out[k]['originalToV11ToV12'] for k in ['cycles','focused','targeted']))))
scale=lines('scale')
assert len(scale)==80
for i in range(0,len(scale),4):
    a,b,c,d=scale[i:i+4]
    assert [x['version'] for x in [a,b,c,d]]==['base','refBase','final','refFinal']
    assert a['diagnostics']==b['diagnostics'] and c['diagnostics']==d['diagnostics']
    name=c['case']
    expected=[K] if name.startswith('1c-') or name=='escape' else [W] if name.startswith('5-') or name.endswith('-bump') else ['STALE_OWN_READ'] if name=='order-stale' else []
    assert codes(c['diagnostics'])==expected
out['scale']={'inputs':len(scale)//4,'priorRefusals':sum(codes(x['diagnostics'])==[D] for x in scale[::4])}
for suite in ['depth','review']:
    rows=lines(suite)
    assert len(rows)==(40 if suite=='depth' else 6)
    for i,x in enumerate(rows):
        if x['version']!='final': continue
        assert x['diagnostics']==rows[i+1]['diagnostics']
        if suite=='depth': assert x['diagnostics']==lines('depth',prior)[i]['diagnostics']
        else: assert codes(x['diagnostics'])==[W,W] and x['sha']==rows[i-1]['sha']
    out[suite]={v:{k:max(x[k] for x in rows if x['version']==v) for k in ['wall','rss','instructions']} for v in ['final','refFinal']}
for name in ['limits','orders','equivalence','rings']:
    tests=read(name)
    assert (tests.pop('before'),tests.pop('after'))==(base,final)
    for x in tests.values():
        assert not x['panics'] and all(r[1]==['sigs'] for r in x['changed'])
    out[name]={k:sum(x[k] for x in tests.values()) for k in ['inputs','matches','diags','sigs']}
assert read('controls')['total']==1786
order=lines("order-check")
assert len(order)==6 and all(x["was"]==x["now"] for x in order)
out["preexistingTextDifferences"]=[x["module"] for x in order if not x["now"]["equal"]]
installed=read('installed-cycles')
assert [x['n'] for x in installed]==[6,18] and installed[0]['oldSignature']!=installed[0]['signature']
for x in installed:
    assert len(x['checks'])==8
    for check in x['checks']:
        assert codes(check['diagnostics'])==([K if check['keeper'] else W] if check['unsafe'] else [])
editor=read('editor')
assert editor['compiler']==final and not editor['changed'] and editor['comparisons']==3960
cost=json.loads(gzip.decompress((o/'cost.json.gz').read_bytes()))
assert cost['inputs']==cost['comparable']==520 and not cost['different']
assert cost['binaries']==dict(before=base,after=final)
art=cost['artifacts']
out['projects']=dict(inputs=cost['inputs'],accepted=cost['accepted'],instructions=cost['instructions'],files=[art['before'],art['after']],
   changed=Counter(path.split('/')[-1].split('.',1)[-1] for path in art['changed']),editor=editor['comparisons'])
live=read('artifacts')
assert live['digest']==live['staged']==art['afterDigest']
assert live['files']==art['after'] and live['headers']=={'12':325}
out['rebuilt']=dict(packages=live['packages'],files=live['files'],versions=live['headers'])
assert read('checkpoint')['differing']==0
log=(o/'full.log').read_text()
assert 'FAIL' not in log and 'commands in' in log
print(json.dumps(out,indent=2))
