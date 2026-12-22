"""Plants one fault at a time in visit.rs's non-test part (in a copy) and runs its unit tests. usage: mutvisit.py"""
import re,subprocess,shutil,os
r='/Users/thomas/dev/rx-refactor.noindex/'; d=r+'mut'
shutil.rmtree(d,ignore_errors=True); os.makedirs(d); subprocess.run(f'cd {r}work && tar c --exclude target --exclude node_modules compiler scenarios | tar x -C {d}',shell=True,check=True)
p=d+'/compiler/src/visit.rs'; src=open(p).read(); cut=src.index('#[cfg(test)]'); head=src[:cut]
M=[]
for m in re.finditer(r'f\((?:E|K|S|D|M)\(',head):
    i=m.start(); k=i+1; depth=0; comma=None
    while True:
        c=head[k]
        if c in '([{': depth+=1
        if c in ')]}':
            depth-=1
            if depth==0: break
        if c==',' and depth==1 and comma is None: comma=k+2
        k+=1
    M.append((i,k+1,'()','drop '+head[i:k+1]))
    if head[comma:k]!='&[]': M.append((comma,k,'&[]','unbind '+head[i:k+1]))
for m in re.finditer(r'\[c, t, e\]',head): M.append((m.start(),m.end(),'[t, c, e]','swap if'))
for a,z in [('if let StmtKind::Let { name, .. } = &self.k { Some(name) } else { None }','None'),('        f(s, &bound);\n        if let Some(n) = s.binds() { bound.to_mut().insert(n.to_string()); }','        if let Some(n) = s.binds() { bound.to_mut().insert(n.to_string()); }\n        f(s, &bound);')]:
    i=head.index(a); M.append((i,i+len(a),z,'binder '+a[:40]))
env={**os.environ,'CARGO_NET_OFFLINE':'true','CARGO_TARGET_DIR':r+'muttarget'}
o=subprocess.run(['cargo','test','--lib','visit::'],cwd=d+'/compiler',env=env,capture_output=True,text=True); assert o.returncode==0 and '5 passed' in o.stdout,'the tests fail with no fault planted'
alive=0
for i,j,z,n in M:
    open(p,'w').write(src[:i]+z+src[j:])
    o=subprocess.run(['cargo','test','--lib','visit::'],cwd=d+'/compiler',env=env,capture_output=True,text=True)
    s='killed' if 'FAILED' in o.stdout else 'SURVIVED' if o.returncode==0 else 'no build'
    if s!='killed': alive+=1; print(s,src[:i].count('\n')+1,n.replace('\n',' ')[:120],flush=True)
print(len(M),'faults,',alive,'not killed')
