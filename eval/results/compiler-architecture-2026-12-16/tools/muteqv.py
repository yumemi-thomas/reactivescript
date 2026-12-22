"""Plants one fault at a time in the new walks of eqv/ and runs the direct comparison (and, for a Checker method, the corpus comparison). usage: muteqv.py"""
import subprocess,os,re,shutil
r='/Users/thomas/dev/rx-refactor.noindex/'; d=r+'eqvmut'
shutil.rmtree(d,ignore_errors=True); shutil.copytree(r+'eqv',d)
env={**os.environ,'CARGO_NET_OFFLINE':'true','CARGO_TARGET_DIR':r+'eqvmuttarget','CARGO_PROFILE_RELEASE_OPT_LEVEL':'1','CARGO_PROFILE_RELEASE_INCREMENTAL':'true','CARGO_PROFILE_RELEASE_CODEGEN_UNITS':'256'}
src=open(r+'tools/mutrules.py').read(); ns={}; i=src.index('v,c,e,i,k,p,a='); exec(src[i:src.index('start=int')],ns); M=ns['M']
S=d+'/compiler/src/'; files=[os.path.join(a,f) for a,_,fs in os.walk(S) for f in fs if f.endswith('.rs') and '/old' not in a and f!='eqv.rs']
corp=[r+'corpus/'+f for f in sorted(os.listdir(r+'corpus')) if f.endswith('.json')]
def build():
    o=subprocess.run(['cargo','build','--release','--bins'],cwd=d+'/compiler',env=env,capture_output=True,text=True); return o.returncode==0,o.stderr
ok,er=build(); assert ok,er[-2000:]
base=r+'bin/eqvmut-base'; shutil.copy(r+'eqvmuttarget/release/rxc',base)
bad=0
for n,(f,x,z,what) in enumerate(M):
    if 'matches!(n, Node::M(_)) });' in x: x='matches!(n, Node::M(_)) });'; z='false });'
    hit=[q for q in files if open(q).read().count(x)==1]; 
    if len(hit)!=1: print(n,'NOT PLANTED',what,[os.path.basename(h) for h in hit],flush=True); bad+=1; continue
    q=hit[0]; s=open(q).read(); open(q,'w').write(s.replace(x,z)); ok,er=build()
    if not ok: print(n,'no build',what,re.findall(r'error[^\n]*\n[^\n]*\n',er)[:1],flush=True); bad+=1
    else:
        o=subprocess.run([r+'eqvmuttarget/release/eqv']+corp,capture_output=True,text=True).stdout
        df=[l.split()[0] for l in o.split('\n') if re.search(r', [1-9]\d* different',l) and not l.startswith('spans::walk')]
        how='direct: '+','.join(df)
        if not df:
            o=subprocess.run(['node','ref/compare.mjs',base,r+'eqvmuttarget/release/rxc',r+'corpus','--show','1','--jobs','6'],cwd=r+'work',capture_output=True,text=True).stdout
            m=re.search(r'(\d+) differences',o); df=bool(m and int(m.group(1))); how='corpus: '+(m.group(1) if m else o[-200:])+' '+(re.search(r'DIFF[^\n]*',o) or [''])[0][:80]
        print(n,'caught' if df else 'SURVIVED',what,'|',how,flush=True); bad+=not df
    open(q,'w').write(s)
print(len(M),'faults;',bad,'not caught or not planted')
