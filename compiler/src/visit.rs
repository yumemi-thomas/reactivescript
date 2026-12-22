//! What a node of the tree (ast.rs) holds, in one place: each part of it in the order the tree lists them (a computed key after its value, an `if`'s declarations after its view), with the names the node binds
//! there. A walk says only what it does at the nodes it is about, and leaves the rest to `parts`. Nothing here decides what
//! runs when: a walk that stops at a closure, an `await` or a nested action says so itself.

use std::borrow::Cow;
use std::collections::HashSet;

use indexmap::IndexSet;

use crate::ast::*;

/// A part of a node.
#[derive(Clone, Copy)]
pub enum Sub<'a> {
    E(&'a Expr),
    /// a record's computed key, `{ [K]: e }`: an imported name, read once where the record is made (02 E-13)
    K(&'a Expr),
    S(&'a [Stmt]),
    D(&'a [Decl]),
    M(&'a [Markup]),
}
/// Takes a part, and the names its node binds in it: a closure's parameters, `catch (x)`, a draft's `d`, a loop's variable.
/// A `let` binds for the rest of its own block (`Stmt::binds`, `scoped`), declarations for the whole of theirs.
pub type Each<'f, 'a> = &'f mut dyn FnMut(Sub<'a>, &[&'a str]);
/// One node.
#[derive(Clone, Copy)]
pub enum Node<'a> {
    E(&'a Expr),
    S(&'a Stmt),
    D(&'a Decl),
    M(&'a Markup),
}
use Sub::{D, E, K, M, S};

fn strs(xs: &[String]) -> Vec<&str> {
    xs.iter().map(String::as_str).collect()
}
impl Expr {
    pub fn parts<'a>(&'a self, f: Each<'_, 'a>) {
        match &self.k {
            // `pre x` reads the source `x`, `use C` the context: names of the node, no parts
            ExprKind::Lit(_) | ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Un { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) | ExprKind::Member { o: e, .. } => f(E(e), &[]),
            ExprKind::Bin { l: a, r: b, .. } | ExprKind::Index { o: a, i: b, .. } => {
                f(E(a), &[]);
                f(E(b), &[]);
            }
            ExprKind::If { c, t, f: e } => [c, t, e].into_iter().for_each(|x| f(E(x), &[])),
            ExprKind::Pre { init, .. } => init.iter().for_each(|x| f(E(x), &[])),
            ExprKind::Await { e, init, .. } => {
                f(E(e), &[]);
                init.iter().for_each(|x| f(E(x), &[]));
            }
            ExprKind::Tpl(ps) => ps.iter().for_each(|p| if let TplPart::Expr(x) = p { f(E(x), &[]) }),
            ExprKind::Call { f: g, args, .. } => {
                f(E(g), &[]);
                args.iter().for_each(|x| f(E(x), &[]));
            }
            ExprKind::Arr(xs) => xs.iter().for_each(|x| f(E(x), &[])),
            ExprKind::Rec(fs) => fs.iter().for_each(|x| match x {
                Field::Kv { v, computed, .. } => {
                    f(E(v), &[]);
                    computed.iter().for_each(|k| f(K(k), &[]));
                }
                Field::Spread(x) => f(E(x), &[]),
            }),
            ExprKind::Catch { e, name, alt, .. } => {
                f(E(e), &[]);
                f(E(alt), &name.iter().map(String::as_str).collect::<Vec<_>>());
            }
            ExprKind::Fn { params, body, stmts, .. } => {
                f(E(body), &strs(params));
                stmts.iter().for_each(|ss| f(S(ss), &strs(params)));
            }
            ExprKind::Draft { seed, body } => {
                f(E(seed), &[]);
                f(S(body), &["d"]);
            }
            ExprKind::ServerFn { params, body, .. } => f(S(body), &strs(params)),
        }
    }
    /// The expressions directly in it: no computed key, and not what is in a block of it.
    pub fn exprs<'a>(&'a self, f: &mut dyn FnMut(&'a Expr)) {
        self.parts(&mut |p, _| if let E(x) = p { f(x) });
    }
}
impl Stmt {
    pub fn parts<'a>(&'a self, f: Each<'_, 'a>) {
        match &self.k {
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                target.path.iter().for_each(|p| if let PathSeg::Expr(x) = p { f(E(x), &[]) });
                f(E(e), &[]);
            }
            StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Throw(e) | StmtKind::Return(Some(e)) => f(E(e), &[]),
            StmtKind::Return(None) | StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            StmtKind::Action(body) => f(S(body), &[]),
            StmtKind::Sif { c, t, f: e } => {
                f(E(c), &[]);
                f(S(t), &[]);
                f(S(e), &[]);
            }
            StmtKind::For { name, e, body } => {
                f(E(e), &[]);
                f(S(body), &[name.as_str()]);
            }
            StmtKind::Try { body, catch_name, handler, fin, .. } => {
                f(S(body), &[]);
                handler.iter().for_each(|b| f(S(b), &catch_name.iter().map(String::as_str).collect::<Vec<_>>()));
                fin.iter().for_each(|b| f(S(b), &[]));
            }
        }
    }
    /// The name it binds for the statements after it.
    pub fn binds(&self) -> Option<&str> {
        if let StmtKind::Let { name, .. } = &self.k { Some(name) } else { None }
    }
    /// The blocks directly in it.
    pub fn blocks(&self) -> Vec<&[Stmt]> {
        let mut out = vec![];
        self.parts(&mut |p, _| if let S(b) = p { out.push(b) });
        out
    }
}
impl Decl {
    pub fn parts<'a>(&'a self, f: Each<'_, 'a>) {
        match self {
            Decl::Source { init: e, .. } | Decl::Provide { e, .. } => f(E(e), &[]),
            Decl::Eq { e, per_row, .. } => {
                f(E(e), &[]);
                per_row.iter().for_each(|r| f(E(&r.xs), &[]));
            }
            Decl::Error { params, msg, .. } => msg.iter().for_each(|e| f(E(e), &strs(params))),
            Decl::Context { dflt, .. } => dflt.iter().for_each(|e| f(E(e), &[])),
            Decl::Effect { inputs, body, .. } => {
                inputs.iter().for_each(|e| f(E(e), &[]));
                f(S(body), &[]);
            }
            Decl::Fn { params, decls, tail, .. } => {
                let names: Vec<&str> = params.iter().map(|p| p.name.as_str()).collect();
                f(D(decls), &names);
                f(E(tail), &names);
            }
            Decl::Component { props, decls, view, .. } => {
                f(D(decls), &[props.as_str()]);
                f(M(view), &[props.as_str()]);
            }
            Decl::Action { params, body, .. } | Decl::Server { params, body, .. } => f(S(body), &strs(params)),
            Decl::Import { .. } | Decl::TypeDecl { .. } => {}
        }
    }
}
impl Markup {
    pub fn parts<'a>(&'a self, f: Each<'_, 'a>) {
        match &self.kind {
            MarkupKind::El { attrs, children, .. } => {
                attrs.iter().for_each(|a| f(E(&a.e), &[]));
                f(M(children), &[]);
            }
            MarkupKind::Read(e) => f(E(e), &[]),
            MarkupKind::Text(_) | MarkupKind::Style(_) => {}
            MarkupKind::Mif { c, t, t_decls, f: e, f_decls } => {
                f(E(c), &[]);
                for (ds, ms) in [(t_decls, t), (f_decls, e)] {
                    f(M(ms), &[]);
                    f(D(ds), &[]);
                }
            }
            MarkupKind::Mfor { name, xs, decls, body } => {
                f(E(xs), &[]);
                f(D(decls), &[name.as_str()]);
                f(M(body), &[name.as_str()]);
            }
            MarkupKind::Mview { params, decls, body, .. } => {
                f(D(decls), &strs(params));
                f(M(body), &strs(params));
            }
            MarkupKind::Loading { on: e, fallback, decls, body } => {
                e.iter().for_each(|e| f(E(e), &[]));
                f(M(fallback), &[]);
                f(D(decls), &[]);
                f(M(body), &[]);
            }
            MarkupKind::Portal { to: e, decls, body } => {
                e.iter().for_each(|e| f(E(e), &[]));
                f(D(decls), &[]);
                f(M(body), &[]);
            }
            MarkupKind::Errored { fallback, decls, body, err_name, .. } => {
                f(M(fallback), &err_name.iter().map(String::as_str).collect::<Vec<_>>());
                f(D(decls), &[]);
                f(M(body), &[]);
            }
        }
    }
}
impl<'a> Node<'a> {
    pub fn parts(self, f: Each<'_, 'a>) {
        match self {
            Node::E(x) => x.parts(f),
            Node::S(x) => x.parts(f),
            Node::D(x) => x.parts(f),
            Node::M(x) => x.parts(f),
        }
    }
    pub fn span(self) -> Span {
        match self {
            Node::E(x) => x.span,
            Node::S(x) => x.span,
            Node::D(x) => x.span(),
            Node::M(x) => x.span,
        }
    }
    /// It, then every node under it, each before what it holds; `false`: not into that one.
    pub fn visit(self, f: &mut dyn FnMut(Node<'a>) -> bool) {
        if f(self) { self.parts(&mut |p, _| p.visit(f)); }
    }
}
impl<'a> Sub<'a> {
    pub fn nodes(self, f: &mut dyn FnMut(Node<'a>)) {
        match self {
            E(x) | K(x) => f(Node::E(x)),
            S(xs) => xs.iter().for_each(|x| f(Node::S(x))),
            D(xs) => xs.iter().for_each(|x| f(Node::D(x))),
            M(xs) => xs.iter().for_each(|x| f(Node::M(x))),
        }
    }
    /// Every node of it, each before what it holds; `false`: not into that one.
    pub fn visit(self, f: &mut dyn FnMut(Node<'a>) -> bool) {
        self.nodes(&mut |n| n.visit(f));
    }
    /// What `f` answers at the first node it answers at.
    pub fn first<T>(self, mut f: impl FnMut(Node<'a>) -> Option<T>) -> Option<T> {
        let mut hit = None;
        self.visit(&mut |n| { if hit.is_none() { hit = f(n); } hit.is_none() });
        hit
    }
    pub fn any(self, mut f: impl FnMut(Node<'a>) -> bool) -> bool {
        self.first(|n| f(n).then_some(())).is_some()
    }
    /// An `await` anywhere in it, a closure's too.
    pub fn awaits(self) -> bool {
        self.any(|n| matches!(n, Node::E(Expr { k: ExprKind::Await { .. }, .. })))
    }
}
impl Program {
    pub fn parts(&self) -> [Sub<'_>; 2] {
        [D(&self.decls), M(&self.view)]
    }
    pub fn visit<'a>(&'a self, f: &mut dyn FnMut(Node<'a>) -> bool) {
        self.parts().into_iter().for_each(|p| p.visit(f));
    }
}

/// `bound`, and what a node binds in one of its parts.
pub fn under<'b>(bound: &'b HashSet<String>, names: &[&str]) -> Cow<'b, HashSet<String>> {
    if names.is_empty() { return Cow::Borrowed(bound); }
    Cow::Owned(bound.iter().cloned().chain(names.iter().map(|n| n.to_string())).collect())
}
/// Each statement of a block, with what is bound where it stands: a `let` binds after itself, not in its own value.
pub fn scoped<'a>(ss: &'a [Stmt], bound: &HashSet<String>, f: &mut dyn FnMut(&'a Stmt, &HashSet<String>)) {
    let mut bound = Cow::Borrowed(bound);
    for s in ss {
        f(s, &bound);
        if let Some(n) = s.binds() { bound.to_mut().insert(n.to_string()); }
    }
}

/// What a node holds, in order: not a record's computed key (an import's name); `paths`: also a write's target path.
pub fn children<'a>(n: Node<'a>, paths: bool) -> Vec<Node<'a>> {
    if let (Node::S(Stmt { k: StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. }, .. }), false) = (n, paths) { return vec![Node::E(e)]; }
    let mut out = vec![];
    n.parts(&mut |p, _| if !matches!(p, K(_)) { p.nodes(&mut |n| out.push(n)) });
    out
}
/// The first thing `next` refuses on the way from `root`, in the order the nodes name one another, with the nodes from
/// `root` to it. `known`: what was found before, kept for the next search. No recursion, since a chain of names may be longer
/// than the stack (CP-9b).
pub fn first_refused<N: Clone + Eq + std::hash::Hash, H: Clone>(root: N, known: &mut std::collections::HashMap<N, Option<H>>, next: &mut dyn FnMut(&N) -> Result<Vec<N>, H>) -> Option<(Vec<N>, H)> {
    let mut path: Vec<(N, std::vec::IntoIter<N>)> = vec![];
    let mut seen: HashSet<N> = HashSet::new();
    let mut at = Some(root);
    loop {
        if let Some(n) = at.take() {
            let hit = match known.get(&n) {
                Some(Some(h)) => Some(h.clone()),
                Some(None) => None,
                None if !seen.insert(n.clone()) => None,
                None => match next(&n) { Ok(ns) => { path.push((n.clone(), ns.into_iter())); None } Err(h) => Some(h) },
            };
            if let Some(h) = hit {
                let nodes: Vec<N> = path.into_iter().map(|(n, _)| n).chain([n]).collect();
                known.extend(nodes.iter().map(|n| (n.clone(), Some(h.clone()))));
                return Some((nodes, h));
            }
        }
        // nothing on the way is refused only once all of it is read: functions may call one another
        let Some((_, rest)) = path.last_mut() else { known.extend(seen.into_iter().map(|n| (n, None))); return None };
        at = rest.next();
        if at.is_none() { path.pop(); }
    }
}
/// SF-3b (2026-12-23): whether an equation's value is a constant, the same in every app and on both sides: literals,
/// operators on them, lists and records of them, and other names that are (`named`).
pub fn constant(e: &Expr, named: &mut dyn FnMut(&str) -> bool) -> bool {
    match &e.k {
        ExprKind::Lit(_) => true,
        ExprKind::Id(n) => named(n),
        ExprKind::Rec(fs) if fs.iter().any(|f| matches!(f, Field::Kv { computed: Some(_), .. })) => false,
        ExprKind::Bin { .. } | ExprKind::Un { .. } | ExprKind::If { .. } | ExprKind::Tpl(_) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Arr(_) | ExprKind::Rec(_) | ExprKind::Spread(_) =>
            children(Node::E(e), false).into_iter().all(|n| matches!(n, Node::E(x) if constant(x, named))),
        _ => false,
    }
}
/// Free identifiers of an expression (`pre:x` for `pre x`), minus names bound inside it.
pub fn free_names(e: &Expr, bound: &HashSet<String>, out: &mut IndexSet<String>) {
    match &e.k {
        ExprKind::Id(n) if !bound.contains(n) => { out.insert(n.clone()); }
        ExprKind::Pre { name, .. } => if !bound.contains(name) { out.insert(format!("pre:{name}")); },
        ExprKind::ServerFn { .. } => {}
        _ => e.parts(&mut |p, names| free_names_part(p, &under(bound, names), out)),
    }
}
pub fn free_names_part(p: Sub, bound: &HashSet<String>, out: &mut IndexSet<String>) {
    match p { E(e) => free_names(e, bound, out), S(ss) => free_names_stmts(ss, bound, out), _ => {} }
}
pub fn free_names_stmts(ss: &[Stmt], bound: &HashSet<String>, out: &mut IndexSet<String>) {
    scoped(ss, bound, &mut |s, bound| {
        match &s.k {
            StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. } if !target.is_ctx() && !bound.contains(&target.name) => { out.insert(target.name.clone()); }
            StmtKind::Refresh(n) | StmtKind::Affects(n) if !bound.contains(n) => { out.insert(n.clone()); }
            _ => {}
        }
        s.parts(&mut |p, names| free_names_part(p, &under(bound, names), out));
    });
}

/// For each statement of a block, whether the name it binds is free in the statements after it, as `free_names_stmts` of
/// the rest reads it — for every statement at once, one backward pass: a name is used after `i` if a later statement names
/// it before one binds it anew (a `let` binds after itself). Each statement's names are read once, with nothing bound
/// around it (`bound` only filters, so that reading is the same). (2026-12-18, CP-9 cost) each `let` read the rest of its
/// block anew: a block of n `let`s was n²/2 statements read, each closure there copying the n names bound — 1,000 named
/// closures took 5.4 s to refuse.
pub fn bound_used_after(ss: &[Stmt]) -> Vec<bool> {
    let mut live: HashSet<String> = HashSet::new();
    let mut out = vec![false; ss.len()];
    for (i, s) in ss.iter().enumerate().rev() {
        if let Some(n) = s.binds() {
            out[i] = live.contains(n);
            live.remove(n);
        }
        let mut own = IndexSet::new();
        free_names_stmts(std::slice::from_ref(s), &HashSet::new(), &mut own);
        live.extend(own);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use std::collections::{BTreeMap, BTreeSet};

    /// Every program of the scenarios, and `KINDS` below, which has what they do not write.
    fn programs() -> Vec<Program> {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../scenarios");
        let mut out = vec![crate::parse::parse_program(KINDS).expect("the test's own program parses")];
        for f in std::fs::read_dir(dir).expect("the scenarios").flatten() {
            let text = std::fs::read_to_string(f.path()).unwrap_or_default();
            for block in text.split("```rx\n").skip(1) {
                let code: String = block.split("```").next().unwrap().lines().filter(|l| !l.starts_with("-- ")).map(|l| format!("{l}\n")).collect();
                out.extend(crate::parse::parse_program(&code));
            }
        }
        out
    }
    const KINDS: &str = r##"import { K, g, log } from "./api"
error Bad(m: string) => `${m}!`
context Theme = "light"
fn f(a, b) {
  c = a
  c + b
}
action go(n) {
  let m = { [K]: n, ...n }
  if (n) { log(1) } else { log(2) }
  for (const x of [n]) { log(x) }
  try { await g(n) -> 0 } catch (e) { log(e) } finally { log(0) }
  action { log(3) }
  let r = g(n) catch (w) => w
  let d2 = draft({ a: 1 }) { d.a := n }
  throw Bad(r)
}
component A(props) {
  source s := 1
  source q = await g(1) -> [1]
  server fn load(id) { return id }
  provide Theme = "dark"
  later = for y in q { z = y + props.n; z }
  effect (s, q) { s := 4 }
  action act(n) {
    guess q[n] := s
    refresh q
    affects q
    return
  }
  t = use Theme
  o = pre s -> 0
  p = pending? s
  u = peek latest s
  z = -s ? `${t}` : q[0]
  h = (v, ...w) => v(w)
  { aa, ...rest } = props.o
  <p class={z} {...props} onClick={() => { go(1); return s }}>text {o}</p>
  <style>.a { color: red }</style>
  if p { <i>{u}</i> } else { <b>{h}</b> }
  for y in later { <u>{y}</u> }
  loading on(s) fallback { <i /> } { <s>{rest}</s> }
  errored fallback (e) { <i>{e.message}</i> } { <s /> }
  portal to(s) { <s /> }
}
"##;

    /// A node is an object with a `k`; a JSON walk knows nothing of `parts`, and misses nothing that is written out.
    fn json_nodes(v: &Value, out: &mut BTreeMap<String, usize>) {
        match v {
            Value::Array(xs) => xs.iter().for_each(|x| json_nodes(x, out)),
            Value::Object(m) => {
                if m.get("k").is_some_and(Value::is_string) { *out.entry(v.to_string()).or_default() += 1; }
                m.values().for_each(|x| json_nodes(x, out));
            }
            _ => {}
        }
    }
    #[test]
    fn every_node_is_visited_once() {
        let mut kinds = BTreeSet::new();
        for p in programs() {
            let (mut want, mut got) = (BTreeMap::new(), BTreeMap::new());
            json_nodes(&p.to_json(), &mut want);
            p.visit(&mut |n| {
                let v = match n { Node::E(x) => x.to_json(), Node::S(x) => x.to_json(), Node::D(x) => x.to_json(), Node::M(x) => x.to_json() };
                kinds.insert(format!("{}:{}", match n { Node::E(_) => "e", Node::S(_) => "s", Node::D(_) => "d", Node::M(_) => "m" }, v["k"].as_str().unwrap_or("?")));
                *got.entry(v.to_string()).or_default() += 1;
                true
            });
            for (node, n) in &want { assert_eq!(got.get(node), Some(n), "visited {:?} of {n} times: {node}", got.get(node)); }
            for node in got.keys() { assert!(want.contains_key(node), "no node of the tree: {node}"); }
        }
        // a kind no program has would be a kind nothing tested
        let names: Vec<&str> = kinds.iter().map(String::as_str).collect();
        assert_eq!(names.join(" "), ALL, "the kinds the programs reach");
    }
    const ALL: &str = "d:action d:component d:context d:effect d:eq d:error d:fn d:import d:provide d:server d:source d:typedecl \
        e:arr e:await e:bin e:call e:catch e:draft e:fn e:id e:if e:index e:latest e:lit e:member e:omit e:peek e:pending e:pre e:rec e:serverfn e:spread e:stylemap e:throw e:tpl e:un e:use \
        m:el m:errored m:loading m:mfor m:mif m:mview m:portal m:read m:style m:text \
        s:action s:affects s:expr s:for s:let s:optimistic s:refresh s:return s:sif s:throw s:try s:write";

    /// `parts` of the node a program's text marks, as `names|text` of each, in order.
    fn parts_of(src: &str, pick: impl Fn(Node) -> bool) -> Vec<String> {
        let p = crate::parse::parse_program(src).unwrap_or_else(|e| panic!("{src}: {}", e.0));
        let mut out = None;
        p.visit(&mut |n| {
            if out.is_none() && pick(n) {
                let mut ps = vec![];
                n.parts(&mut |part, names| {
                    let (mut texts, what) = (vec![], match part { E(_) => "", K(_) => "key ", S(_) => "{} ", D(_) => "decls ", M(_) => "view " });
                    part.nodes(&mut |n| texts.push(n.span().text(src).trim().replace('\n', " ")));
                    ps.push(format!("{what}{}|{}", names.join(","), texts.join("; ")));
                });
                out = Some(ps);
            }
            true
        });
        out.unwrap_or_else(|| panic!("no such node in {src}"))
    }
    macro_rules! holds {
        ($src:expr, $pat:pat, [$($want:expr),* $(,)?]) => {{
            let want: Vec<&str> = vec![$($want),*];
            assert_eq!(parts_of($src, |n| matches!(n, $pat)), want, "{}", $src);
        }};
    }
    macro_rules! e { ($($p:tt)*) => { Node::E(Expr { k: ExprKind::$($p)*, .. }) }; }
    macro_rules! s { ($($p:tt)*) => { Node::S(Stmt { k: StmtKind::$($p)*, .. }) }; }
    macro_rules! m { ($($p:tt)*) => { Node::M(Markup { kind: MarkupKind::$($p)*, .. }) }; }

    #[test]
    fn expressions_hold_their_parts_in_order_and_bind_where_they_do() {
        holds!("x = a + b\n", e!(Bin { .. }), ["|a", "|b"]);
        holds!("x = a[b]\n", e!(Index { .. }), ["|a", "|b"]);
        holds!("x = a ? b : c\n", e!(If { .. }), ["|a", "|b", "|c"]);
        holds!("x = f(a, ...b)\n", e!(Call { .. }), ["|f", "|a", "|...b"]);
        holds!("x = `a${b}c${d}`\n", e!(Tpl(_)), ["|b", "|d"]);
        holds!("x = { [K]: a, b: c, ...d }\n", e!(Rec(_)), ["|a", "key |K", "|c", "|d"]);
        holds!("x = await f(a) -> b\n", e!(Await { .. }), ["|f(a)", "|b"]);
        holds!("x = pre a -> b\n", e!(Pre { .. }), ["|b"]);
        holds!("x = f(e) catch (e) => e\n", e!(Catch { .. }), ["|f(e)", "e|e"]);
        holds!("x = f(e) catch => e\n", e!(Catch { .. }), ["|f(e)", "|e"]);
        holds!("x = (a, ...b) => a\n", e!(Fn { .. }), ["a,b|a"]);
        assert_eq!(parts_of("x = (a, b) => { a(b) }\n", |n| matches!(n, e!(Fn { .. })))[1..], ["{} a,b|a(b)"]);
        holds!("x = draft(d) { d.a := 1 }\n", e!(Draft { .. }), ["|d", "{} d|d.a := 1"]);
        holds!("x = GET(server fn (a) { return a })\n", e!(ServerFn { .. }), ["{} a|return a"]);
    }
    #[test]
    fn statements_hold_their_parts_in_order_and_bind_where_they_do() {
        let a = |body: &str| format!("action go(p) {{\n  {body}\n}}\n");
        holds!(&a("xs[a].b[c] := v"), s!(Write { .. }), ["|a", "|c", "|v"]);
        holds!(&a("guess xs[a] := v"), s!(Optimistic { .. }), ["|a", "|v"]);
        holds!(&a("let x = x"), s!(Let { .. }), ["|x"]);
        holds!(&a("if (a) { f(b) } else { f(c) }"), s!(Sif { .. }), ["|a", "{} |f(b)", "{} |f(c)"]);
        holds!(&a("for (const x of x) { f(x) }"), s!(For { .. }), ["|x", "{} x|f(x)"]);
        holds!(&a("try { f(e) } catch (e) { g(e) } finally { h(e) }"), s!(Try { .. }), ["{} |f(e)", "{} e|g(e)", "{} |h(e)"]);
        holds!(&a("try { f(e) } finally { h(e) }"), s!(Try { .. }), ["{} |f(e)", "{} |h(e)"]);
        holds!(&a("action { f(p) }"), s!(Action(_)), ["{} |f(p)"]);
        holds!(&a("throw p"), s!(Throw(_)), ["|p"]);
    }
    #[test]
    fn declarations_and_markup_hold_their_parts_in_order_and_bind_where_they_do() {
        holds!("fn f(a, b) {\n  c = a\n  c + b\n}\n", Node::D(Decl::Fn { .. }), ["decls a,b|c = a", "a,b|c + b"]);
        holds!("action go(a, b) {\n  f(a)\n}\n", Node::D(Decl::Action { .. }), ["{} a,b|f(a)"]);
        holds!("server fn load(a) {\n  return a\n}\n", Node::D(Decl::Server { .. }), ["{} a|return a"]);
        holds!("error Bad(m) => m\n", Node::D(Decl::Error { .. }), ["m|m"]);
        holds!("component A(props) {\n  a = props.b\n  <p />\n}\n", Node::D(Decl::Component { .. }), ["decls props|a = props.b", "view props|<p />"]);
        holds!("component A() {\n  effect (a, b) { f(a) }\n  <p />\n}\n", Node::D(Decl::Effect { .. }), ["|a", "|b", "{} |f(a)"]);
        let v = |view: &str| format!("component A(props) {{\n  {view}\n}}\n");
        holds!(&v("<p a={b} {...c}>{d}</p>"), m!(El { .. }), ["|b", "|c", "view |{d}"]);
        holds!(&v("for x in x { y = x\n <i>{y}</i> }"), m!(Mfor { .. }), ["|x", "decls x|y = x", "view x|<i>{y}</i>"]);
        holds!(&v("if a { <i /> } else { <b /> }"), m!(Mif { .. }), ["|a", "view |<i />", "decls |", "view |<b />", "decls |"]);
        holds!(&v("errored fallback (e) { <i>{e}</i> } { <b>{e}</b> }"), m!(Errored { .. }), ["view e|<i>{e}</i>", "decls |", "view |<b>{e}</b>"]);
        holds!(&v("loading on(s) fallback { <i /> } { a = b\n <b /> }"), m!(Loading { .. }), ["|s", "view |<i />", "decls |a = b", "view |<b />"]);
        holds!(&v("errored fallback { <i /> } { a = b\n <b /> }"), m!(Errored { .. }), ["view |<i />", "decls |a = b", "view |<b />"]);
        holds!(&v("portal to(a) { a = b\n <b /> }"), m!(Portal { .. }), ["|a", "decls |a = b", "view |<b />"]);
        holds!(&v("if a { b = a\n <i /> } else { c = a\n <b /> }"), m!(Mif { .. }), ["|a", "view |<i />", "decls |b = a", "view |<b />", "decls |c = a"]);
        holds!(&v("<List>{view row (a, b) { c = a\n <b>{b}</b> }}</List>"), m!(Mview { .. }), ["decls a,b|c = a", "view a,b|<b>{b}</b>"]);
        holds!("context Theme: string = a\n", Node::D(Decl::Context { .. }), ["|a"]);
        holds!("component A() {\n  provide Theme = a\n  <p />\n}\n", Node::D(Decl::Provide { .. }), ["|a"]);
        holds!("component A() {\n  source a := b\n  <p />\n}\n", Node::D(Decl::Source { .. }), ["|b"]);
    }
    #[test]
    fn a_let_binds_after_itself() {
        let p = crate::parse::parse_program("action go() {\n  f(x)\n  let x = x\n  f(x)\n  let y = x\n  f(y)\n}\n").ok().unwrap();
        let Decl::Action { body, .. } = &p.decls[0] else { panic!() };
        let mut seen = vec![];
        scoped(body, &HashSet::from(["p".to_string()]), &mut |_, bound| { let mut b: Vec<_> = bound.iter().cloned().collect(); b.sort(); seen.push(b.join(",")); });
        assert_eq!(seen, ["p", "p", "p,x", "p,x", "p,x,y"]);
    }
}
