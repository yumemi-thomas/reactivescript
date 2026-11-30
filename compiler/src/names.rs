//! 11 CP-4: the language's functions, by scope (`ref/src/names.ts`). A name is its binding's (09 MO-1d): one of these is the
//! language's only where nothing binds it. Every stage asks here, with what its own scope says of the name; none keeps a
//! list of its own.

use crate::ast::Decl;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    /// `len`, `map`, …: pure, `__B.len`
    Fn,
    /// `log`: io, and only in imperative scope
    Log,
    /// AC-6
    Until,
    /// EF-7
    OnSettled,
    /// EF-8
    OnFlush,
}
pub const NAMES: [(&str, Lang); 13] = [
    ("len", Lang::Fn),
    ("str", Lang::Fn),
    ("map", Lang::Fn),
    ("filter", Lang::Fn),
    ("sum", Lang::Fn),
    ("fail", Lang::Fn),
    ("fetch", Lang::Fn),
    ("every", Lang::Fn),
    ("indexOf", Lang::Fn),
    ("log", Lang::Log),
    ("until", Lang::Until),
    ("onSettled", Lang::OnSettled),
    ("onFlush", Lang::OnFlush),
];
/// CP-4c: the scenario prelude's, names of the language in a conformance build and nowhere else.
fn harness(name: &str) -> bool {
    matches!(name, "fetch" | "fail")
}
/// The function of the language `name` is where it is mentioned; `bound`: something binds it there; `conformance`: the
/// program was loaded for the scenario runners (`ModuleSet::conformance`).
pub fn language(name: &str, bound: bool, conformance: bool) -> Option<Lang> {
    if bound || (!conformance && harness(name)) {
        return None;
    }
    NAMES.iter().find(|(n, _)| *n == name).map(|(_, l)| *l)
}
/// MO-10k: a function of the language that answers a primitive, whatever it is given.
pub fn scalar(name: &str, bound: bool) -> bool {
    !bound && matches!(name, "len" | "str" | "sum" | "every" | "indexOf")
}
/// W-1a: a function of the language that answers a list — of rows made anew (`Some(false)`), or of its argument's own.
pub fn list_of(name: &str, bound: bool) -> Option<bool> {
    match name {
        _ if bound => None,
        "map" => Some(false),
        "filter" => Some(true),
        _ => None,
    }
}
/// UNBOUND's reason, for a name of the harness an app has not declared.
pub fn harness_reason(name: &str) -> Option<&'static str> {
    match name {
        "fetch" => Some(": JavaScript's globals are not in scope — export a function that makes the request from a `.js` module (`./api.js`), and import that (`import pure` for a loader)"),
        "fail" => Some(": it is no function of the language — `throw` an error (`error Failed(…)`), or import yours"),
        _ => None,
    }
}
/// What `import { name } from "./prelude"` names, in an import of the prelude.
pub fn in_prelude(d: &Decl, name: &str, conformance: bool) -> bool {
    matches!(d, Decl::Import { prelude: true, .. }) && matches!(language(name, false, conformance), Some(Lang::Fn | Lang::Log))
}
/// The scenario prelude's own module, as a specifier. The loader takes the mark off where the program has such a module
/// itself (a file, or a declaration, of that name): then it is that module's.
pub fn is_prelude(from: &str) -> bool {
    from.starts_with('.') && from.ends_with("/prelude")
}
pub const PRELUDE_FILES: [&str; 8] = [".js", ".ts", ".jsx", ".tsx", ".mjs", ".mts", "/index.js", "/index.ts"];

/// 10 SV-7a (revised 2026-11-29): JavaScript's built-ins `.rx` binds, a closed list — each the built-in's own where nothing
/// binds the name. A member is pure (it only computes) or io (the clock, chance, the console: imperative scope only). `call`:
/// the name called itself (`Some(true)` io); `value`: the name may stand as a value; `make`: `new Name(…)`, io with no
/// arguments (`make_io`: io always). The platform's scheduling (2026-11-30, the fourth review's N4-4): `later`, the
/// argument positions that are `handler` for C-3 (a later task or frame); `settles`, those that run within this flush (a
/// microtask, as `onFlush`'s callback). `ref/src/names.ts` `BUILTINS_JS`, in the same order.
pub struct Builtin {
    pub call: Option<bool>,
    pub value: bool,
    pub make: bool,
    pub make_io: bool,
    /// each member, and whether it is io
    pub members: &'static [(&'static str, bool)],
    pub later: &'static [usize],
    pub settles: &'static [usize],
}
const fn pure(m: &'static str) -> (&'static str, bool) {
    (m, false)
}
const fn timer(later: &'static [usize], settles: &'static [usize]) -> Builtin {
    Builtin { call: Some(true), value: false, make: false, make_io: false, members: &[], later, settles }
}
const fn observer(later: &'static [usize], settles: &'static [usize]) -> Builtin {
    Builtin { call: None, value: false, make: true, make_io: true, members: &[], later, settles }
}
pub const BUILTINS: [(&str, Builtin); 27] = [
    ("Math", Builtin { call: None, value: false, make: false, make_io: false, members: &[pure("abs"), pure("acos"), pure("acosh"), pure("asin"), pure("asinh"), pure("atan"), pure("atan2"), pure("atanh"), pure("cbrt"), pure("ceil"), pure("clz32"), pure("cos"), pure("cosh"), pure("exp"), pure("expm1"), pure("floor"), pure("fround"), pure("hypot"), pure("imul"), pure("log"), pure("log10"), pure("log1p"), pure("log2"), pure("max"), pure("min"), pure("pow"), pure("round"), pure("sign"), pure("sin"), pure("sinh"), pure("sqrt"), pure("tan"), pure("tanh"), pure("trunc"), pure("E"), pure("LN10"), pure("LN2"), pure("LOG10E"), pure("LOG2E"), pure("PI"), pure("SQRT1_2"), pure("SQRT2"), ("random", true)], later: &[], settles: &[] }),
    ("Number", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[pure("isFinite"), pure("isInteger"), pure("isNaN"), pure("isSafeInteger"), pure("parseFloat"), pure("parseInt"), pure("EPSILON"), pure("MAX_SAFE_INTEGER"), pure("MAX_VALUE"), pure("MIN_SAFE_INTEGER"), pure("MIN_VALUE"), pure("NaN"), pure("NEGATIVE_INFINITY"), pure("POSITIVE_INFINITY")], later: &[], settles: &[] }),
    ("String", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[pure("fromCharCode"), pure("fromCodePoint"), pure("raw")], later: &[], settles: &[] }),
    ("Boolean", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[], later: &[], settles: &[] }),
    ("JSON", Builtin { call: None, value: false, make: false, make_io: false, members: &[pure("parse"), pure("stringify")], later: &[], settles: &[] }),
    ("Array", Builtin { call: None, value: false, make: false, make_io: false, members: &[pure("isArray"), pure("from"), pure("of")], later: &[], settles: &[] }),
    ("Object", Builtin { call: None, value: false, make: false, make_io: false, members: &[pure("keys"), pure("values"), pure("entries"), pure("fromEntries"), pure("is"), pure("hasOwn"), pure("groupBy"), pure("getOwnPropertyNames"), pure("getPrototypeOf"), pure("isFrozen"), pure("isSealed"), pure("isExtensible")], later: &[], settles: &[] }),
    ("parseInt", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[], later: &[], settles: &[] }),
    ("parseFloat", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[], later: &[], settles: &[] }),
    ("isNaN", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[], later: &[], settles: &[] }),
    ("isFinite", Builtin { call: Some(false), value: true, make: false, make_io: false, members: &[], later: &[], settles: &[] }),
    ("Date", Builtin { call: Some(true), value: false, make: true, make_io: false, members: &[("now", true), pure("parse"), pure("UTC")], later: &[], settles: &[] }),
    ("console", Builtin { call: None, value: false, make: false, make_io: false, members: &[("log", true), ("info", true), ("warn", true), ("error", true), ("debug", true), ("trace", true), ("table", true), ("dir", true), ("group", true), ("groupEnd", true), ("time", true), ("timeEnd", true), ("count", true), ("assert", true)], later: &[], settles: &[] }),
    ("setTimeout", timer(&[0], &[])),
    ("setInterval", timer(&[0], &[])),
    ("clearTimeout", timer(&[], &[])),
    ("clearInterval", timer(&[], &[])),
    ("requestAnimationFrame", timer(&[0], &[])),
    ("cancelAnimationFrame", timer(&[], &[])),
    ("requestIdleCallback", timer(&[0], &[])),
    ("cancelIdleCallback", timer(&[], &[])),
    ("queueMicrotask", timer(&[], &[0])),
    ("IntersectionObserver", observer(&[0], &[])),
    ("ResizeObserver", observer(&[0], &[])),
    ("PerformanceObserver", observer(&[0], &[])),
    ("MutationObserver", observer(&[], &[0])),
    ("AbortController", observer(&[], &[])),
];
/// C-3 (2026-11-30, the fourth review's N4-4): the methods whose callbacks the platform runs on its own terms, whatever the
/// receiver — EventTarget's `addEventListener` (a listener, when its event happens: `Some(true)`, later; an AbortSignal's
/// `abort` too; `removeEventListener` calls none) and a promise's reactions (`then`, `catch`, `finally`: a microtask, `Some(false)`, within the flush).
/// `ref/src/names.ts` `platformMethod`.
pub fn platform_method(name: &str, i: usize) -> Option<bool> {
    match name {
        "addEventListener" | "removeEventListener" => (i == 1).then_some(true),
        "then" | "catch" | "finally" => Some(false),
        _ => None,
    }
}
/// SV-7a: the built-in `name` is where it is mentioned, or nothing where something binds it.
pub fn builtin(name: &str, bound: bool) -> Option<&'static Builtin> {
    if bound {
        return None;
    }
    BUILTINS.iter().find(|(n, _)| *n == name).map(|(_, b)| b)
}
/// SV-7a: what UNBOUND says of a member of a built-in that is not bound (`Object.assign`, `Math.foo`). `ref/src/names.ts`
/// `builtinMemberMissing`.
pub fn builtin_member_missing(name: &str, member: &str) -> String {
    let b = builtin(name, false).expect("a built-in");
    let why = if name == "Object" && ["assign", "freeze", "seal", "preventExtensions", "defineProperty", "defineProperties", "setPrototypeOf"].contains(&member) { ": it changes the object it is given, which `.rx` writes only with `:=` (W-1a) — make a new one (`{ ...a, ...b }`)" } else { "" };
    let list: Vec<&str> = b.members.iter().map(|m| m.0).collect();
    format!("{name}.{member} is not one of the built-ins `.rx` binds{why} — {name}'s are {} (10 SV-7a); anything else is exported from a `.js` module and imported", list.join(", "))
}
