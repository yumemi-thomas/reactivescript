"""integrate.py <base.sha> <work> <shared> [--write]: copies what changed, where the shared file is still what the work began from."""
import sys,hashlib,os,shutil,subprocess
base,work,shared=sys.argv[1:4]
b={l[66:].rstrip('\n'):l[:64] for l in open(base)}
H=lambda p:hashlib.sha256(open(p,'rb').read()).hexdigest() if os.path.exists(p) else None
w={l[66:].rstrip('\n'):l[:64] for l in open(os.path.join(os.path.dirname(base),'work.sha'))}
skip=lambda k:'/.types/' in k or '/.cache/' in k or k.endswith(('.node','.wasm'))
ch=[k for k in sorted(w) if w[k]!=b.get(k) and not skip(k)]; rm=[k for k in sorted(b) if k not in w and not skip(k)]
bad=[k for k in ch+rm if H(os.path.join(shared,k))!=b.get(k)]+[k for k in ch if H(os.path.join(work,k))!=w[k]]
assert not bad,bad
print(len(ch),'written,',sum(k not in b for k in ch),'of them new; removed',rm)
if '--write' in sys.argv:
    for k in ch:
        d=os.path.join(shared,k); os.makedirs(os.path.dirname(d),exist_ok=True); shutil.copyfile(os.path.join(work,k),d)
    for k in rm: os.remove(os.path.join(shared,k))
    assert all(H(os.path.join(shared,k))==w[k] for k in ch)
