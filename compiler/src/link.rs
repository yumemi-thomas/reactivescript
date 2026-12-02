//! 11 CP-4b (2026-12-02, the runtime study's step 1): how a compiled module reaches the runtime — `ref/compile/link.ts`'s
//! twin. Each helper is the module's import of it by name (`rt$name`, a component as a tag `Rt$Name`), printed on one
//! line after the module's dependencies; the app is `__app`, given first to the helpers that read it; a dependency's
//! factory is stamped with the format a runtime instantiates (`ref/compile/format.ts`).
use crate::ast::{Expr, ExprKind, Lit};
use crate::js::*;

/// 11 CP-4b (2026-12-02): the helpers that take the app first — what each reads of it is said where the runtime
/// defines it; `ref/compile/link.ts`'s `APP_TAKING`, the same list
pub const APP_TAKING: &[&str] = &["action", "api", "awaited", "dget", "dset", "effect", "errorClass", "hoisted", "inferred", "jsClass", "jsError", "key", "lookup", "module", "now", "refresh", "reg", "serverCall", "serverRef", "serverWrap", "word"];
/// What a compiled module imports its helpers from (each by name, `rt$name`), and the stamp on a dependency's factory
pub const RUNTIME: &str = "@reactivescript/runtime";
thread_local! {
    /// the helpers the module being generated names: its import line (`take_rt_names`)
    static RT_NAMES: std::cell::RefCell<std::collections::BTreeSet<String>> = const { std::cell::RefCell::new(std::collections::BTreeSet::new()) };
}
/// The name a module imports a helper as: `rt$name`, a component written as a tag `Rt$Name` (JSX takes a capital as a component)
pub fn rt_local(name: &str) -> String {
    if matches!(name, "Portal" | "TypedErrored") { format!("Rt${name}") } else { format!("rt${name}") }
}
/// The helpers named since the last call, sorted: one module's import (11 CP-4b)
pub fn take_rt_names() -> Vec<String> {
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
    if factory {
        body.push(sexpr(E::Assign("=", Box::new(dot(id("module"), "__rxFormat")), Box::new(E::Num(2.0)))));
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
pub fn source_shape(init: &Expr, keyed: bool) -> Option<&'static str> {
    if primitive_literal(init) && !keyed { Some("signalSource") } else if matches!(init.k, ExprKind::Arr(_) | ExprKind::Rec(_)) { Some("storeSource") } else { None }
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
