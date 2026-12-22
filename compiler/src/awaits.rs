//! R-1 / 07 §3 (`ref/src/awaits.ts`): the awaits of an equation that are not its result, each with the conditions under
//! which the equation reaches it (E-11: an arm not selected is not demanded, so its flight is not asked). The compiler
//! hoists each into its own async node, asked only while its guards hold; the equation reads it where the `await` was.

use crate::ast::{asks_together, Asks, Expr, ExprKind, Markup, MarkupKind, Stmt, StmtKind, PROMISE_ALL};
use crate::locals::first;
use crate::visit::{children, free_names, free_names_stmts, Node};
use indexmap::IndexSet;
use std::collections::{HashMap, HashSet};

/// 07 §3: the calls that answer later (the checker's: a `fn` whose own body awaits, an import whose value is pending).
/// Each is lifted as an `await` of it would be: its own flight wherever it is not the equation's result.
pub type Later = HashSet<*const Expr>;

#[derive(Clone, Copy)]
pub struct Guard<'a> {
    pub e: &'a Expr,
    pub neg: bool,
    pub nullish: bool,
}
pub struct Hoisted<'a> {
    /// an `ExprKind::Await`, or an `ExprKind::Call` that answers later
    pub node: &'a Expr,
    pub guards: Vec<Guard<'a>>,
}

fn with<'a>(g: &[Guard<'a>], x: Guard<'a>) -> Vec<Guard<'a>> {
    let mut v = g.to_vec();
    v.push(x);
    v
}

/// `tail = false`: every await of `root` — a reader of a view, an effect's input or a provision, whose expression is not an
/// equation's own memo, so even its result-position `await` is a flight of its own (07 §3).
pub fn non_tail_awaits<'a>(root: &'a Expr, tail: bool, later: &Later) -> Vec<Hoisted<'a>> {
    let mut out = vec![];
    walk(Node::E(root), tail, &[], later, &mut out);
    out
}

/// The operands of a choice or an operator, each with whether `x` answers it as it is (a branch's own answer), and the
/// conditions under which it runs.
fn guarded<'a>(x: &'a Expr, g: &[Guard<'a>]) -> Vec<(&'a Expr, bool, Vec<Guard<'a>>)> {
    let when = |e: &'a Expr, neg, nullish| with(g, Guard { e, neg, nullish });
    match &x.k {
        ExprKind::If { c, t, f } => vec![(c, false, g.to_vec()), (t, true, when(c, false, false)), (f, true, when(c, true, false))],
        ExprKind::Bin { op, l, r } => {
            let right = match op.as_str() { "&&" => when(l, false, false), "||" => when(l, true, false), "??" => when(l, false, true), _ => g.to_vec() };
            vec![(l, false, g.to_vec()), (r, false, right)]
        }
        _ => vec![],
    }
}

fn walk<'a>(n: Node<'a>, tail: bool, g: &[Guard<'a>], later: &Later, out: &mut Vec<Hoisted<'a>>) {
    if let Node::E(x) = n {
        // innermost first: an operand's own flight is made before the one that reads it (`{load(load(id))}`)
        if matches!(x.k, ExprKind::Call { .. }) && later.contains(&(x as *const Expr)) {
            for c in children(n, false) {
                walk(c, false, g, later, out);
            }
            if !tail {
                out.push(Hoisted { node: x, guards: g.to_vec() });
            }
            return;
        }
        match &x.k {
            ExprKind::Await { e, init, .. } => {
                // R-io-5b: the asks given to `Promise.all`, or mapped for a JS function that waits for them, are this flight's,
                // not one each and not a value of their own: what they are asked with may wait
                let all = matches!(&e.k, ExprKind::Call { f, .. } if matches!(&f.k, ExprKind::Id(n) if n == PROMISE_ALL));
                let asked = |a: &'a Expr| -> Vec<&'a Expr> { match asks_together(a) {
                    Some(Asks::Each(each)) if all => each.iter().collect(),
                    Some(Asks::Map(list, _)) => vec![list],
                    _ => vec![],
                } };
                match &e.k {
                    ExprKind::Call { f, args, .. } if args.iter().any(|a| !asked(a).is_empty()) => {
                        walk(Node::E(f), false, g, later, out);
                        for a in args {
                            let each = asked(a);
                            if each.is_empty() { walk(Node::E(a), false, g, later, out); }
                            each.into_iter().flat_map(|x| children(Node::E(x), false)).for_each(|c| walk(c, false, g, later, out));
                        }
                    }
                    _ => walk(Node::E(e), false, g, later, out),
                }
                if let Some(i) = init {
                    walk(Node::E(i), false, g, later, out);
                }
                if !tail {
                    out.push(Hoisted { node: x, guards: g.to_vec() });
                }
                return;
            }
            ExprKind::If { .. } | ExprKind::Bin { .. } => {
                guarded(x, g).into_iter().for_each(|(e, answer, g)| walk(Node::E(e), tail && answer, &g, later, out));
                return;
            }
            ExprKind::Catch { e, alt, .. } => {
                walk(Node::E(e), tail, g, later, out);
                walk(Node::E(alt), false, g, later, out);
                return;
            }
            // a closure's body runs later; a draft's statements are its own
            ExprKind::Fn { .. } | ExprKind::Draft { .. } => return,
            _ => {}
        }
    }
    for c in children(n, false) {
        walk(c, false, g, later, out);
    }
}

/// 07 §3: the expressions a region's own view reads — readers, attributes (not handlers), `if` conditions, `for` collections,
/// `loading on(…)` and fallbacks, `portal to(…)` — but not its sub-regions', which are hoisted where they are set up. An
/// `errored` fallback binds its error, so it stays out.
pub fn view_readers(ms: &[Markup]) -> Vec<&Expr> {
    let mut out = vec![];
    for m in ms {
        match &m.kind {
            MarkupKind::Read(e) => out.push(e),
            MarkupKind::El { attrs, children, .. } => {
                out.extend(attrs.iter().filter(|a| !is_handler(&a.name)).map(|a| &a.e));
                out.extend(view_readers(children));
            }
            MarkupKind::Mif { c, .. } => out.push(c),
            MarkupKind::Mfor { xs, .. } => out.push(xs),
            MarkupKind::Mview { .. } => {}
            MarkupKind::Loading { on, fallback, .. } => {
                out.extend(on.iter());
                out.extend(view_readers(fallback));
            }
            MarkupKind::Portal { to, .. } => out.extend(to.iter()),
            _ => {}
        }
    }
    out
}

/// `/^on[A-Z:]/`, or `ref` (called once with the element, 07 §4)
pub fn is_handler(name: &str) -> bool {
    let b = name.as_bytes();
    name == "ref" || (b.len() > 2 && b[0] == b'o' && b[1] == b'n' && (b[2].is_ascii_uppercase() || b[2] == b':'))
}

/// R-f-4 inside an equation: each `x catch alt` that is not the equation's result and holds no `await` — hoisted into one
/// boundary of its own, made once beside the equation, instead of a new boundary on every run of the equation's memo.
/// Its guards are the conditions under which the equation reaches it. Closures and drafts keep theirs.
pub fn inner_catches<'a>(root: &'a Expr, later: &Later) -> Vec<Hoisted<'a>> {
    let mut out = vec![];
    walk_catch(Node::E(root), true, &[], later, &mut out);
    out
}

fn walk_catch<'a>(n: Node<'a>, root: bool, g: &[Guard<'a>], later: &Later, out: &mut Vec<Hoisted<'a>>) {
    if let Node::E(x) = n {
        match &x.k {
            ExprKind::Catch { e, alt, .. } => {
                if root {
                    walk_catch(Node::E(e), false, g, later, out);
                    walk_catch(Node::E(alt), false, g, later, out);
                } else if !has_await(x, later) {
                    out.push(Hoisted { node: x, guards: g.to_vec() });
                }
                return;
            }
            ExprKind::If { .. } | ExprKind::Bin { .. } => {
                guarded(x, g).into_iter().for_each(|(e, _, g)| walk_catch(Node::E(e), false, &g, later, out));
                return;
            }
            ExprKind::Fn { .. } | ExprKind::Draft { .. } | ExprKind::Await { .. } | ExprKind::Pre { .. } => return,
            _ => {}
        }
    }
    for c in children(n, false) {
        walk_catch(c, false, g, later, out);
    }
}

fn has_await(x: &Expr, later: &Later) -> bool {
    let mut hit = false;
    fn go(n: Node<'_>, later: &Later, hit: &mut bool) {
        if *hit { return; }
        if let Node::E(x) = n {
            if later.contains(&(x as *const Expr)) { *hit = true; return; }
            match &x.k {
                ExprKind::Await { .. } | ExprKind::Pre { .. } => { *hit = true; return; }
                ExprKind::Fn { .. } => return,
                _ => {}
            }
        }
        for c in children(n, false) { go(c, later, hit); }
    }
    go(Node::E(x), later, &mut hit);
    hit
}

struct Held<'a> {
    inits: Vec<&'a Expr>,
    reads: Vec<&'a Expr>,
    escapes: bool,
}
/// What a statement asks before any `catch` of it.
fn uncaught(e: &Expr) -> &Expr {
    if let ExprKind::Catch { e, .. } = &e.k { e } else { e }
}
fn held_in<'a>(ss: &'a [Stmt], outer: &HashMap<&'a str, usize>, shadow: Option<&str>, all: &mut Vec<Held<'a>>) {
    let none = HashSet::new();
    let mut env = outer.clone();
    if let Some(n) = shadow { env.remove(n); }
    for s in ss {
        let mut uses = IndexSet::new();
        let top = match &s.k {
            StmtKind::Let { e, .. } => Some(first(e)),
            StmtKind::Expr(e) | StmtKind::Return(Some(e)) => Some(e),
            _ => None,
        };
        match (&s.k, top) {
            (StmtKind::Sif { c, t, f }, _) => {
                free_names(c, &none, &mut uses);
                held_in(t, &env, None, all);
                held_in(f, &env, None, all);
            }
            (StmtKind::For { name, e, body }, _) => {
                free_names(e, &none, &mut uses);
                held_in(body, &env, Some(name), all);
            }
            (StmtKind::Try { body, handler, catch_name, fin, .. }, _) => {
                held_in(body, &env, None, all);
                if let Some(h) = handler { held_in(h, &env, catch_name.as_deref(), all); }
                if let Some(f) = fin { held_in(f, &env, None, all); }
            }
            (_, Some(top)) => match &uncaught(top).k {
                ExprKind::Await { e: x, init, .. } if matches!(x.k, ExprKind::Id(_)) => {
                    if let ExprKind::Id(n) = &x.k { if let Some(&i) = env.get(n.as_str()) { all[i].reads.push(x); } }
                    if let Some(init) = init { free_names(init, &none, &mut uses); }
                    if let ExprKind::Catch { name, alt, .. } = &top.k { free_names(alt, &name.iter().cloned().collect(), &mut uses); }
                }
                _ => free_names(top, &none, &mut uses),
            },
            _ => free_names_stmts(std::slice::from_ref(s), &none, &mut uses),
        }
        for n in &uses { if let Some(&i) = env.get(n.as_str()) { all[i].escapes = true; } }
        let waits = top.is_some_and(|e| matches!(uncaught(e).k, ExprKind::Await { .. }));
        match (&s.k, &s.to) {
            (StmtKind::Let { name, e, .. }, _) => {
                env.insert(name, all.len());
                all.push(Held { inits: if waits { vec![] } else { vec![e] }, reads: vec![], escapes: false });
            }
            (StmtKind::Expr(e), Some(to)) if !waits => if let Some(&i) = env.get(&**to) { all[i].inits.push(e); },
            _ => {}
        }
    }
}
/// AC-1o (`heldAnswers` in `ref/src/awaits.ts`): the answers a body that awaits holds. By binding, not by name: each
/// `let b = e`, and each `b = e` given it later (07 §5a), where every use of `b` is a statement's own `await b` (with or
/// without `catch`, or returned) in the same body. The set holds each such `e`, to own, and each awaited `b`, to consume.
pub fn held_answers(body: &[Stmt]) -> HashSet<*const Expr> {
    let mut all = vec![];
    held_in(body, &HashMap::new(), None, &mut all);
    all.into_iter().filter(|b| !b.escapes && !b.reads.is_empty() && !b.inits.is_empty()).flat_map(|b| b.inits.into_iter().chain(b.reads)).map(std::ptr::from_ref).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_answer_is_held_by_its_binding() {
        for (src, count) in [
            (r#"if (ok) { let b = ask("A"); await b } else { let b = ask("B"); await b }"#, 4),
            (r#"if (ok) { let b = ask("A"); await b } else { let b = ask("B"); log(b); await b }"#, 2),
            (r#"let b = ask("A"); if (ok) { await b } else { await b }"#, 3),
            (r#"let b = ask("A"); let f = () => b; await b"#, 0),
            (r#"let b = ask("A"); let f = b => b; await b"#, 2),
            (r#"let b = ask("A"); let x = await b catch (b) => b"#, 2),
            (r#"let b = ask("A"); let x = await b catch (e) => b"#, 0),
            (r#"let b = ask("A"); try { await b } catch (b) { log(b) }"#, 2),
            (r#"let b = ask("A"); if (ok) { let b = ask("B"); log(b) }; await b"#, 2),
            (r#"let b = ask("A"); action { await b }"#, 0),
            (r#"let b = ask("A"); return await b"#, 2),
            (r#"let b = ask("A"); b = ask("B"); await b"#, 3),
            (r#"let b = ask("A"); for (const b of xs) { log(b) }; await b"#, 2),
            (r#"for (const x of xs) { let b = ask(x); await b }"#, 2),
            (r#"let b = await ask("A"); log(b)"#, 0),
        ] {
            let body = crate::parse::parse_stmts(src).unwrap_or_else(|e| panic!("{src}: {}", e.0));
            assert_eq!(held_answers(&body).len(), count, "{src}");
        }
    }
}
