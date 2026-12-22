"""Fresh CLI processes. See README for the source of the generators and counters."""
from pathlib import Path
import json, os, statistics, sys

analysis, work, mode = sys.argv[1:]
d, w = Path(analysis).resolve(), Path(work).resolve()
sys.path.insert(0, str(d))
from cases import aliases, dense, higher, irr, leaves, pairs, separate
from measure import digest, run, trial

def compare(name, case, rounds=1, only_final=False):
    p = w / ("input-" + mode + ".rx")
    if isinstance(case, Path): p = case
    else: p.write_text(case)
    versions = ["final"] if only_final else ["base", "final"]
    row = dict(name=name, sha=digest(p))
    expected = None
    for i in range(rounds if mode == "time" else 1):
        for v in versions[i%len(versions):] + versions[:i%len(versions)]:
            if mode == "ref":
                ref = w/"ref" if v == "base" else Path("ref").resolve()
                cmd = ["node", "--max-old-space-size=768", d/"check.mjs", ref, p]
            else:
                cmd = [w/(v+"Count" if mode=="counts" else v), "check", "--json", p]
            if mode == "counts":
                result, trace = run(cmd)
                row[v] = {key:[json.loads(line[len(key)+1:]) for line in trace.splitlines()
                               if line.startswith(key+" ")] for key in ["counts","diversity","symbols"]}
            else:
                result, metrics = trial(cmd)
                row.setdefault(v,[]).append(metrics)
            if expected is not None: assert expected == result, (name, v)
            expected = result
    row["codes"] = [[x["code"],x.get("line")] for x in json.loads(expected[1])["diagnostics"]]
    if mode != "counts":
        row["median"] = {v:list(map(statistics.median, zip(*row[v]))) for v in versions}
    print(json.dumps(row), flush=True)

if mode == "ref":
    for n in [3,4]: compare("higher"+str(n),higher(n))
    compare("store12",leaves(12))
    compare("types15",aliases(15))
    compare("diamond14",aliases(14,split=True))
    sys.exit()
for n in [2,3,4]: compare("higher"+str(n),higher(n),1 if n==4 else 3)
compare("padded3","".join(f"pad{i} = {i}\n" for i in range(260))+higher(3),3)
for n in [7,11,13,15,24]: compare("store"+str(n),leaves(n),3,n>15)
for n in [10,14,18]: compare("types"+str(n),aliases(n),1 if n==18 else 3)
compare("diamond14",aliases(14,split=True),3)
folder = w/("stars-"+mode)
folder.mkdir(exist_ok=True)
(folder/"m0.ts").write_text("export type T = { id: string }\n")
for n in range(1,18):
    for a in ["a","b"]: (folder/f"{a}{n}.ts").write_text(f"export * from './m{n-1}'\n")
    (folder/f"m{n}.ts").write_text(f"export * from './a{n}'\nexport * from './b{n}'\n")
    if n in [11,12,14,17]:
        entry=folder/"main.rx"
        entry.write_text(f'import type {{ T }} from "./m{n}.ts"\nsource state: T := {{ id: "hello" }}\nexport fn get(x: T): string => x.id\n')
        compare("stars"+str(n),entry,3)
for n in [5,7,9,11,13,15]:
    compare("fork"+str(n),dense(n))
    for k in [1,2,3]: compare(f"held{k}-{n}", separate(n,k))
    if n<=9:
        compare("indirect"+str(n),dense(n,"fallback"))
        compare("swap"+str(n),dense(n).replace("n: number, xs: Q","n: number, xs: Q, ys: Q").replace("n - 1, xs)", "n - 1, ys, xs)").replace("f0(3, rows)","f0(3, rows, [...rows])"))
compare("pairs10",pairs(10))
compare("irregular10",irr(10))
for name in ["kobalte/src/selection","kobalte/src/collection","solid-primitives/src/props","solid-primitives/src/spring","solid-primitives/src/storage","solid-primitives/src/i18n"]:
    compare(name,Path("ports",name+".rx").resolve(),7)
