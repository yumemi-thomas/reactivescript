"""Check the saved run offline. Timing is descriptive, never an acceptance threshold."""
import json,sys,gzip,statistics
from pathlib import Path
o=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent
read=lambda name:json.loads((o/(name+'.json')).read_text())
lines=lambda name:[json.loads(s) for s in (o/(name+'.jsonl')).read_text().splitlines()]
out={}
base,final=[s.split()[0] for s in (o/'binaries.sha256').read_text().splitlines()]
effects='EFFECT_WRITES_OWN_SOURCE'
tooDeep='ANALYSIS_TOO_DEEP'
def pairs(rows,n):
    assert len(rows)==2*n
    for a,b in zip(rows[::2],rows[1::2]):
        assert a['version']=='final' and b['version']=='refFinal'
        assert a['diagnostics']==b['diagnostics'],(a,b)
        for key in ['n','d','case']: assert a.get(key)==b.get(key)
def stats(rows):
    return {v:{k:max(x[k] for x in rows if x['version']==v) for k in ['wall','rss','instructions']} for v in ['final','refFinal']}
r=lines('runtime')
assert len(r)==4 and all(x['before']['ok'] and x['after']['ok']==x['safe'] for x in r)
r=read('oracle')
assert len(r)==144 and all(x['after']==([] if x['safe'] else [[effects,4]]) for x in r)
out['oracle']={'cases':len(r),'oldMisses':sum(not x['base'] and not x['safe'] for x in r),'oldFalsePositives':sum(bool(x['base']) and x['safe'] for x in r)}
r=lines('retention')
assert len(r)==24 and all([d[0] for d in x['after']]==([] if x['safe'] else ['REGION_ESCAPE']) for x in r)
out['retention']={'cases':len(r),'oldMisses':sum(not x['before'] and not x['safe'] for x in r)}
r=lines('spread')
assert len(r)==12 and all(x['before']==x['after'] and [d[:2] for d in x['after']]==([] if x['read']=='unrelated' else [[effects,3 if x['read']=='count' else 4]]) for x in r)
r=lines('growth')
pairs(r,2)
assert all(x['diagnostics']==[[tooDeep,1]] for x in r)
r=lines('review')
for i in [0,3]:
    pairs(r[i+1:i+3],1)
    assert [x[0] for x in r[i+1]['diagnostics']]==[effects,effects]
assert [x['diagnostics'] for x in r]==[x['diagnostics'] for x in lines('repeat-review')]
assert r[0]['sha']==r[1]['sha'] and r[3]['diagnostics'][0][0]==tooDeep
before=lines('before')
after=lines('after')
reverse=lines('reverse')
pairs(after,88)
pairs(reverse,44)
refused=0
for old,new,rev in zip(before[:88],after,reverse):
    for k in ['case','n','d']: assert old[k]==new[k]==rev[k]
    assert [x[0] for x in new['diagnostics']]==[x[0] for x in rev['diagnostics']]==([] if new['case'].endswith('-safe') else [effects])
    if new['diagnostics']:
        assert new['diagnostics'][0][1]==2*new['n']+4 and rev['diagnostics'][0][1]==new['n']+4
    if old['diagnostics'] and old['diagnostics'][0][0]==tooDeep: refused+=1
    else: assert old['diagnostics']==new['diagnostics']
assert refused==64
for row in after[88:]:
    assert [x[0] for x in row['diagnostics']]==[effects]*(2 if row['case'] in ['two','prev'] else 1)
for label,sample in [('oldBoundary',before[:88]),('newBoundary',after[:88])]:
    out[label]=[dict(instructions=sum(x['instructions'] for x in sample[i::2]),peakMiB=max(x['rss'] for x in sample[i::2])) for i in (0,1)]
out['scale']={'pairs':88,'reversePairs':44,'oldBoundaryCuts':refused//2,'maxima':stats(after),'originalOrderMaxima':stats(after[:88]),'reversedMaxima':stats(reverse)}
depth=lines('depth')
pairs(depth,20)
for x in depth:
    assert x['diagnostics'][0][0]==(tooDeep if x['n']>=127 else effects)
out['depth']={'maxima':stats(depth),'at127':stats([x for x in depth if x['n']==127])}
for name,total in [('cycles',372),('focused',508),('targeted',600)]:
    data=read(name)
    assert data['total']==total
    delta=data['changed']
    assert not any(x['other'] for x in delta)
    diags=[x['diags'] for x in delta if x['diags']]
    assert all(len(a)==1 and a[0][0]==effects and not b for a,b in diags)
    sig=[s for x in delta for s in x['sigs']]
    out[name]=dict(inputs=total,changed=len(delta),removedDiagnostics=len(diags),signatures=len(sig),oldCharacters=sum(x[1] for x in sig),newCharacters=sum(x[2] for x in sig),largest=max(x[2] for x in sig))
for name in ['equivalence','orders','limits','rings']:
    data=read(name)
    assert (data.pop('before'),data.pop('after'))==(base,final)
    assert all(x['inputs']==x['matches'] and not x['panics'] and not x['changed'] for x in data.values())
    out[name]={k:sum(x[k] for x in data.values()) for k in ['inputs','sigs','diags']}
assert read('controls')['total']==1786
assert len(read('installed')['signatures'])==2
installed=read('installed-cycles')
assert [x['n'] for x in installed]==[6,18] and installed[0]['oldSignature']!=installed[0]['signature']
for x in installed:
    assert len(x['checks'])==8
    for check in x['checks']:
        assert [d[0] for d in check['diagnostics']]==(['REGION_ESCAPE' if check['keeper'] else effects] if check['unsafe'] else [])
editor=read('editor')
assert editor['compiler']==final and not editor['changed'] and editor['comparisons']==3960
cost=json.loads(gzip.decompress((o/'cost.json.gz').read_bytes()))
assert cost['inputs']==cost['comparable']==520 and not cost['different']
assert cost['binaries']==dict(before=base,after=final)
assert cost['artifacts']['beforeDigest']==cost['artifacts']['afterDigest']
out['projects']={'instructions':cost['instructions'],'artifacts':cost['artifacts'],'comparisons':editor['comparisons']}
for key in ['before','after']:
    peaks=[x[key]['peakBytes']/2**20 for x in cost['rows']]
    out['projects'][key]={'medianMiB':statistics.median(peaks),'maxMiB':max(peaks)}
assert read('checkpoint')['differing']==0
log=(o/'full.log').read_text()
assert 'FAIL' not in log and log.count('ok ')==48 and 'commands in' in log
print(json.dumps(out,indent=2))
