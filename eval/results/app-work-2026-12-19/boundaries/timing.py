"""Measure the Rust CLI and persistent editor protocol on macOS.

Run from the root, python3 timing.py OLD_RXC PRE_OPT_RXC CURRENT_RXC.
Use the artifact digests in the report to identify each compiler.
"""
import ctypes
import hashlib
import json
import os
import pathlib
import platform
import re
import resource
import statistics
import subprocess
import sys
import time
from collections import defaultdict

HERE = pathlib.Path.cwd()
BINS = [pathlib.Path(path).resolve() for path in sys.argv[1:]]
N = int(os.getenv("RX_TIMING_RUNS","11"))
M = int(os.getenv("RX_EDITOR_RUNS","5"))
assert sys.platform == "darwin" and BINS
assert N > 0 and M > 0
lib = ctypes.CDLL(None)
clock = (ctypes.c_uint32*2)()
assert lib.mach_timebase_info(ctypes.byref(clock)) == 0
ms = clock[0] / clock[1] / 1e6

def digest(data):
    return hashlib.sha256(data).hexdigest()

def cpu():
    r = resource.getrusage(resource.RUSAGE_CHILDREN)
    return 1e3 * (r.ru_utime + r.ru_stime)

def stamp(pid):
    # rusage_info_v4, sys/resource.h. Mach ticks, instructions.
    buf = (ctypes.c_uint64*64)()
    assert lib.proc_pid_rusage(pid,4,ctypes.byref(buf)) == 0
    return (buf[2]+buf[3])*ms, buf[31]

def by_ms(start):
    return (time.perf_counter_ns() - start) / 1e6

def launch(bin_path, path):
    args = [str(bin_path), "check", "--json", str(path)]
    base = cpu()
    start = time.perf_counter_ns()
    out = subprocess.run(args, check=True, capture_output=True)
    wall = by_ms(start)
    usage = cpu() - base
    assert not json.loads(out.stdout)["diagnostics"]
    measured = subprocess.run(["/usr/bin/time", "-l", *args], check=True, capture_output=True)
    assert measured.stdout == out.stdout
    retired = int(re.search(rb"(\d+) +instructions retired", measured.stderr)[1])
    assert retired > 0
    return dict(wall_ms=wall,cpu_ms=usage,instructions=retired)

def rpc(child, path, overlays, cold=None, *, broken=False, inspect=None):
    data = {"id":1,"method":"analyze","params":dict(file=str(path),overlays=overlays,editor=True,incremental=True)}
    wire = json.dumps(data,separators=(",",":")).encode()+b"\n"
    base, ins = stamp(child.pid) if cold is None else (0,0)
    start = time.perf_counter_ns() if cold is None else cold
    child.stdin.write(wire)
    child.stdin.flush()
    line = child.stdout.readline()
    wall = by_ms(start)
    after, instr = stamp(child.pid)
    rep = json.loads(line)["result"]
    assert not rep.get("error"), rep
    codes=[d["code"] for d in rep["diagnostics"]]
    assert bool(codes) == broken, (path,codes)
    if broken:
        assert "NOT_EXPORTED" in codes, (path,codes)
    if inspect is not None: inspect(rep)
    stats = rep["stats"]
    if broken: assert len(stats["checked"])==2
    if cold is None and instr<=ins: raise ValueError((after,base,instr,ins))
    return dict(wall_ms=wall, cpu_ms=after-base, instructions=instr-ins, parsed=len(stats["parsed"]), checked=len(stats["checked"]),diagnostics=len(codes))

def edit(bin_path, entry, dep, change):
    # Prepare each request outside the measured interval. Cold includes process start.
    file = entry.resolve()
    first = file.read_text()
    assert first.count(change[0]) == 1
    altered = first.replace(*change)
    leaf = (file.parent / dep).resolve()
    src = leaf.read_text()
    local = {str(file):altered}
    body = ('language := "en-US"', 'language := "en-GB"') if dep == "i18n.rx" else ("frame(callback, 2)", "frame(callback, 3)")
    assert src.count(body[0]) == 1
    internal = {**local, str(leaf):src.replace(*body)}
    signature = {**local,str(leaf):internal[str(leaf)]+"\nexport fn testStamp(x: number) => x + 1\n"}
    used = "export context i18n:" if dep=="i18n.rx" else "export fn access<T>"
    assert src.count(used) == 1
    broken = {**local,str(leaf):signature[str(leaf)].replace(used,used[7:])}
    cold = time.perf_counter_ns()
    with subprocess.Popen([str(bin_path),"serve"],stdin=subprocess.PIPE,stdout=subprocess.PIPE) as child:
        try:
            yield "open",rpc(child,file,{},cold)
            yield "repeat",rpc(child,file,{})
            yield "edit",rpc(child,file,local)
            yield "import-body",rpc(child,file,internal)
            yield "import-unused",rpc(child,file,signature)
            yield "import-remove",rpc(child,file,broken,broken=True)
            yield "import-restore",rpc(child,file,signature)
            yield "repeat-after",rpc(child,file,signature)
        finally:
            child.stdin.close()
        assert child.wait(timeout=60)==0

def snapshot(samples):
    def columns(v):
        keys = v[0].keys()
        return {k:statistics.median(x[k] for x in v) for k in keys}
    return {k:columns(v) for k,v in samples.items()}

def measure(file, dep, change):
    entry=pathlib.Path(file)
    inputs=[entry,entry.parent/dep]
    for b in BINS:
        launch(b,entry)
        list(edit(b,entry,dep,change))
    buckets = [defaultdict(list) for _ in BINS]
    for k in range(max(N,M)):
        for n in range(len(BINS)):
            ix=(n+k)%len(BINS)
            b=BINS[ix]
            if k<N:
                buckets[ix]["check"].append(launch(b,entry))
            if k<M:
                for op,row in edit(b,entry,dep,change):
                    buckets[ix][op].append(row)
    for b in buckets:
        for op, n in (("repeat",0), ("edit",1), ("import-body",1), ("import-unused",1), ("import-remove",2), ("import-restore",2), ("repeat-after",0)):
            assert all(x["checked"]==n for x in b[op]), (op,b[op])
    by_edit = {name:{op:[(row["parsed"],row["checked"],row["diagnostics"]) for row in rows] for op,rows in b.items() if op!="check"} for name,b in enumerate(buckets)}
    for i in range(1,len(buckets)): assert by_edit[i]==by_edit[0], (by_edit[i],by_edit[0])
    return dict(files={str(p):digest(p.read_bytes()) for p in inputs},
                median=[snapshot(s) for s in buckets],raw=buckets)

if __name__ == "__main__":
    data=dict(machine=subprocess.check_output(["sysctl","-n","machdep.cpu.brand_string"],text=True).strip(),
              macos=platform.mac_ver()[0],binaries=[digest(f.read_bytes()) for f in BINS],
              cli=N,editor=M,loadStart=os.getloadavg())
    for name,spec in {
        "selection":("ports/kobalte/src/selection.rx","i18n.rx",('key === "Home" ? 0','key === "Home" ? 1')),
        "props":("ports/solid-primitives/src/props.rx","utils.rx",('name.length > 2','name.length > 1')),
    }.items():
        data[name]=measure(*spec)
        print(name,json.dumps(data[name]["median"]),file=sys.stderr)
    data["loadEnd"]=os.getloadavg()
    print(json.dumps(data,indent=2))
