"""Validate the Board reports and print the paired schedule totals."""
import collections
import json
from pathlib import Path
import sys

root = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).parent/'scores'
reports = {f.relative_to(root).with_suffix('').as_posix():json.loads(f.read_text())
           for f in root.glob('*/*.json') if f.parent.name != 'controls'}
runs = ['visible','hidden','hidden-overlap','hidden-limit','kept','holds','fuzz','limit']
for key,d in reports.items():
    assert key == d['stack']+'/'+d['id'], key
    if 'build' in d:
        assert not d['build']['ok'] and 'defects' not in d, key
        continue
    assert d['check']['ok'] and all(isinstance(d[k],list) for k in runs),key
    assert d['defects']==sum(len(d[k]) for k in ['kept','fuzz','limit']),key
    for mode in ['fuzz','limit']:
        seeds=[v['seed'] for v in d[mode]]
        assert len(set(seeds))==len(seeds) and all(1<=i<=20 for i in seeds),key
    assert set(d['holds']).isdisjoint(d['kept']),key
for arm in ['upstream','fork','react']:
    archived=[d for k,d in sorted(reports.items()) if k.startswith(arm+'/board-')]
    assert len(archived)==12
    accepted=[d for d in archived if 'defects' in d]
    assert not any(d['visible'] for d in accepted)
    print(arm, 'accepted', len(accepted), 'of', len(archived), 'total',sum(d['defects'] for d in accepted))
    print('  ', {k:sum(len(d[k]) for d in accepted) for k in runs})
    for tier in ['opus','haiku']:
        print('  ',tier,[d.get('defects','refused') for d in archived if tier in d['id']])
paired=[]
for k,d in sorted(reports.items()):
    if not k.startswith('fork/board-') or 'defects' not in d: continue
    u=reports['upstream/'+d['id']]
    paired.append((u['defects'],d['defects']))
    for field in runs:
        if u[field]!=d[field]: print('different',k,field)
print('paired',len(paired),'upstream, fork',tuple(map(sum,zip(*paired))))
for k,d in sorted(reports.items()):
    if '/board-' not in k: print(k,d.get('defects','refused'))
