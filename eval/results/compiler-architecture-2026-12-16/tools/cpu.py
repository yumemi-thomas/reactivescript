import json,resource,subprocess,sys
f,n,mode,*bins=sys.argv[1:]; d=json.load(open(f)); rs=d.get('requests',d) if isinstance(d,dict) else d; inp=json.dumps(rs).encode(); t={b:[] for b in bins}
def cpu(b):
    a=resource.getrusage(resource.RUSAGE_CHILDREN); subprocess.run([b,mode],input=inp,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True); z=resource.getrusage(resource.RUSAGE_CHILDREN); return z.ru_utime-a.ru_utime+z.ru_stime-a.ru_stime
for i in range(int(n)):
    for b in (bins if i%2 else bins[::-1]): t[b].append(cpu(b))
for b in bins: x=sorted(t[b]); print(f, mode,b,'cpu min %.2f median %.2f s'%(x[0],x[len(x)//2]))
