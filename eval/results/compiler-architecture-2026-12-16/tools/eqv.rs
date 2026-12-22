//! scratch: the walks before the visitor against those after it, on every node of every program given.
use crate::ast::*;
use crate::old;
use crate::visit::{Node, Sub};
use indexmap::{IndexMap, IndexSet};
use std::collections::{BTreeMap, HashMap, HashSet};

fn sorted(x: &HashSet<String>) -> Vec<String> { let mut v: Vec<_> = x.iter().cloned().collect(); v.sort(); v }
struct T { n: BTreeMap<&'static str, (usize, usize, usize)>, shown: HashMap<&'static str, usize> }
impl T {
    /// counts: compared, of them with something in the answer, different
    fn same(&mut self, what: &'static str, a: String, b: String, at: &str) {
        let e = self.n.entry(what).or_default();
        e.0 += 1;
        if a == "true" || a.len() > 5 { e.1 += 1; }
        if a != b { e.2 += 1; let s = self.shown.entry(what).or_default(); *s += 1; if *s < 3 { let i = a.bytes().zip(b.bytes()).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len())); let cut = |s: &str| s.chars().skip(i.saturating_sub(160)).take(260).collect::<String>(); println!("DIFF {what}\n  old {}\n  new {}\n  at {}", cut(&a), cut(&b), at.chars().take(200).collect::<String>()); } }
    }
}
/// the new one also gives a computed key's: taken out again
fn k_out(k: &Expr, v: &mut Vec<(u32, u32)>) { Sub::E(k).visit(&mut |n| { let s = n.span(); if let Some(i) = v.iter().position(|x| *x == (s.start, s.end)) { v.remove(i); } true }) }
fn bounds(names: &IndexSet<String>) -> Vec<HashSet<String>> {
    let names: Vec<String> = names.iter().map(|n| n.trim_start_matches("pre:").to_string()).collect();
    let mut v = vec![HashSet::new()];
    for n in names.iter().take(3) { v.push(HashSet::from([n.clone()])); }
    if names.len() > 1 { v.push(names.into_iter().collect()); }
    v
}
fn expr<'a>(e: &'a Expr, src: &str, t: &mut T) {
    let at = e.span.text(src);
    let mut free = IndexSet::new();
    old::reads::free_names(e, &HashSet::new(), &mut free);
    for b in bounds(&free) {
        let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
        old::reads::free_names(e, &b, &mut x); crate::visit::free_names(e, &b, &mut y);
        t.same("free_names", format!("{x:?}"), format!("{y:?}"), at);
        let (mut x, mut xc, mut y, mut yc) = (IndexSet::new(), IndexSet::new(), IndexSet::new(), IndexSet::new());
        old::reads::write_reads(e, &b, &mut x, &mut xc); crate::reads::write_reads(e, &b, &mut y, &mut yc);
        t.same("write_reads", format!("{x:?}{xc:?}"), format!("{y:?}{yc:?}"), at);
        for k in 0..3 {
            let is = |x: &Expr| k == 1 && matches!(&x.k, ExprKind::Id(n) if n.len() % 2 == 0);
            let yes = |_: &str| k == 1; let rep = |_: &Expr| k == 2;
            let (mut x, mut y) = (IndexMap::new(), IndexMap::new());
            old::reads::effect_reads(e, &b, &mut x, &old::reads::ReadPreds { is_fn: &is, is_source: &yes, is_replaced: &rep });
            crate::reads::effect_reads(e, &b, &mut y, &crate::reads::ReadPreds { is_fn: &is, is_source: &yes, is_replaced: &rep });
            t.same("effect_reads", format!("{x:?}"), format!("{y:?}"), at);
        }
        let locals: HashMap<String, IndexSet<String>> = free.iter().skip(1).take(2).map(|n| (n.clone(), IndexSet::from([format!("L{n}")]))).collect();
        for locals in [HashMap::new(), locals] {
            let (bi, pr) = (|_: &str| true, |_: &Expr| false);
            let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
            old::reads::flows(e, &b, &locals, &old::reads::Look { builtin: &bi, prim: &pr }, &mut x);
            crate::reads::flows(e, &b, &locals, &crate::reads::Look { builtin: &bi, prim: &pr }, &mut y);
            t.same("flows", format!("{x:?}"), format!("{y:?}"), at);
        }
    }
    t.same("returns_closure", old::reads::returns_closure(e).to_string(), crate::reads::returns_closure(e).to_string(), at);
    t.same("contains_fn", old::reads::contains_fn(e).to_string(), crate::reads::contains_fn(e).to_string(), at);
    let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
    old::reads::reads_outside_peek(old::reads::Node::E(e), &mut x); crate::reads::reads_outside_peek(Node::E(e), &mut y);
    t.same("reads_outside_peek", format!("{x:?}"), format!("{y:?}"), at);
    let (mut x, mut y) = (vec![], vec![]);
    old::reads::method_calls(e, &mut x); crate::reads::method_calls(e, &mut y);
    t.same("method_calls", format!("{x:?}"), format!("{y:?}"), at);
    let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
    old::reads::rooted_reads(e, &mut x); crate::reads::rooted_reads(e, &mut y);
    t.same("rooted_reads", format!("{x:?}"), format!("{y:?}"), at);
    let j = e.to_json();
    for me in ["", "note"] {
        let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
        old::json::deps(&j, me, &mut x); crate::emit::deps(Sub::E(e), me, &mut y);
        t.same("deps", format!("{x:?}"), format!("{y:?}"), at);
    }
    t.same("has_await", old::json::has_await_json(&j).to_string(), Sub::E(e).awaits().to_string(), at);
    t.same("free_ids", format!("{:?}", old::json::free_ids(e)), format!("{:?}", crate::project::free_ids(e)), at);
    let later: HashSet<*const Expr> = { let mut v = HashSet::new(); Sub::E(e).visit(&mut |n| { if let Node::E(x) = n { if matches!(x.k, ExprKind::Call { .. }) && x.span.start % 3 == 0 { v.insert(x as *const Expr); } } true }); v };
    for l in [HashSet::new(), later] {
        for tail in [false, true] { t.same("awaits", format!("{:?}", old::awaits::non_tail_awaits(e, tail, &l)), format!("{:?}", crate::awaits::non_tail_awaits(e, tail, &l)), at); }
        t.same("catches", format!("{:?}", old::awaits::inner_catches(e, &l)), format!("{:?}", crate::awaits::inner_catches(e, &l)), at);
    }
    t.same("plain_uses", format!("{:?}", old::infer::plain_uses(e)), format!("{:?}", crate::infer::plain_uses(e)), at);
    t.same("kept::flat", old::kept::flat(e).to_string(), crate::kept::flat(e).to_string(), at);
}
fn block(ss: &[Stmt], src: &str, t: &mut T) {
    let at = ss.first().map_or("", |s| s.span.text(src));
    let mut free = IndexSet::new();
    old::reads::free_names_stmts(ss, &HashSet::new(), &mut free);
    for b in bounds(&free) {
        let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
        old::reads::free_names_stmts(ss, &b, &mut x); crate::visit::free_names_stmts(ss, &b, &mut y);
        t.same("free_names_stmts", format!("{x:?}"), format!("{y:?}"), at);
        let (mut x, mut y) = (IndexMap::new(), IndexMap::new());
        let (no, n2, n3) = (|_: &Expr| false, |_: &str| true, |_: &Expr| false);
        old::reads::stmts_reads(ss, &b, &mut x, &old::reads::ReadPreds { is_fn: &no, is_source: &n2, is_replaced: &n3 });
        crate::reads::stmts_reads(ss, &b, &mut y, &crate::reads::ReadPreds { is_fn: &no, is_source: &n2, is_replaced: &n3 });
        t.same("stmts_reads", format!("{x:?}"), format!("{y:?}"), at);
        let (bi, pr) = (|_: &str| true, |_: &Expr| false);
        let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
        let (mut b1, mut b2, mut l1) = (b.clone(), b.clone(), HashMap::from([("note".to_string(), IndexSet::from(["L".to_string()]))]));
        let mut l2 = l1.clone();
        old::reads::flows_returns(ss, &mut b1, &mut l1, &old::reads::Look { builtin: &bi, prim: &pr }, &mut x);
        crate::reads::flows_returns(ss, &mut b2, &mut l2, &crate::reads::Look { builtin: &bi, prim: &pr }, false, &mut y);
        t.same("flows_returns", format!("{x:?}"), format!("{y:?}"), at);
        let bound = sorted(&b);
        t.same("kept", { let k = old::kept::kept(ss, &bound, &|_| false); kept(&k.params, &k.sites, &k.fns) }, { let k = crate::kept::kept(ss, &bound, &|_| false); kept(&k.params, &k.sites, &k.fns) }, at);
        let some = |n: &str| n.len() % 2 == 0;
        for (action, inferred) in [(true, false), (false, true), (false, false)] {
            let pt = vec![Some("any".to_string()); bound.len()];
            let (f, g) = old::infer::run_findings(ss, action, &bound, inferred, &old::infer::RunOpts { ptypes: pt.clone(), answered: Some(&some), stateful: Some(&|_| true) });
            let (f2, g2) = crate::infer::run_findings(ss, action, &bound, inferred, &crate::infer::RunOpts { ptypes: pt, answered: Some(&some), stateful: Some(&|_| true) });
            t.same("run_findings", format!("{f:?}"), format!("{f2:?}"), at);
            t.same("run_facts", sets(format!("{g:?}")), sets(format!("{g2:?}")), at);
        }
    }
    t.same("inferred_action", format!("{:?}", old::infer::inferred_action(ss)), format!("{:?}", crate::infer::inferred_action(ss)), at);
}
/// a printed HashSet has no order
fn sets(s: String) -> String {
    let mut out = String::new(); let mut rest = s.as_str();
    while let Some(i) = ["paired: {", "waited: {", "guessed: {"].iter().filter_map(|k| rest.find(k).map(|i| i + k.len())).min() {
        out.push_str(&rest[..i]); rest = &rest[i..];
        let j = rest.find('}').unwrap(); let mut v: Vec<&str> = rest[..j].split(if rest.starts_with('(') { "), " } else { ", " }).map(|x| x.trim_end_matches(')')).collect(); v.sort(); out.push_str(&v.join(", ")); rest = &rest[j..];
    }
    out + rest
}
fn kept(p: &HashSet<String>, s: &HashSet<*const Stmt>, f: &HashMap<*const Expr, HashSet<String>>) -> String {
    let mut s: Vec<_> = s.iter().map(|x| *x as usize).collect(); s.sort();
    let mut f: Vec<_> = f.iter().map(|(k, v)| (*k as usize, sorted(v))).collect(); f.sort();
    let mut p = sorted(p); p.dedup();
    format!("{p:?}{s:?}{f:?}")
}
fn program(p: &Program, src: &str, t: &mut T) {
    let u = |p: &HashSet<String>| sorted(p);
    let (a, b) = (old::json::usage(&[p], &[]), crate::emit::usage(&[p], &[]));
    t.same("usage", format!("{:?}{:?}{:?}{:?}", u(&a.optimistic), u(&a.plain), u(&a.paths), u(&a.prev_of)), format!("{:?}{:?}{:?}{:?}", u(&b.optimistic), u(&b.plain), u(&b.paths), u(&b.prev_of)), src);
    let (mut x, mut y) = (HashMap::new(), HashMap::new());
    old::reads::arg_calls(&p.to_json(), &mut x); p.visit(&mut |n| crate::reads::arg_calls(n, &mut y));
    let s = |m: HashMap<String, Vec<(String, usize)>>| { let mut v: Vec<_> = m.into_iter().collect(); v.sort(); format!("{v:?}") };
    t.same("arg_calls", s(x), s(y), src);
    let order = |p: &Program, f: &dyn Fn(&Program, &mut dyn FnMut(Span))| { let mut v = vec![]; f(p, &mut |s| v.push((s.start, s.end))); v.sort(); format!("{v:?}") };
    t.same("spans::walk", order(p, &|p, f| old::spans::walk(p, f)), { let mut v: Vec<(u32, u32)> = vec![]; crate::spans::walk(p, &mut |s| v.push((s.start, s.end))); p.visit(&mut |n| { n.parts(&mut |q, _| if let Sub::K(k) = q { k_out(k, &mut v) }); true }); v.sort(); format!("{v:?}") }, src);
    t.same("check_spans", format!("{:?}", old::spans::check_spans(src, p)), format!("{:?}", crate::spans::check_spans(src, p)), src);
    let mut view = |ms: &[Markup]| { let (mut x, mut y) = (vec![], vec![]); old::reads::submit_buttons(ms, &mut x); crate::check::submit_buttons(ms, &mut y);
        t.same("submit_buttons", format!("{:?}", x.iter().map(|a| a.as_ptr()).collect::<Vec<_>>()), format!("{:?}", y.iter().map(|a| a.as_ptr()).collect::<Vec<_>>()), src); };
    p.parts().into_iter().for_each(|q| if let Sub::M(ms) = q { view(ms) });
    p.visit(&mut |n| { n.parts(&mut |q, _| if let Sub::M(ms) = q { view(ms) }); true });
    p.visit(&mut |n| {
        match n {
            Node::E(e) => expr(e, src, t),
            Node::D(Decl::Fn { params, decls, tail, .. }) => {
                let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
                old::reads::free_names_decls(decls, tail, &HashSet::new(), &mut x); crate::reads::free_names_decls(decls, tail, &HashSet::new(), &mut y);
                t.same("free_names_decls", format!("{x:?}"), format!("{y:?}"), src);
                let (bi, pr) = (|_: &str| true, |_: &Expr| false);
                let (mut x, mut y) = (IndexSet::new(), IndexSet::new());
                old::reads::flows_fn(params, decls, tail, &old::reads::Look { builtin: &bi, prim: &pr }, &mut x); crate::reads::flows_fn(params, decls, tail, &crate::reads::Look { builtin: &bi, prim: &pr }, &mut y);
                t.same("flows_fn", format!("{x:?}"), format!("{y:?}"), src);
            }
            _ => {}
        }
        n.parts(&mut |q, _| if let Sub::S(ss) = q { block(ss, src, t) });
        true
    });
}
pub fn main() {
    let mut t = T { n: BTreeMap::new(), shown: HashMap::new() };
    let (mut seen, mut read) = (HashSet::new(), 0);
    for f in std::env::args().skip(1) {
        let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
        fn texts(v: &serde_json::Value, out: &mut Vec<String>) { match v {
            serde_json::Value::Object(o) => for (k, x) in o { if k.ends_with(".rx") && !k.ends_with(".d.rx") { if let Some(s) = x.as_str() { out.push(s.to_string()); } } texts(x, out); },
            serde_json::Value::Array(xs) => xs.iter().for_each(|x| texts(x, out)), _ => {} } }
        let mut out = vec![]; texts(&v, &mut out);
        for s in out { if seen.insert(s.clone()) { if let Ok(p) = crate::parse::parse_program(&s) { read += 1; program(&p, &s, &mut t); } } }
    }
    println!("{read} programs");
    let mut bad = 0;
    for (k, (n, full, d)) in &t.n { bad += d; println!("{k:20} {n:>9} compared, {full:>9} with an answer, {d} different"); }
    std::process::exit((bad > 0) as i32);
}
