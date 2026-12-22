//! What code reads, writes and hands on, by name: no types, and no module but the one it is in. Each walk says where it
//! stops (a closure, `peek`, a draft); what a node holds and binds is visit.rs's.

use crate::ast::*;
use crate::show::show;
use crate::visit::*;
use indexmap::{IndexMap, IndexSet};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

/// MO-10k: the builtins that answer a primitive, whatever they are given
/// MO-10i (closed 2026-11-22): what is called on a draft is a method of plain data, by name — an Array's, a Map's, a
/// Set's, a string's or a number's. `DRAFT_CALLBACKS` are the ones that call a function they are given, now, with parts of
/// the data.
pub(crate) const DRAFT_METHODS: &[&str] = &[
    "push", "pop", "shift", "unshift", "splice", "reverse", "fill", "copyWithin", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat", "join", "flat", "keys", "values", "entries", "with", "toReversed", "toSpliced",
    "set", "get", "has", "add", "delete", "clear",
    "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
    "toFixed", "toPrecision", "toString", "toLocaleString", "valueOf", "hasOwnProperty",
];
pub(crate) const DRAFT_CALLBACKS: &[&str] = &["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight", "sort", "toSorted"];
/// (2026-12-18, follow-ups 3) of those, the ones whose callback is given an item first, its index, then the list (MO-10k
/// reads a list written here item by item for them; `reduce`'s and `sort`'s are given otherwise).
pub(crate) const ITEM_FIRST: &[&str] = &["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap"];
pub(crate) const SCALAR_BUILTINS: &[&str] = &["len", "str", "sum", "every", "indexOf", "String", "Number", "Boolean"];
/// EF-5's cleanup shapes: a `return` of a closure anywhere in the body, a closure as its last expression, or an expression body that is one.
pub(crate) fn returns_closure(f: &Expr) -> bool {
    let is = |e: &Expr| matches!(e.k, ExprKind::Fn { .. });
    fn returned(ss: &[Stmt], is: &dyn Fn(&Expr) -> bool) -> bool {
        ss.iter().any(|s| match &s.k {
            StmtKind::Return(Some(e)) => is(e),
            StmtKind::Action(_) => false,
            _ => s.blocks().into_iter().any(|b| returned(b, is)),
        })
    }
    match &f.k {
        ExprKind::Fn { stmts: None, body, .. } => is(body),
        ExprKind::Fn { stmts: Some(ss), .. } => returned(ss, &is) || matches!(ss.last(), Some(Stmt { k: StmtKind::Expr(e), .. }) if is(e)),
        _ => false,
    }
}
/// C-3a: what a value written by an apply block is computed from — the names its expression reads, and the names it
/// calls. Not what is under `peek(…)` (a reading said to be taken once), nor what a statement-bodied closure reads (it
/// runs later, as an event of its own).
pub(crate) fn write_reads(e: &Expr, bound: &HashSet<String>, names: &mut IndexSet<String>, callees: &mut IndexSet<String>) {
    // Normalize dot and literal bracket reads. A dynamic index still
    // visits both the receiver and the expression computing the index.
    if let Some((root, path)) = field_path(e) {
        let identifier = |key: &str| !key.is_empty() && key.bytes().enumerate().all(|(i, c)|
            c.is_ascii_alphabetic() || matches!(c, b'_' | b'$') || (i > 0 && c.is_ascii_digit()));
        if path.iter().all(|p| p.as_deref().is_some_and(identifier)) {
            if !bound.contains(root) {
                names.insert(format!("{root}.{}", path.into_iter().flatten().collect::<Vec<_>>().join(".")));
            }
            return;
        }
    }
    match &e.k {
        ExprKind::Pre { .. } | ExprKind::Peek(_) | ExprKind::Draft { .. } | ExprKind::ServerFn { .. } | ExprKind::Fn { stmts: Some(_), .. } => {}
        ExprKind::Id(n) if !bound.contains(n) => { names.insert(n.clone()); }
        ExprKind::Call { f, args, .. } => {
            match &f.k {
                ExprKind::Id(n) if !bound.contains(n) => { callees.insert(n.clone()); }
                ExprKind::Member { o, .. } if !matches!(o.k, ExprKind::Id(_)) => write_reads(o, bound, names, callees),
                _ => write_reads(f, bound, names, callees),
            }
            args.iter().for_each(|a| write_reads(a, bound, names, callees));
        }
        _ => e.parts(&mut |p, ns| if let Sub::E(x) = p { write_reads(x, &under(bound, ns), names, callees) }),
    }
}
pub(crate) fn read_root(path: &str) -> &str {
    path.split_once('.').map_or(path, |(root, _)| root)
}
/// EF-1b (2026-12-13): the built-in methods of JavaScript's data — a list, a string, a number, a date, a map or a set. A
/// call of one reads its receiver (`xs.includes(x)`, `s.trim()`); a call of any other method calls a function the value
/// holds (`state.watch(el)`, `props.onPick(x)`), which reads nothing. As `DATA_METHODS` in `ref/src/check.ts`.
pub(crate) const DATA_METHODS: &[&str] = &["at", "concat", "entries", "every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "reduce", "reduceRight", "slice", "some", "toReversed", "toSorted", "toSpliced", "values", "with", "toString", "toLocaleString", "valueOf",
    "charAt", "charCodeAt", "codePointAt", "endsWith", "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "split", "startsWith", "substring", "toLowerCase", "toUpperCase", "toLocaleLowerCase", "toLocaleUpperCase", "trim", "trimStart", "trimEnd",
    "toFixed", "toPrecision", "toExponential", "get", "has",
    "getTime", "getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes", "getSeconds", "getMilliseconds", "getTimezoneOffset", "getUTCFullYear", "getUTCMonth", "getUTCDate", "getUTCDay", "getUTCHours", "getUTCMinutes", "getUTCSeconds", "toISOString", "toJSON", "toDateString", "toTimeString", "toLocaleDateString", "toLocaleTimeString"];
/// EF-1b: a path every key of which is written (`a.b`, `t[1]`, `o["k"]`): the callee of a call through it is a slot's function.
pub(crate) fn keyed_path(e: &Expr) -> bool {
    field_path(e).is_some_and(|(_, p)| p.iter().all(|k| k.is_some()))
}
pub(crate) fn plain_path(e: &Expr) -> bool {
    field_path(e).is_some_and(|(_, p)| p.iter().all(|k| k.as_deref().is_some_and(is_js_ident)))
}
/// EF-1b (2026-12-13): what an apply block's own statement reads as it runs, each name or field path with its first
/// site. Not a read: a closure's body (it reads when it is called) — except a closure handed to a built-in iteration
/// method of a list (`xs.forEach(x => …)`), which runs now; `peek e`, a reading taken once on purpose; and a function,
/// which is called or handed on, not depended on: the callee of a call (`props.onPick(x)`, `state.watch(el)`) unless it
/// is a built-in method of data (`DATA_METHODS`: `xs.includes(x)` reads `xs`), and a name or field whose value is a
/// function (`is_fn`: a prop declared with a function type, an action, a handler, what a declaration says is callable).
pub(crate) struct ReadPreds<'r> {
    pub is_fn: &'r dyn Fn(&Expr) -> bool,
    pub is_source: &'r dyn Fn(&str) -> bool,
    /// EF-1b: a method's receiver that an equation replaces (`chart.setData($0)` with `chart = makeChart(theme)`)
    pub is_replaced: &'r dyn Fn(&Expr) -> bool,
}
pub(crate) fn effect_reads(e: &Expr, bound: &HashSet<String>, out: &mut IndexMap<String, Span>, p: &ReadPreds) {
    let go = |x: &Expr, out: &mut IndexMap<String, Span>| effect_reads(x, bound, out, p);
    if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) && keyed_path(e) && (p.is_fn)(e) {
        return; // a function's slot (`clock[1]`), handed on
    }
    if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) && plain_path(e) {
        let (root, path) = field_path(e).unwrap();
        if !bound.contains(root) && !(p.is_fn)(e) {
            out.entry(format!("{root}.{}", path.into_iter().flatten().collect::<Vec<_>>().join("."))).or_insert(e.span);
        }
        return;
    }
    match &e.k {
        ExprKind::Pre { .. } | ExprKind::Peek(_) | ExprKind::Draft { .. } | ExprKind::ServerFn { .. } | ExprKind::Fn { .. } => {}
        ExprKind::Id(n) => if !bound.contains(n) && !(p.is_fn)(e) { out.entry(n.clone()).or_insert(e.span); },
        ExprKind::Call { f, args, .. } => {
            let mut iter = false;
            match &f.k {
                ExprKind::Member { o, p: m, .. } if DATA_METHODS.contains(&m.as_str()) && !(p.is_fn)(f) => {
                    go(o, out);
                    iter = ITER_METHODS.contains(&m.as_str());
                }
                // what selects the function: `rows()[i].pick(…)`
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if !keyed_path(f) => go(o, out),
                // a source the program writes may hold another object by now
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if field_root(f).is_some_and(|r| !bound.contains(r) && (p.is_source)(r)) => go(o, out),
                // EF-1b: an object an equation replaces when what it is made from changes
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if field_root(f).is_some_and(|r| !bound.contains(r)) && (p.is_replaced)(o) => go(o, out),
                ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } => {}
                _ => go(f, out),
            }
            for a in args { if iter { called_reads_now(a, bound, out, p) } else { go(a, out) } }
        }
        _ => e.parts(&mut |q, ns| if let Sub::E(x) = q { effect_reads(x, &under(bound, ns), out, p) }),
    }
}
/// EF-1b: `effect_reads` of an expression whose closure, if it is one, runs now.
pub(crate) fn called_reads_now(e: &Expr, bound: &HashSet<String>, out: &mut IndexMap<String, Span>, p: &ReadPreds) {
    let ExprKind::Fn { params, body, stmts, .. } = &e.k else { return effect_reads(e, bound, out, p) };
    let b = under(bound, &params.iter().map(|x| x.as_str()).collect::<Vec<_>>());
    match stmts { Some(ss) => stmts_reads(ss, &b, out, p), None => effect_reads(body, &b, out, p) }
}
/// EF-1b: `effect_reads` over a closure's statements that a built-in iteration method runs now.
pub(crate) fn stmts_reads(ss: &[Stmt], bound: &HashSet<String>, out: &mut IndexMap<String, Span>, p: &ReadPreds) {
    scoped(ss, bound, &mut |s, bound| s.parts(&mut |q, ns| match q {
        Sub::E(e) if matches!(&s.k, StmtKind::Write { e: w, .. } | StmtKind::Optimistic { e: w, .. } if std::ptr::eq(w, e)) => match &e.k {
            ExprKind::Fn { params, body, .. } => effect_reads(body, &under(bound, &params.iter().map(|x| x.as_str()).collect::<Vec<_>>()), out, p),
            _ => effect_reads(e, bound, out, p),
        },
        Sub::E(e) => effect_reads(e, bound, out, p),
        Sub::S(b) => stmts_reads(b, &under(bound, ns), out, p),
        _ => {}
    }));
}
/// A closure whose body makes another closure (O-3: what calling it returns may hold one).
pub(crate) fn contains_fn(f: &Expr) -> bool {
    let mut hit = false;
    f.parts(&mut |p, _| hit = hit || p.any(|n| matches!(n, Node::E(Expr { k: ExprKind::Fn { .. }, .. }))));
    hit
}
/// O-3: the names a fn's own declarations and result mention from outside it (its parameters and declarations bound).
pub(crate) fn free_names_decls(decls: &[Decl], tail: &Expr, bound: &HashSet<String>, out: &mut IndexSet<String>) {
    let mut bound = bound.clone();
    bound.extend(decls.iter().filter(|d| matches!(d, Decl::Source { .. } | Decl::Eq { .. } | Decl::Fn { .. } | Decl::Action { .. })).filter_map(|d| d.name()).map(str::to_string));
    for d in decls {
        match d {
            Decl::Fn { params, decls, tail, .. } => free_names_decls(decls, tail, &under(&bound, &params.iter().map(|p| p.name.as_str()).collect::<Vec<_>>()), out),
            Decl::Eq { e, .. } => free_names(e, &bound, out),
            Decl::Source { .. } | Decl::Provide { .. } | Decl::Action { .. } | Decl::Effect { .. } => d.parts(&mut |p, names| free_names_part(p, &under(&bound, names), out)),
            _ => {}
        }
    }
    free_names(tail, &bound, out);
}
pub(crate) fn strip_pre(n: &str) -> &str {
    n.strip_prefix("pre:").unwrap_or(n)
}
/// MO-10k (ruled 2026-11-22): the names an expression's value may come from, **by mention**. One syntactic rule, no
/// values followed: a value comes from the names written in the expression, except where what is written there cannot
/// be handed on — an operand of an operator that makes a primitive (arithmetic, a comparison, `!`, `typeof`, a template),
/// a condition, a key, the argument of a builtin that answers a primitive (`len`, `str`, `sum`, `every`, `indexOf`). A
/// call is opaque: what it gives may be anything it was given (its callee, its arguments); a closure gives what it
/// returns (its parameters give nothing by themselves: the call that hands them a value is where they are named). Names
/// bound inside (`bound`) give nothing; a closure's own locals (`locals`) give what their values do. `use c` is written
/// `use:c`, for the checks that must know a value came from where they cannot look.
/// Where a name is written as a call's whole argument: `f(x)` gives `x → (f, 0)`. Read off the module's tree as data, so
/// it sees every call, in every view, handler and statement.
pub(crate) fn arg_calls(n: Node, out: &mut HashMap<String, Vec<(String, usize)>>) -> bool {
    if let Node::E(Expr { k: ExprKind::Call { f, args, .. }, .. }) = n {
        if let ExprKind::Id(f) = &f.k {
            for (i, a) in args.iter().enumerate() { if let ExprKind::Id(n) = &a.k { out.entry(n.clone()).or_default().push((f.clone(), i)); } }
        }
    }
    true
}
/// ST-4d: a key two rows of a list literal share — `[{ id: 1, … }, { id: 1, … }]` keyed by `id` — as written.
pub(crate) fn duplicate_key(e: &Expr, key: &str) -> Option<String> {
    let ExprKind::Arr(items) = &e.k else { return None };
    let mut seen: Vec<String> = vec![];
    for it in items {
        let ExprKind::Rec(fields) = &it.k else { continue };
        let Some(v) = rec_field(fields, key) else { continue };
        let ExprKind::Lit(l) = &v.k else { continue };
        let shown = show(v);
        if matches!(l, Lit::Undefined | Lit::Null) {
            continue;
        }
        if seen.contains(&shown) {
            return Some(shown);
        }
        seen.push(shown);
    }
    None
}
/// What `flows` asks of where it is read: whether a name is a builtin there (not bound), and whether an expression is a
/// primitive by its declaration (`Checker::decl_prim`).
pub(crate) struct Look<'x> {
    pub(crate) builtin: &'x dyn Fn(&str) -> bool,
    pub(crate) prim: &'x dyn Fn(&Expr) -> bool,
}
/// The name a path is read from: `table` of `table.getState().page`.
pub(crate) fn path_root(e: &Expr) -> Option<&str> {
    match &e.k {
        ExprKind::Id(n) => Some(n.as_str()),
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => path_root(o),
        ExprKind::Call { f, .. } => path_root(f),
        _ => None,
    }
}
/// A slot of a literal written where it is read: `[clock, 5][1]` is `5`, `{ a: x, b: y }.b` is `y`. Only what the
/// expression itself says: no spread before the slot, one field of that name.
pub(crate) fn literal_part(e: &Expr) -> Option<&Expr> {
    match &e.k {
        ExprKind::Index { o, i, .. } => match (&o.k, &i.k) {
            (ExprKind::Arr(items), ExprKind::Lit(Lit::Num(_))) => {
                let n = lit_key(i)?.parse::<usize>().ok()?;
                if items.iter().take(n + 1).any(|x| matches!(x.k, ExprKind::Spread(_))) {
                    return None;
                }
                items.get(n)
            }
            (ExprKind::Rec(fields), _) => rec_field(fields, &lit_key(i)?),
            _ => None,
        },
        ExprKind::Member { o, p, .. } => match &o.k {
            ExprKind::Rec(fields) => rec_field(fields, p),
            _ => None,
        },
        _ => None,
    }
}
pub(crate) fn rec_field<'e>(fields: &'e [Field], key: &str) -> Option<&'e Expr> {
    if fields.iter().any(|f| matches!(f, Field::Spread(_))) {
        return None;
    }
    let mut hit = fields.iter().filter_map(|f| match f {
        Field::Kv { key: k, v, .. } if k == key => Some(v),
        _ => None,
    });
    let v = hit.next()?;
    hit.next().is_none().then_some(v)
}
pub(crate) fn flows(e: &Expr, bound: &HashSet<String>, locals: &HashMap<String, IndexSet<String>>, builtin: &Look, out: &mut IndexSet<String>) {
    let go = |x: &Expr, out: &mut IndexSet<String>| flows(x, bound, locals, builtin, out);
    // what its declaration says is a primitive holds nothing (a declared scalar field, what a declared method answers)
    if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. }) && path_root(e).is_some_and(|n| !bound.contains(n) && !locals.contains_key(n)) && (builtin.prim)(e) {
        return;
    }
    match &e.k {
        ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Pending(_) | ExprKind::ServerFn { .. } => {}
        ExprKind::Id(n) => match locals.get(n) {
            Some(names) => out.extend(names.iter().cloned()),
            None => if !bound.contains(n) { out.insert(n.clone()); },
        },
        ExprKind::Pre { name, init } => {
            if !bound.contains(name) { out.insert(name.clone()); }
            init.iter().for_each(|i| go(i, out));
        }
        ExprKind::Use(name) => { out.insert(format!("use:{name}")); }
        ExprKind::Bin { op, .. } if !matches!(op.as_str(), "??" | "||" | "&&") => {}
        ExprKind::If { t, f, .. } => [t, f].into_iter().for_each(|x| go(x, out)),
        // a slot of a literal written here is that slot: `[clock, 5][1]` is `5`
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => go(literal_part(e).unwrap_or(o), out),
        ExprKind::Call { f, .. } if matches!(&f.k, ExprKind::Id(n) if SCALAR_BUILTINS.contains(&n.as_str()) && !bound.contains(n) && !locals.contains_key(n) && (builtin.builtin)(n)) => {}
        // a closure gives what its body answers, its parameters nothing
        _ => e.parts(&mut |p, names| {
            let names: Vec<&str> = names.iter().map(|n| n.trim_start_matches("...")).collect();
            let (b, mut ls) = (under(bound, &names), Cow::Borrowed(locals));
            for n in &names { if ls.contains_key(*n) { ls.to_mut().remove(*n); } }
            match p {
                Sub::E(x) => if !matches!(e.k, ExprKind::Fn { stmts: Some(_), .. }) { flows(x, &b, &ls, builtin, out) },
                Sub::S(ss) => flows_returns(ss, &mut b.into_owned(), &mut ls.into_owned(), builtin, matches!(e.k, ExprKind::Draft { .. }), out),
                _ => {}
            }
        }),
    }
}
/// What a statement body returns (`flows`): each `return`'s value, its `let`s standing for their values.
pub(crate) fn flows_returns(ss: &[Stmt], bound: &mut HashSet<String>, locals: &mut HashMap<String, IndexSet<String>>, builtin: &Look, draft: bool, out: &mut IndexSet<String>) {
    let holds = |e: &Expr, bound: &mut HashSet<String>, locals: &mut HashMap<String, IndexSet<String>>, name: &str| {
        let mut v = IndexSet::new();
        flows(e, bound, locals, builtin, &mut v);
        bound.remove(name);
        locals.insert(name.to_string(), v);
    };
    for s in ss {
        match &s.k {
            StmtKind::Let { name, e, .. } => holds(e, bound, locals, name),
            // a draft gives what is written into it, at its top level
            StmtKind::Write { e, .. } if draft => flows(e, bound, locals, builtin, out),
            _ if draft => {}
            StmtKind::Return(Some(e)) => flows(e, bound, locals, builtin, out),
            _ => s.parts(&mut |p, names| if let Sub::S(b) = p {
                let (mut bound, mut locals) = (bound.clone(), locals.clone());
                if let StmtKind::For { name, e, .. } = &s.k { holds(e, &mut bound, &mut locals, name); }
                else { for n in names { locals.remove(*n); bound.insert(n.to_string()); } }
                flows_returns(b, &mut bound, &mut locals, builtin, false, out);
            }),
        }
    }
}
/// What an `.rx` fn gives (`flows`): its tail, its own equations and sources standing for their values, its parameters
/// for nothing.
pub(crate) fn flows_fn(params: &[crate::ast::Param], decls: &[Decl], tail: &Expr, builtin: &Look, out: &mut IndexSet<String>) {
    let mut bound: HashSet<String> = params.iter().map(|p| p.name.clone()).collect();
    let mut locals: HashMap<String, IndexSet<String>> = HashMap::new();
    // equations may be read before they are written: to a fixpoint (a name gives what any name it reads gives)
    for d in decls {
        if let Some(n) = d.name() {
            bound.insert(n.to_string());
        }
    }
    loop {
        let mut grew = false;
        for d in decls {
            let (name, e) = match d {
                Decl::Eq { name, e, .. } => (name, e),
                Decl::Source { name, init, .. } => (name, init),
                _ => continue,
            };
            let mut v = IndexSet::new();
            let mut b = bound.clone();
            for k in locals.keys() {
                b.remove(k);
            }
            flows(e, &b, &locals, builtin, &mut v);
            let old = locals.entry(name.clone()).or_default();
            let n0 = old.len();
            old.extend(v);
            grew |= old.len() != n0;
        }
        if !grew {
            break;
        }
    }
    for k in locals.keys() {
        bound.remove(k);
    }
    flows(tail, &bound, &locals, builtin, out);
}
/// Free names outside `peek` — the reads that make an initializer a snapshot (E-4).
pub(crate) fn reads_outside_peek(n: Node, out: &mut IndexSet<String>) {
    match n {
        Node::E(Expr { k: ExprKind::Peek(_) | ExprKind::Fn { .. }, .. }) => {}
        Node::E(Expr { k: ExprKind::Id(name) | ExprKind::Pre { name, .. }, .. }) => { out.insert(name.clone()); }
        _ => children(n, false).into_iter().for_each(|c| reads_outside_peek(c, out)),
    }
}
/// RFC 14: the names read outside `peek` at the root of a field or index read (`size.width`, `todos.items[0]`): a
/// primitive's instance never changes, but what is read through it tracks (MO-10b); a method called on it is not a read
/// of a field.
/// RFC 14 (bounded, 2026-11-21): the methods called on a name outside `peek` and closures, `route.addChildren(…)` as
/// `(route, addChildren)`: what a stable instance keeps stable only when its declaration names the method.
/// A method callee: `o.p`, or `o["p"]` — a literal key names the method as a dot does (RFC 14, 34).
/// The array methods the value summary models (`Value::collection_result`, `Value::collection`).
pub(crate) fn collection_method(name: &str) -> bool {
    DRAFT_CALLBACKS.contains(&name) || matches!(name, "at" | "pop" | "shift" | "slice" | "toReversed" | "reverse" | "splice" | "with" | "toSpliced" | "concat" | "flat" | "valueOf" | "values" | "entries" | "keys")
}
pub(crate) fn method_callee(f: &Expr) -> Option<(&Expr, String)> {
    match &f.k {
        ExprKind::Member { o, p, .. } => Some((o, p.clone())),
        ExprKind::Index { o, i, .. } if !matches!(i.k, ExprKind::Lit(Lit::Num(_))) => lit_key(i).map(|p| (&**o, p)),
        _ => None,
    }
}
pub(crate) fn method_calls(e: &Expr, out: &mut Vec<(String, String)>) {
    if matches!(e.k, ExprKind::Peek(_) | ExprKind::Fn { .. }) { return; }
    if let ExprKind::Call { f, .. } = &e.k {
        if let Some((Expr { k: ExprKind::Id(n), .. }, p)) = method_callee(f) { out.push((n.clone(), p)); }
    }
    e.exprs(&mut |x| method_calls(x, out));
}
pub(crate) fn rooted_reads(e: &Expr, out: &mut IndexSet<String>) {
    match &e.k {
        ExprKind::Peek(_) | ExprKind::Fn { .. } => {}
        ExprKind::Call { f, args, .. } if method_callee(f).is_some() => {
            // a method called on the instance (`route.addChildren(…)`) reads no field of it; a field on the way does
            method_callee(f).iter().filter(|(o, _)| !matches!(o.k, ExprKind::Id(_))).for_each(|(o, _)| rooted_reads(o, out));
            args.iter().for_each(|a| rooted_reads(a, out));
        }
        ExprKind::Member { .. } | ExprKind::Index { .. } => {
            let mut x = e;
            while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &x.k {
                if let ExprKind::Index { i, .. } = &x.k { rooted_reads(i, out); }
                x = o;
            }
            if let ExprKind::Id(n) = &x.k { out.insert(n.clone()); } else { rooted_reads(x, out); }
        }
        _ => e.exprs(&mut |x| rooted_reads(x, out)),
    }
}
/// `map(xs, x => ({…}))` / `xs.map(x => ({…}))`
pub(crate) fn maps_into_records(e: &Expr) -> bool {
    let ExprKind::Call { f, args, .. } = &e.k else { return false };
    let fn_arg = match &f.k {
        ExprKind::Id(n) if n == "map" => args.get(1),
        ExprKind::Member { p, .. } if p == "map" => args.first(),
        _ => None,
    };
    matches!(fn_arg, Some(Expr { k: ExprKind::Fn { stmts: None, body, .. }, .. }) if matches!(&body.k, ExprKind::Rec(_)))
}
/// 12 SF-1d: the server fn a declaration's value is — itself, or wrapped by calls.
pub fn unwrap_server(e: &Expr) -> Option<&Expr> {
    match &e.k {
        ExprKind::ServerFn { .. } => Some(e),
        ExprKind::Call { args, .. } => {
            let inner: Vec<&Expr> = args.iter().filter_map(unwrap_server).collect();
            if inner.len() == 1 { Some(inner[0]) } else { None }
        }
        _ => None,
    }
}
/// What an expression-bodied arrow calls as its body, `() => save()`, `() => ok && save()`: not what it is given.
pub(crate) fn tail_calls(e: &Expr) -> Option<Vec<*const Expr>> { Some(tails(e)?.into_iter().map(|(f, _)| f as *const Expr).collect()) }
/// … each with its arguments
pub(crate) fn tails(e: &Expr) -> Option<Vec<(&Expr, &[Expr])>> {
    fn of<'e>(x: &'e Expr, params: &[String], out: &mut Vec<(&'e Expr, &'e [Expr])>) {
        match &x.k {
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => { of(l, params, out); of(r, params, out); }
            ExprKind::If { t, f, .. } => { of(t, params, out); of(f, params, out); }
            ExprKind::Call { f, args, .. } => {
                let mut r: &Expr = f;
                while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &r.k { r = o; }
                if let ExprKind::Id(n) = &r.k { if !params.contains(n) { out.push((f, args)); } }
            }
            _ => {}
        }
    }
    let ExprKind::Fn { params, body, stmts: None, .. } = &e.k else { return None };
    let mut out = vec![];
    of(body, params, &mut out);
    Some(out)
}
/// E-5a: the outermost `peek`s of an expression, outside closures (a closure's body is read when it is called).
pub(crate) fn peeks_in<'a>(n: Node<'a>, out: &mut Vec<&'a Expr>) {
    match n {
        Node::E(e @ Expr { k: ExprKind::Peek(_), .. }) => out.push(e),
        Node::E(Expr { k: ExprKind::Fn { .. } | ExprKind::ServerFn { .. }, .. }) => {}
        _ => {
            for c in children(n, false) {
                peeks_in(c, out);
            }
        }
    }
}
/// A field rooted at a binding. A call on the way starts a new value.
pub(crate) fn field_root(mut e: &Expr) -> Option<&str> {
    if matches!(e.k, ExprKind::Id(_)) { return None; }
    while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &e.k { e = o; }
    if let ExprKind::Id(n) = &e.k { Some(n) } else { None }
}
/// MO-10f: `q.a`, `q["a"]`, `q[0]` name a field; `q[k]` is any field (None).
pub(crate) fn field_path(mut e: &Expr) -> Option<(&str, Vec<Option<String>>)> {
    let root = field_root(e)?;
    let mut path = vec![];
    loop {
        match &e.k {
            ExprKind::Member { o, p, .. } => { path.push(Some(p.clone())); e = o; }
            ExprKind::Index { o, i, .. } => { path.push(lit_key(i)); e = o; }
            _ => break,
        }
    }
    path.reverse();
    Some((root, path))
}
/// a key an index names for certain: a string, or a whole number
/// An integer written out (`1`, `-1`), as `at`, `slice` and `with` take them.
pub(crate) fn int_literal(e: &Expr) -> Option<i64> {
    match &e.k {
        ExprKind::Lit(Lit::Num(v)) if v.fract() == 0.0 && v.abs() < 1e9 => Some(*v as i64),
        ExprKind::Un { op, e } if op == "-" => int_literal(e).map(|v| -v),
        _ => None,
    }
}
/// The items `slice` keeps of a list of `n` items, for arguments written out (none: all of them), as JS counts them.
pub(crate) fn slice_range(n: usize, ints: &[Option<i64>]) -> Option<std::ops::Range<usize>> {
    let at = |i: i64| if i < 0 { (n as i64 + i).max(0) as usize } else { (i as usize).min(n) };
    let start = match ints.first() { None => 0, Some(i) => at((*i)?) };
    let end = match ints.get(1) { None => n, Some(i) => at((*i)?) };
    // JavaScript reads two arguments: whatever else is passed is not read
    Some(start..end.max(start))
}
/// SC-2d: the list methods that answer items of the list they are called on, many or one; the members any string has.
pub(crate) const SAME_ITEMS: &[&str] = &["concat", "filter", "reverse", "slice", "sort", "splice", "toReversed", "toSorted", "toSpliced", "with"];
pub(crate) const ONE_ITEM: &[&str] = &["at", "find", "findLast", "pop", "shift"];
pub(crate) const VALUE_MEMBERS: &[&str] = &["at", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "includes", "indexOf", "lastIndexOf", "length", "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "slice", "split", "startsWith", "substring", "toFixed", "toLocaleLowerCase", "toLocaleString", "toLocaleUpperCase", "toLowerCase", "toPrecision", "toString", "toUpperCase", "trim", "trimEnd", "trimStart", "valueOf"];
pub(crate) fn lit_key(i: &Expr) -> Option<String> {
    match &i.k {
        ExprKind::Lit(Lit::Str(v)) => Some(v.clone()),
        ExprKind::Lit(Lit::Num(v)) if *v >= 0.0 && v.fract() == 0.0 => Some((*v as usize).to_string()),
        ExprKind::Tpl(parts) if parts.len() == 1 => match &parts[0] {
            crate::ast::TplPart::Str(v) => Some(v.clone()),
            _ => None,
        },
        _ => None,
    }
}

pub(crate) fn builtin(n: &str) -> bool {
    SCALAR_BUILTINS.contains(&n) || matches!(n, "map" | "filter" | "fail" | "fetch" | "Infinity" | "NaN" | "Math" | "Array")
}
pub(crate) const MATH: &[&str] = &["E", "PI", "abs", "ceil", "floor", "round", "sign", "trunc", "min", "max"];
/// The members RX exposes of a namespace, never the ambient object.
pub(crate) fn namespace(n: &str) -> &'static [&'static str] {
    match n { "Math" => MATH, "Array" => &["isArray"], _ => &[] }
}

/// EF-1b: the built-in methods of a list that call the closure they are given before they return.
pub(crate) const ITER_METHODS: &[&str] = &["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "toSorted"];
pub(crate) fn is_js_ident(key: &str) -> bool {
    !key.is_empty() && key.bytes().enumerate().all(|(i, c)| c.is_ascii_alphabetic() || matches!(c, b'_' | b'$') || (i > 0 && c.is_ascii_digit()))
}

pub(crate) fn reads_context(tail: &Expr) -> bool {
    fn visit(n: Node) -> bool {
        matches!(n, Node::E(Expr { k: ExprKind::Use(_), .. })) || children(n, true).into_iter().any(visit)
    }
    visit(Node::E(tail))
}
pub(crate) fn instantiates(params: &[Param], decls: &[Decl], tail: &Expr) -> bool {
    !decls.is_empty() || params.iter().any(|p| p.r#ref) || reads_context(tail)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The value of `x` in `x = …`, asked `ask` with `note` a name of the program, `note` a parameter (bound), or `note` a
    /// local that holds `L`: the three answers.
    fn asked(src: &str, ask: &dyn Fn(&Expr, &HashSet<String>, &HashMap<String, IndexSet<String>>) -> String) -> [String; 3] {
        let p = crate::parse::parse_program(&format!("x = {src}\n")).unwrap_or_else(|e| panic!("{src}: {}", e.0));
        let Some(Decl::Eq { e, .. }) = p.decls.first() else { panic!("{src}") };
        let (none, note) = (HashSet::new(), HashSet::from(["note".to_string()]));
        let local = HashMap::from([("note".to_string(), IndexSet::from(["L".to_string()]))]);
        [ask(e, &none, &HashMap::new()), ask(e, &note, &HashMap::new()), ask(e, &none, &local)]
    }
    fn names<'a>(v: impl IntoIterator<Item = &'a String>) -> String { v.into_iter().map(|s| s.as_str()).collect::<Vec<_>>().join(" ") }

    #[test]
    fn a_name_bound_inside_hides_the_one_outside() {
        let look = Look { builtin: &|_| true, prim: &|_| false };
        let gives = |e: &Expr, b: &HashSet<String>, l: &HashMap<String, IndexSet<String>>| { let mut o = IndexSet::new(); flows(e, b, l, &look, &mut o); names(&o) };
        for (src, want) in [
            ("note", ["note", "", "L"]),
            ("(note) => note", ["", "", ""]),
            ("(...note) => note", ["", "", ""]),
            ("(a) => note", ["note", "", "L"]),
            ("(note) => { return note }", ["", "", ""]),
            ("(a) => { return note }", ["note", "", "L"]),
            ("() => { let note = b; return note }", ["b", "b", "b"]),
            ("() => { let c = note; return c }", ["note", "", "L"]),
            ("() => { for (const note of b) { return note }; return note }", ["b note", "b", "b L"]),
            ("() => { try { return note } catch (note) { return note } finally { return note } }", ["note", "", "L"]),
            ("() => { try { return a } catch (note) { return note } }", ["a", "a", "a"]),
            ("f(a) catch (note) => note", ["f a", "f a", "f a"]),
            ("f(a) catch (e) => note", ["f a note", "f a", "f a L"]),
        ] { assert_eq!(asked(src, &gives), want, "what `{src}` gives"); }

        let p = ReadPreds { is_fn: &|_| false, is_source: &|_| true, is_replaced: &|_| false };
        let reads = |e: &Expr, b: &HashSet<String>, _: &HashMap<String, IndexSet<String>>| { let mut o = IndexMap::new(); effect_reads(e, b, &mut o, &p); names(o.keys()) };
        for (src, want) in [
            ("xs.map((note) => note)", ["xs", "xs"]),
            ("xs.map((a) => note)", ["xs note", "xs"]),
            ("(f(a) catch (note) => note)", ["f a", "f a"]),
        ] { let [free, bound, _] = asked(src, &reads); let has = |s: &str| s.split(' ').any(|n| n == "note"); assert_eq!([has(&free), has(&bound)], [want[0].contains("note"), false], "what `{src}` reads: {free}"); }

        let writes = |e: &Expr, b: &HashSet<String>, _: &HashMap<String, IndexSet<String>>| { let (mut o, mut c) = (IndexSet::new(), IndexSet::new()); write_reads(e, b, &mut o, &mut c); format!("{}|{}", names(&o), names(&c)) };
        for (src, want) in [
            ("note.a[0] + note(b)", ["note.a b|note", "b|"]),
            ("go(xs, (note) => note)", ["xs|go", "xs|go"]),
            ("go(xs, (a) => note)", ["xs note|go", "xs|go"]),
            ("() => { b(note) }", ["|", "|"]),
            ("peek(note) + b", ["b|", "b|"]),
        ] { assert_eq!(asked(src, &writes)[..2], want, "what writing `{src}` reads"); }
    }
}
