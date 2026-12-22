"""Plants one fault at a time in the converted walks (in a copy), rebuilds, and compares with the unfaulted binary on the corpus. usage: mutrules.py [from]"""
import subprocess,shutil,os,sys,re
r='/Users/thomas/dev/rx-refactor.noindex/'; d=r+'mut2'
shutil.rmtree(d,ignore_errors=True); os.makedirs(d); subprocess.run(f'git -C {r}work archive HEAD compiler | tar x -C {d}',shell=True,check=True)
env={**os.environ,'CARGO_NET_OFFLINE':'true','CARGO_TARGET_DIR':r+'muttarget2'}
def build():
    o=subprocess.run(['cargo','build','--release','--bin','rxc'],cwd=d+'/compiler',env=env,capture_output=True,text=True); return o.returncode==0, o.stderr
ok,e=build(); assert ok,e; good=r+'bin/mut-base'; shutil.copy(r+'muttarget2/release/rxc',good)
v,c,e,i,k,p,a='visit.rs','check.rs','emit.rs','infer.rs','kept.rs','project.rs','awaits.rs'
M=[
 (v,'free_names_part(p, &under(bound, names), out)),\n    }\n}','free_names_part(p, bound, out)),\n    }\n}','free_names: closure/catch/draft names not bound'),
 (v,'s.parts(&mut |p, names| free_names_part(p, &under(bound, names), out));','s.parts(&mut |p, _| free_names_part(p, bound, out));','free_names_stmts: for/catch names not bound'),
 (v,'        ExprKind::ServerFn { .. } => {}\n        _ => e.parts','        _ => e.parts','free_names: into a server fn'),
 (v,'StmtKind::Refresh(n) | StmtKind::Affects(n) if !bound.contains(n) => { out.insert(n.clone()); }','','free_names_stmts: refresh/affects lost'),
 (v,'if !matches!(p, K(_)) { p.nodes','{ p.nodes','children: a computed key'),
 (c,'if let Sub::E(x) = p { write_reads(x, &under(bound, ns), names, callees) }','if let Sub::E(x) = p { write_reads(x, bound, names, callees) }','write_reads: names not bound'),
 (c,'ExprKind::ServerFn { .. } | ExprKind::Fn { stmts: Some(_), .. } => {}','ExprKind::ServerFn { .. } => {}','write_reads: into a statement closure'),
 (c,'if let Sub::E(x) = q { effect_reads(x, &under(bound, ns), out, p) }','if let Sub::E(x) = q { effect_reads(x, bound, out, p) }','effect_reads: catch name not bound'),
 (c,'if iter { called_reads_now(a, bound, out, p) } else { go(a, out) }','go(a, out)','effect_reads: closures called now'),
 (c,'Sub::S(b) => stmts_reads(b, &under(bound, ns), out, p),','Sub::S(b) => stmts_reads(b, bound, out, p),','stmts_reads: for/catch names not bound'),
 (c,'            ExprKind::Fn { params, body, .. } => effect_reads(body, &under(bound','            ExprKind::Fn { params, body, .. } if false => effect_reads(body, &under(bound','stmts_reads: a functional write'),
 (c,'StmtKind::Action(_) => false,\n            _ => s.blocks','_ => s.blocks','returns_closure: into an inline action'),
 (c,'for n in &names { if ls.contains_key(*n) { ls.to_mut().remove(*n); } }','','flows: a name keeps the local it shadows'),
 (c,"matches!(e.k, ExprKind::Draft { .. }), out),",'false, out),','flows: a draft answers nothing'),
 (c,'else { for n in names { locals.remove(*n); bound.insert(n.to_string()); } }','','flows_returns: catch name'),
 (c,'if let StmtKind::For { name, e, .. } = &s.k { holds(e, &mut bound, &mut locals, name); }','if false {}','flows_returns: for name'),
 (c,'ExprKind::Bin { op, .. } if !matches!(op.as_str(), "??" | "||" | "&&") => {}\n        ExprKind::If { t','ExprKind::If { t','flows: an operator answers its operands'),
 (c,'if matches!(e.k, ExprKind::Peek(_) | ExprKind::Fn { .. }) { return; }\n    if let ExprKind::Call','if let ExprKind::Call','method_calls: into a closure'),
 (c,'            MarkupKind::Loading { body, .. } | MarkupKind::Errored { body, .. } => { submit_buttons(body, out); continue; }\n','','submit_buttons: into a fallback'),
 (c,'matches!(n, Node::M(_)) });\n    out','false });\n    out','elements: only the outermost'),
 (c,'_ => st.blocks().into_iter().for_each(|b| self.osw_direct(b, env, read)),','_ => {}','osw_direct: blocks'),
 (c,'env, &under(&locals, names), &derived, said)','env, &locals, &derived, said)','relay_walk: catch name'),
 (c,'_ => s.blocks().into_iter().for_each(|b| returned_scoped(b, &v, out)),','_ => {}','returned_scoped: blocks'),
 (c,'ExprKind::Await { .. } | ExprKind::Latest(_) | ExprKind::Use(_) | ExprKind::Pre { .. }, .. })));','ExprKind::Await { .. } | ExprKind::Latest(_) | ExprKind::Use(_), .. })));','constant_eq: pre'),
 (c,'.or_else(|| used(Sub::E(tail)))','','use in a fn\'s answer'),
 (e,'if Some(name.as_str()) != me =>','=>','usage: pre of itself'),
 (e,'if !target.path.is_empty() { u.paths','if false { u.paths','usage: a path write'),
 (e,'=> next = Some(name),','=> {}','usage: whose equation'),
 (e,'if name != self_name =>','=>','deps: pre of itself'),
 (e,'            Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) => { out.insert(target.name.clone()); }\n','','deps: a written name'),
 (p,'!matches!(n, Node::E(Expr { k: ExprKind::Pre { .. }, .. }))','true','free_ids: into pre'),
 (i,'ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Pre','ExprKind::Latest(_) | ExprKind::Pre','later: pending?'),
 (i,'ExprKind::Pre { .. } | ExprKind::Peek(_))\n}','ExprKind::Peek(_))\n}','later: pre'),
 (i,'ExprKind::Pre { .. } | ExprKind::Peek(_))\n}','ExprKind::Pre { .. })\n}','later: peek'),
 (i,'ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending','ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending','later: a closure'),
 (i,'ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending','ExprKind::ServerFn { .. } | ExprKind::Pending','later: a draft'),
 (i,'StmtKind::Action(_) => {}\n                _ => s.blocks()','_ => s.blocks()','infer go: into an inline action'),
 (i,'_ => s.blocks().into_iter().for_each(|b| uses_in_body(b, &st, &sh, out)),','_ => {}','uses_in_body: blocks'),
 (i,'index(i); x = o;','x = o;','rooted: an index\'s own reads'),
 (i,'ExprKind::Await { .. } | ExprKind::Throw(_) => {}\n        _ => if !later','ExprKind::Throw(_) => {}\n        _ => if !later','uses_in: what an await answers'),
 (k,'if let Sub::E(x) | Sub::K(x) = p','if let Sub::K(x) = p','kept: parts'),
 (a,'"||" => when(l, true, false)','"||" => when(l, false, false)','awaits: || guard'),
 (a,'(f, true, when(c, true, false))','(f, true, when(c, false, false))','awaits: else guard'),
 (a,'(t, true, when(c, false, false))','(t, false, when(c, false, false))','awaits: a branch answers'),
 (a,'"??" => when(l, false, true)','"??" => g.to_vec()','awaits: ?? guard'),
]
start=int(sys.argv[1]) if len(sys.argv)>1 else 0; bad=0
for n,(f,x,z,what) in enumerate(M):
    if n<start: continue
    q=f'{d}/compiler/src/{f}'; s=open(q).read()
    if s.count(x)!=1: print(n,'NOT PLANTED',s.count(x),what,flush=True); bad+=1; continue
    open(q,'w').write(s.replace(x,z)); ok,er=build()
    if not ok: print(n,'no build',what,re.findall(r'error[^\n]*',er)[:1],flush=True); bad+=1
    else:
        o=subprocess.run(['node','ref/compare.mjs',good,r+'muttarget2/release/rxc',r+'corpus/nodes.json',r+'corpus/scenarios.json','--show','1','--jobs','5'],cwd=r+'work',capture_output=True,text=True).stdout
        m=re.search(r'(\d+) differences',o); hit=m and int(m.group(1))
        ex=re.search(r'DIFF[^\n]*',o)
        print(n,'caught' if hit else 'SURVIVED',what,hit,ex and ex.group(0)[:90],flush=True); bad+=not hit
    open(q,'w').write(s)
print(len(M),'faults;',bad,'not caught or not planted')
