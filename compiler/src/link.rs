//! 11 CP-4b (2026-12-02, the runtime study's step 1): how a compiled module reaches the runtime — `ref/compile/link.ts`'s
//! twin. Each helper is the module's import of it by name (`rt$name`, a component as a tag `Rt$Name`), printed on one
//! line after the module's dependencies; the app is `__app`, given first to the helpers that read it; a dependency's
//! factory is stamped with the format a runtime instantiates (`ref/compile/format.ts`).
use crate::ast::{Expr, ExprKind, Lit};
use crate::js::*;

/// 11 CP-4b (2026-12-02): the helpers that take the app first — what each reads of it is said where the runtime
/// defines it; `ref/compile/link.ts`'s `APP_TAKING`, the same list
pub const APP_TAKING: &[&str] = &["action", "api", "awaited", "dget", "dset", "effect", "errorClass", "hoisted", "inferred", "jsClass", "jsError", "key", "lookup", "module", "now", "prelude", "refresh", "reg", "serverCall", "serverRef", "serverWrap", "word"];
/// What a compiled module imports its helpers from (each by name, `rt$name`), and the stamp on a dependency's factory
pub const RUNTIME: &str = "@reactivescript/runtime";
thread_local! {
    /// the helpers the module being generated names: its import line (`take_rt_names`)
    static RT_NAMES: std::cell::RefCell<std::collections::BTreeSet<String>> = const { std::cell::RefCell::new(std::collections::BTreeSet::new()) };
}
thread_local! {
    /// whether the module being generated reads its prelude (`__B.len`, …): only then does it ask the app for it
    static PRELUDE_USED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// What a function that may read the prelude begins with (`main`, a factory, a server fn's body, an error class's
/// getter): `const __B = rt$prelude(__app)` where the module reads it, nothing where it does not (`finish`). 11 CP-4b
/// (2026-12-02): the prelude is made by `prelude(app)` when a module first asks, so that a program that reads none ships
/// none of it (`fetch`, the flights behind it). `ref/compile/emit.ts`'s `PRELUDE_DECL`.
const PRELUDE_MARK: &str = "__rx_prelude__";
pub fn prelude_decl() -> S {
    konst("__B", id(PRELUDE_MARK))
}
/// A built-in of the prelude, `__B.name`: the module reads its prelude
pub fn prelude_use(name: &str) -> E {
    PRELUDE_USED.with(|u| u.set(true));
    dot(id("__B"), name)
}
fn prelude_decls(body: &mut Vec<S>, used: bool) {
    let mark = |x: &S| matches!(x, S::Const(Pat::Id(n), E::Id(m)) if n == "__B" && m == PRELUDE_MARK);
    if used {
        for x in body.iter_mut() {
            if mark(x) {
                *x = konst("__B", rtc("prelude", vec![]));
            }
        }
    } else {
        body.retain(|x| !mark(x));
    }
    for x in body.iter_mut() {
        prelude_in_s(x, used);
    }
}
// (a server fn's body is a function expression where the fn is declared, in a component as at the top)
fn prelude_in_s(x: &mut S, used: bool) {
    match x {
        S::Const(_, e) | S::Expr(e) | S::Throw(e) | S::Return(Some(e)) | S::Let(_, Some(e)) => prelude_in_e(e, used),
        S::If(c, a, b) => {
            prelude_in_e(c, used);
            prelude_decls(a, used);
            if let Some(b) = b {
                prelude_decls(b, used);
            }
        }
        S::IfThen(c, s) => {
            prelude_in_e(c, used);
            prelude_in_s(s, used);
        }
        S::ForOf(_, e, b) => {
            prelude_in_e(e, used);
            prelude_decls(b, used);
        }
        S::Block(b) => prelude_decls(b, used),
        S::Try { block, handler, fin, .. } => {
            prelude_decls(block, used);
            if let Some(h) = handler {
                prelude_decls(h, used);
            }
            if let Some(f) = fin {
                prelude_decls(f, used);
            }
        }
        S::Func(f) | S::ExportDefault(f) => prelude_decls(&mut f.body, used),
        S::At(_, s) => prelude_in_s(s, used),
        S::Return(None) | S::Let(_, None) | S::ImportDefault(..) | S::ImportNamed(..) | S::ImportBare(_) => {}
    }
}
fn prelude_in_e(e: &mut E, used: bool) {
    match e {
        E::Call(f, a) | E::New(f, a) => {
            prelude_in_e(f, used);
            a.iter_mut().for_each(|x| prelude_in_e(x, used));
        }
        E::Member(o, ..) | E::Spread(o) | E::Yield(o) | E::Await(o) | E::Un(_, o) | E::At(_, o) => prelude_in_e(o, used),
        E::Index(a, b, _) | E::Bin(_, a, b) | E::Assign(_, a, b) => {
            prelude_in_e(a, used);
            prelude_in_e(b, used);
        }
        E::Cond(a, b, c) => {
            prelude_in_e(a, used);
            prelude_in_e(b, used);
            prelude_in_e(c, used);
        }
        E::Arr(xs) => xs.iter_mut().for_each(|x| prelude_in_e(x, used)),
        E::Obj(ps) => ps.iter_mut().for_each(|p| match p {
            Prop::Kv(_, v) | Prop::Spread(v) => prelude_in_e(v, used),
        }),
        E::Arrow { body, .. } => match body {
            Body::Expr(x) => prelude_in_e(x, used),
            Body::Block(b) => prelude_decls(b, used),
        },
        E::Func(f) => prelude_decls(&mut f.body, used),
        E::Jsx(j) => prelude_in_jsx(j, used),
        E::Id(_) | E::Str(_) | E::Num(_) | E::BigInt(_) | E::Regex(..) | E::Bool(_) | E::Null => {}
    }
}
fn prelude_in_jsx(j: &mut Jsx, used: bool) {
    let (attrs, children) = match j {
        Jsx::El { attrs, children, .. } => (Some(attrs), children),
        Jsx::Frag(children, _) => (None, children),
    };
    for (_, v) in attrs.into_iter().flatten() {
        if let AttrValue::Expr(e) = v {
            prelude_in_e(e, used);
        }
    }
    for c in children {
        match c {
            Child::Expr(e) => prelude_in_e(e, used),
            Child::Jsx(j) => prelude_in_jsx(j, used),
            Child::Text(_) => {}
        }
    }
}
/// What a hydrating dom build's entry appends, after Solid's output (no line of it moves): Solid's `hydrate`, registered
/// with the runtime, so that `mount` names `render` alone (ref/compile/jsx.ts `HYDRATES`)
pub fn hydrates(module_name: &str) -> String {
    format!("\nimport {{ hydrate as _$hydrate }} from {};\nimport {{ hydrates as rt$hydrates }} from \"{RUNTIME}\";\nrt$hydrates(_$hydrate);\n", crate::json::quote(module_name))
}
/// The name a module imports a helper as: `rt$name`, a component written as a tag `Rt$Name` (JSX takes a capital as a component)
pub fn rt_local(name: &str) -> String {
    if matches!(name, "Portal" | "TypedErrored") { format!("Rt${name}") } else { format!("rt${name}") }
}
/// The helpers named since the last call, sorted: one module's import (11 CP-4b)
pub fn take_rt_names() -> Vec<String> {
    PRELUDE_USED.with(|u| u.set(false)); // (a module begins, or is finished: `finish` has read it)
    RT_NAMES.with(|n| std::mem::take(&mut *n.borrow_mut()).into_iter().collect())
}
/// A runtime helper, as the module imports it: `rt$name` (11 CP-4b: imported by name, so a bundler keeps what is named)
pub fn rt(name: &str) -> E {
    RT_NAMES.with(|n| n.borrow_mut().insert(name.to_string()));
    id(rt_local(name))
}
/// A runtime component as a view's tag: `Rt$Portal`
pub fn rt_tag(name: &str) -> JsxName {
    RT_NAMES.with(|n| n.borrow_mut().insert(name.to_string()));
    JsxName::Ident(rt_local(name))
}
/// `rt$name(args)`, the app first for a helper that reads it (`rt$action(__app, gen)`)
pub fn rtc(name: &str, mut args: Vec<E>) -> E {
    if APP_TAKING.contains(&name) {
        args.insert(0, id("__app"));
    }
    call(rt(name), args)
}
/// A module's statements, finished: the import of the helpers it named after its `deps` imports, and a factory's stamp
pub fn finish(body: &mut Vec<S>, deps: usize, factory: bool) {
    prelude_decls(body, PRELUDE_USED.with(|u| u.get()));
    if factory {
        body.push(sexpr(E::Assign("=", Box::new(dot(id("module"), "__rxFormat")), Box::new(E::Num(3.0)))));
    }
    let names = take_rt_names();
    if !names.is_empty() {
        body.insert(deps, S::ImportNamed(names.iter().map(|n| (n.clone(), rt_local(n))).collect(), RUNTIME.to_string()));
    }
}
/// 11 CP-4b (step 2): a primitive written out — a string, a number, a boolean, `null`, `undefined`, a BigInt, a negative
/// number; not a regular expression (an object). `ref/compile/emit.ts`'s `primitiveLiteral`.
pub fn primitive_literal(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Lit(Lit::Regex(..)) => false,
        ExprKind::Lit(_) => true,
        ExprKind::Un { op, e } => op == "-" && matches!(e.k, ExprKind::Lit(Lit::Num(_) | Lit::BigInt(_))),
        _ => false,
    }
}
/// What `source` makes of a first value written out where nothing guesses it: a signal of a primitive with no key, a store
/// of a list or a record; else `source` decides as the program runs (`sourceShape`)
/// (Round G, re-check 17's F1: a signal of a primitive only where nothing else is written to it — its type, where one is
/// declared, is a primitive's (`number | null`); with none, the first value is no `null` and no `undefined`, which a record
/// is written over (`source selected: T | null := null` is `source`, whose writes hold the rows they are given). ref's
/// `sourceShape`.)
pub fn source_shape(init: &Expr, keyed: bool, ty: Option<&str>) -> Option<&'static str> {
    let nullish = matches!(&init.k, ExprKind::Lit(Lit::Null) | ExprKind::Lit(Lit::Undefined));
    if primitive_literal(init) && !keyed && ty.map_or(!nullish, crate::keys::scalar_type) {
        Some("signalSource")
    } else if matches!(init.k, ExprKind::Arr(_) | ExprKind::Rec(_)) {
        Some("storeSource")
    } else {
        None
    }
}
/// The kind of question source `question` makes of these flags, by the name the runtime exports it as (`questionKind`)
pub fn question_kind(optimistic: bool, structured: bool, plain: bool, derived: bool) -> &'static str {
    match (optimistic, structured, plain, derived) {
        (true, true, true, false) => "questionLayered",
        (true, true, _, _) => "questionGuessedStore",
        (true, _, _, true) => "questionDerived",
        (true, ..) => "questionGuessed",
        (false, true, ..) => "questionStore",
        _ => "questionSignal",
    }
}
