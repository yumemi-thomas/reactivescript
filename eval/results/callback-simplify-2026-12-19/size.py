# size.py <before root> <after root>: the checkers' source without comments and blank lines (lines, kilobytes), by file where it changed
import sys, re, pathlib
def count(root, pat):
    out = {}
    for p in sorted(pathlib.Path(root).glob(pat)):
        t = p.read_text()
        t = re.sub(r'(?m)^\s*(///?|//!).*$', '', t)
        if p.suffix == ".ts": t = re.sub(r'(?s)/\*\*.*?\*/', '', t)
        ls = [l for l in t.split("\n") if l.strip()]
        out[str(p.relative_to(root))] = (len(ls), sum(map(len, ls)))
    return out
b, a = sys.argv[1:3]
for name, pats in [("crate", ["compiler/src/**/*.rs"]), ("reference", ["ref/src/*.ts"])]:
    x, y = {}, {}
    for p in pats: x.update(count(b, p)); y.update(count(a, p))
    print(name, "lines", sum(v[0] for v in x.values()), "->", sum(v[0] for v in y.values()), "KB", sum(v[1] for v in x.values()) // 1000, "->", sum(v[1] for v in y.values()) // 1000)
    for f in sorted({*x, *y}):
        u, v = x.get(f, (0, 0)), y.get(f, (0, 0))
        if u != v: print("   ", f, u[0], "->", v[0], "lines,", u[1] / 1000, "->", v[1] / 1000, "KB")
