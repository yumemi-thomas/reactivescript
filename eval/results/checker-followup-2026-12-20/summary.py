"""Validate the counts, locations, output comparisons and guard tests reported here."""
from pathlib import Path
from statistics import median, mean
import gzip, json, sys
r = Path(sys.argv[1])
def data(name):
    return json.loads((r/(name+'.json')).read_text())
def rows(name):
    return [json.loads(x) for x in (r/(name+'.jsonl')).read_text().splitlines()]

seen, hashes, stopped = {}, {}, []
for file in ['base', 'final', 'extra', 'residual']:
    for sample in rows(file):
        case = sample['case']
        if 'stop' in sample:
            assert sample.get('version', sample.get('bin', file)) in ('base', 'refBase'), sample
            stopped.append([sample.get('version', sample.get('bin', file)), case])
            continue
        ds = sample['diagnostics']
        assert seen.setdefault(case, ds) == ds, case
        if 'sha' in sample:
            assert hashes.setdefault(case, sample['sha']) == sample['sha'], case
        if case.startswith('callback'):
            assert ds == [['EFFECT_WRITES_OWN_SOURCE', 2*int(case[8:])+3]]
        if case.startswith('fan'):
            n = int(case[3:])
            assert ds == [['MUTATION_IN_PLACE', 4*n + 7 + i] for i in range(n)], case
        if case.startswith('indirect'):
            n = int(case[8:])
            assert ds == ([['MUTATION_IN_PLACE', n+5]] if n < 12 else [['ANALYSIS_TOO_DEEP', 16 if n == 16 else 2]]), case
assert len(rows('final')) == 52
assert data('controls')['total'] == 1786 and data('targeted')['cases'] == 600
assert data('editor')['comparisons'] == 3960 and not data('editor')['changed']
assert len(data('installed')['cases']) == 12
paired = {}
for suite in ['limits', 'orders', 'equivalence', 'rings']:
    groups = [s for s in data(suite).values() if isinstance(s, dict)]
    assert all(s['matches'] == s['inputs'] and not s['panics'] and not s['changed'] for s in groups)
    paired[suite] = sum(s['inputs'] for s in groups)
assert paired == dict(limits=1640, orders=2592, equivalence=5725, rings=248)
cost = json.load(gzip.open(r/'cost.json.gz'))
assert not cost['different'] and cost['comparable'] == cost['inputs'] == 520
assert not cost['artifacts']['changed'] and cost['artifacts']['beforeDigest'] == cost['artifacts']['afterDigest']
rss = {k: mean(row[k]['peakBytes'] for row in cost['rows']) / 2**20 for k in ('before', 'after')}
repeat = data('repeat')
assert set(repeat) == {s['file'] for s in cost['rows'] if any(abs(s['after'][k]/s['before'][k]-1) >= .03 for k in ['instructions', 'peakBytes'])}
assert all(len(x[v]) == 11 for x in repeat.values() for v in ['base','final'])
ranges = {}
for k, label in enumerate(['instructions', 'peakBytes']):
    ds = [100*(median(t[k] for t in x['final'])/median(t[k] for t in x['base'])-1) for x in repeat.values()]
    ranges[label] = [min(ds), median(ds), max(ds)] if ds else []
survived = [m['mutant'] for m in rows('mutations') if not m['rc']]
assert len(rows('mutations')) == 14 and {s.split('-')[0] for s in survived} == {'m9','m13','m15'}
assert len(rows('active')) == 11
assert {m['name'] for m in rows('active')} == {m['mutant'] for m in rows('mutations') if m['rc']}
assert all(m['rust'] and m['rust'] == m['reference'] for m in rows('active'))
assert [s['id'] for s in data('result-mode')['changes']] == [28,147,178,181,188,204,401,441,631,683]
for s in data('result-mode')['existingDifferences']:
    assert sorted(s['original']['diags']) == sorted(s['actual']['diags']) and s['original']['sigs'] == s['actual']['sigs']
assert not data('checkpoint')['differing']
print(json.dumps(dict(stopped=stopped, paired=paired, meanPeakMiB=rss,
                      repeated=len(repeat), repeatDeltaPercent=ranges, removed=survived,
                      active=len(rows('active')), unchangedDifferences=[s['id'] for s in data('result-mode')['existingDifferences']]), indent=2))
