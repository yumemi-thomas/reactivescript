"""plants the named faults and asks only the nodes corpus"""
import subprocess,os,shutil,sys
r='/Users/thomas/dev/rx-refactor.noindex/'; d=r+'mut3'; shutil.rmtree(d,ignore_errors=True); os.makedirs(d); subprocess.run(['cp','-Rc',r+'work/compiler',d+'/compiler']); subprocess.run(['cp','-R',r+'work/ref/SOLID_NEXT',d])
src=open(r+'tools/mutrules.py').read(); ns={}; i=src.index('v,c,e,i,k,p,a='); exec(src[i:src.index('start=int')],ns); M=ns['M']
env={**os.environ,'CARGO_NET_OFFLINE':'true','CARGO_TARGET_DIR':r+'muttarget3'}
fs=[os.path.join(a,f) for a,_,q in os.walk(d+'/compiler/src') for f in q]
for n in map(int,sys.argv[1:]):
    _,x,z,what=M[n]; hit=[q for q in fs if open(q).read().count(x)==1]; assert len(hit)==1,(n,hit); s=open(hit[0]).read(); open(hit[0],'w').write(s.replace(x,z))
    o=subprocess.run(['cargo','build','--release','--bins'],cwd=d+'/compiler',env=env,capture_output=True,text=True); assert o.returncode==0,o.stderr[-800:]
    o=subprocess.run(['node','ref/compare.mjs',r+'bin/rxc-new',r+'muttarget3/release/rxc',r+'corpus/nodes.json','--show','1'],cwd=r+'work',capture_output=True,text=True).stdout
    print(n,what,'|',o.strip().split('\n')[-2],flush=True); open(hit[0],'w').write(s)
