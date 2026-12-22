"""Whole-process scaling probes on macOS. Run from the checkout.

python3 scaling.py ./prior/rxc ./pre-opt/rxc ./current/rxc
Each sample includes process initialization. No TypeScript or host executes.
"""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

bins=[Path(path).resolve() for path in sys.argv[1:]]
assert len(bins) >= 2 and sys.platform=="darwin"
def sha(data):
    return hashlib.sha256(data).hexdigest()
def run(binary, args):
    proc=subprocess.run(["/usr/bin/time","-l",binary,*args],input=b"",capture_output=True,timeout=120)
    assert proc.returncode in [0,1],(args,proc.returncode,proc.stderr[:200])
    n=int(re.search(rb"(\d+)\s+instructions retired",proc.stderr)[1])
    peak=int(re.search(rb"(\d+)\s+maximum resident set size",proc.stderr)[1])
    out=json.loads(proc.stdout) if proc.stdout else {}
    codes=sorted({d["code"] for d in out.get("diagnostics",[])})
    return dict(instructions=n, peakBytes=peak, codes=codes)
def fixtures(temp):
    yield "startup",0,None
    yield "empty",0,""
    folder=Path("ports/kobalte/src")
    for f in ("dom.d.rx","dom.js","intl.d.rx","intl.js","i18n.rx"):
        p=folder/f
        if p.is_file():(temp/f).write_bytes(p.read_bytes())
    text=(folder/"selection.rx").read_text()
    names,manager=text.split("export fn createSelection(",1)
    manager,item=manager.split("// Shared press,",1)
    manager="export fn createSelection("+manager
    item="// Shared press,"+item
    yield "imports-and-utilities",1,names
    yield "manager-and-utilities",1,names+manager
    yield "item-and-utilities",1,names+item
    yield "selection",1,text
    for n in [2,4,8]:
        copies="".join(manager.replace("export fn createSelection(",f"export fn createSelection{i}(") for i in range(n))
        yield "manager-and-utilities",n,names+copies
    for n in [8,16,32,64]:
        for kind in ["chain","diamond","recursive","helpers"]:
            lines=[]
            if kind=="recursive": lines.append("fn rec(x: any): any => x ? rec(x) : x")
            for i in range(n):
                call=f"f{i+1}(x)"
                if kind=="helpers":
                    body="x * 2 + 1"
                elif i+1==n:
                    body="rec(x)" if kind=="recursive" else "x"
                elif kind=="chain":
                    body=call
                else:
                    body=f"{call} ? {call} : x"
                prefix="export " if i==0 or kind=="helpers" else ""
                lines.append(f"{prefix}fn f{i}(x: any): any => {body}")
            yield kind,n,"\n".join(lines)+"\n"
    for n in [4,6,8,10,12,14]:
        lines=[]
        for i in range(n):
            body="x" if i+1==n else f"x.map((v: any) => f{i+1}(v))"
            prefix="export " if i==0 else ""
            lines.append(f"{prefix}fn f{i}(x: any): any => {body}")
        yield "nested-map",n,"\n".join(lines)+"\n"
    for n in (8,64,128,192):
        yield "read-path", n, "export fn probe(x: any) => x"+".v"*n+"\n"
    for n in (8,32,128,512,1024):
        fields = "; ".join(f"f{i}: number" for i in range(n))
        yield "input-fields", n, f"export fn first(x: {{ {fields} }}): number => x.f0\n"
    width=10
    keys=[f"v{j}" for j in range(width)]
    props="type P = { "+"; ".join(f"{key}: number" for key in keys)+" }\n"
    values="<p>"+"".join("{props."+key+"}" for key in keys)+"</p>"
    fields=" ".join(key+"={props."+key+"}" for key in keys)
    for n in (8,32,128,256):
        for forward, kind in enumerate(("readers", "forwarded")):
            row=f"component Row(props: P) {{ {values} }}\n" if forward else ""
            expr=f"<Row {fields} />" if forward else values
            src="".join(f"export component C{i}(props: P) {{ {expr} }}\n" for i in range(n))
            yield kind, n, props+row+src
    # Bounded examples only. The cost on historical builds rises rapidly
    # with the number of distinct paths to a recursive function.
    for n in (3,4,5):
        names=[]
        for i in range(n):
            call=f"f{(i+1)%n}(n - 1)"
            names.append(f"fn f{i}(n: number): number => n <= 0 ? 1 : {call} + {call}")
        view="export default component App() {\n source result := 0\n <button onClick={() => { result := f0(7) }}>{result}</button>\n}"
        yield "cyclic", n, "\n".join(names+[view])+"\n"
    for n in (3,4,5):
        names=["type Q = { push: (x: number) => number }"]
        for i in range(n):
            call=f"f{(i+1)%n}(n - 1, xs)"
            base="xs.push(1)" if i==0 else "0"
            names.append(f"fn f{i}(n: number, xs: Q): number => n <= 0 ? {base} : {call} + {call}")
        for kind, arg in (("cyclic-own","[...rows]"),("cyclic-source","rows")):
            view="export default component App() {\n source rows := [1, 2]\n source result := 0\n <button onClick={() => { result := f0(3, "+arg+") }}>{result}</button>\n}"
            yield kind, n, "\n".join(names+[view])+"\n"
def measure(temp):
    file=temp/"main.rx"
    for case,(kind,n,text) in enumerate(fixtures(temp)):
        if text is not None: file.write_text(text)
        args=["check","--json",file] if text is not None else ["serve"]
        samples=[None]*len(bins)
        for j in range(len(bins)):
            i=(case+j)%len(bins)
            samples[i]=run(bins[i],args)
        assert samples[-1]["codes"] == samples[-2]["codes"], (kind,n,samples)
        print(kind,n,[round(x["instructions"]/1e6) for x in samples],[x["codes"] for x in samples] if any(x["codes"] for x in samples) else "",file=sys.stderr,flush=True)
        yield dict(kind=kind,size=n,sha=sha((text or "").encode()),measures=samples)
with tempfile.TemporaryDirectory(prefix="rx-scale-") as temp:
    figures=list(measure(Path(temp)))
print(json.dumps(dict(binaries=[sha(b.read_bytes()) for b in bins],rows=figures),indent=2))
