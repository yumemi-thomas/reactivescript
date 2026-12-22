import subprocess,sys,os,re
R='/Users/thomas/dev/rx-state.noindex/work/compiler/'
P=[('grouped import','src/kept.rs','use crate::{serve, ast::Expr as _E};\n'),
('import through super','src/check/runs.rs','use super::super::{emit};\n'),
('nested use in a macro','src/uses.rs','fn zz() { println!("{}", crate::app::x()); }\n'),
('json index','src/check/runs.rs','fn zz(v: &J) -> bool { v["k"] == *"id" }\n'),
('json get in closure','src/reads.rs','fn zz(v: &J) -> bool { v.iter().any(|m| m.get("k").is_some()) }\n'),
('json pointer','src/infer.rs','fn zz(v: &J) -> bool { v.pointer("/k").is_some() }\n'),
('node to json','src/check/waits.rs','fn zz(e: &Expr) -> J { e.to_json() }\n'),
('to_value','src/value.rs','fn zz(e: &Expr) -> J { serde_json::to_value(e).unwrap() }\n'),
('lent field','src/check/runs.rs',None),
('owner names checker','src/check/walk.rs','fn zz(c: &Checker) {}\n')]
def run(b,t): 
    o=subprocess.run([b],cwd=R,capture_output=True,text=True,env={**os.environ}).stdout
    return [m for m in re.findall(r'test (\w+) \.\.\. FAILED',o)]
for n,f,t in P:
    s=open(R+f).read()
    if t is None:
        u=re.sub(r'(pub\(super\) struct Runs<.a> \{\n(?:\s*///.*\n)*\s*)(\w)',r'\1pub(super) \2',s,count=1); assert u!=s
    else: u=s+t if not t.startswith('use') else s.replace('\nuse ','\n'+t+'use ',1)
    assert u!=s
    open(R+f,'w').write(u)
    print(n,'| new:',run(sys.argv[1],0),'| old:',run(sys.argv[2],0)); open(R+f,'w').write(s)
