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
        "fetch" => Some(": JavaScript's globals are not in scope, and the platform's fetch is imported by its own name — `import { fetch } from \"@reactivescript/std/platform\"` (10 SV-7f)"),
        "fail" => Some(": it is no function of the language — `throw` an error (`error Failed(…)`), or import yours"),
        _ => None,
    }
}
/// 10 SV-7f (2026-12-02): the platform's objects and calls `@reactivescript/std/platform` exports by their own names (its
/// rows say what each is): `'c'`, the browser's own (12 SF-5d); `'n'`, a class made with `new`; `'f'`, the rest. ref's
/// `STD_PLATFORM`.
pub fn std_platform_kind(name: &str) -> Option<char> {
    match name {
        "window" | "document" | "navigator" | "location" | "history" | "localStorage" | "sessionStorage" | "alert" | "confirm" | "prompt" => Some('c'),
        "URL" | "URLSearchParams" | "Map" | "Set" | "FormData" | "Headers" => Some('n'),
        "fetch" | "structuredClone" | "encodeURIComponent" | "decodeURIComponent" | "encodeURI" | "decodeURI" | "crypto" | "performance" | "Promise" => Some('f'),
        _ => None,
    }
}
/// SV-7f: UNBOUND's way through for a name of the platform's. ref's `stdPlatform`.
pub fn std_platform(name: &str) -> Option<String> {
    let k = std_platform_kind(name)?;
    let tail = match k {
        'c' => ": the browser's own, read in a handler, an action or an effect's apply block (12 SF-5d)".to_string(),
        'n' => format!(", and made (`new {name}(…)`) where a handler, an action or an effect runs"),
        _ => String::new(),
    };
    Some(format!("{name} is not declared here: JavaScript's globals are not in scope, and the platform's {name} is imported by its own name — `import {{ {name} }} from \"@reactivescript/std/platform\"`{tail} (10 SV-7f)"))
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

/// ST-1, R10-1 (2026-12-05, the tenth re-check): the name in a declared type of an object the runtime keeps whole — no
/// record and no list, so a source that holds it is a signal and not a store, and a path write into it throws: an element
/// or another object of the platform's, a value JavaScript makes with methods of its own (`Date`, `Map`, `URL`, an
/// `Error`), or a class a declaration rows (`is_class`). Where any part of any member of the union names one (`null` and
/// `undefined` aside), the first is answered. `ref/src/names.ts` `wholeObject`.
pub fn whole_object(ty: &str, is_class: &dyn Fn(&str) -> bool) -> Option<String> {
    const WHOLE: &[&str] = &[
        "Date", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "RegExp", "Promise", "Error", "File", "Blob", "FileList", "URL", "URLSearchParams", "FormData", "Headers", "Request", "Response",
        "AbortController", "ImageData", "ImageBitmap", "CanvasRenderingContext2D", "WebGLRenderingContext", "WebGL2RenderingContext", "DOMRect", "IntersectionObserver", "ResizeObserver", "MutationObserver", "PerformanceObserver", "Event", "CSSStyleDeclaration", "DOMTokenList", "Range", "Selection",
    ];
    const EXACT: &[&str] = &[
        "Window", "Document", "Node", "Element", "ShadowRoot", "DocumentFragment", "Text", "WebSocket", "Worker", "SharedWorker", "MessagePort", "BroadcastChannel", "EventSource", "MediaQueryList", "XMLHttpRequest",
        "XMLHttpRequestUpload", "FileReader", "Notification", "Animation", "MediaRecorder", "MediaSource", "SourceBuffer", "AudioNode", "VisualViewport", "ScreenOrientation", "Screen", "PermissionStatus", "NetworkInformation",
        "BatteryManager", "FontFaceSet", "Performance", "WakeLockSentinel", "AbortSignal", "OffscreenCanvas", "PaymentRequest", "PictureInPictureWindow", "Clipboard",
    ];
    let upper = |n: &str| n.chars().next().is_some_and(|c| c.is_ascii_uppercase());
    let named = |n: &str| {
        !n.is_empty()
            && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
            && (EXACT.contains(&n)
                || WHOLE.contains(&n)
                || ((n.starts_with("HTML") || n.starts_with("SVG") || n.starts_with("MathML")) && n.ends_with("Element"))
                || ["IDB", "ServiceWorker", "MediaStream", "RTC", "TextTrack", "SpeechSynthesis", "MIDI"].iter().any(|p| n.starts_with(p))
                || n.ends_with("AudioContext")
                || (n.ends_with("Error") && n.len() > 5 && upper(n))
                || (n.ends_with("Event") && upper(n))
                || is_class(n))
    };
    let mut parts: Vec<String> = vec![];
    let (mut depth, mut part) = (0i32, String::new());
    for c in ty.chars() {
        match c {
            '<' | '(' | '{' | '[' => depth += 1,
            '>' | ')' | '}' | ']' => depth -= 1,
            _ => {}
        }
        if depth == 0 && (c == '|' || c == '&') {
            parts.push(std::mem::take(&mut part));
            continue;
        }
        part.push(c);
    }
    parts.push(part);
    for p in parts {
        let p = p.trim().trim_start_matches('(').trim_end_matches(')').trim();
        let p = p.strip_prefix("readonly ").map_or(p, |x| x.trim_start());
        let end = p.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '$')).unwrap_or(p.len());
        let head = &p[..end];
        let rest = p[end..].trim_start();
        if head.is_empty() || head.chars().next().is_some_and(|c| c.is_ascii_digit()) || !(rest.is_empty() || rest.starts_with('<')) {
            continue;
        }
        if head != "null" && head != "undefined" && named(head) {
            return Some(head.to_string());
        }
    }
    None
}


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
/// C-3 (2026-11-30, the fourth review's N4-4): the methods whose callbacks the platform runs on its own terms —
/// EventTarget's `addEventListener` (a listener, when its event happens: `Some(true)`, later — 2026-12-01, N5-2: where its
/// receiver is one of the platform's targets, `platform_target`, and the apply dispatches none of its type at once,
/// `sync_dispatch`; `removeEventListener` calls none) and a promise's reactions (`then`, `catch`, `finally`: a microtask,
/// `Some(false)`, within the flush).
/// `ref/src/names.ts` `platformMethod`.
pub fn platform_method(name: &str, i: usize) -> Option<bool> {
    match name {
        "addEventListener" | "removeEventListener" => (i == 1).then_some(true),
        "then" | "catch" | "finally" => Some(false),
        _ => None,
    }
}
/// C-3 (2026-12-01, the fifth review's N5-2): the platform's EventTargets whose events the platform dispatches on its own
/// terms — a later task, a frame, the user — named by the interface a type says: a DOM node, the window and the document, a
/// socket, a worker, a channel, a media query list, a request, an AbortSignal (whose `abort()` in the same apply is
/// `sync_dispatch`'s). Not `EventTarget` itself, nor any other type: an object of the app's own, or a library's, may call
/// its listener at once (an emitter, a BehaviorSubject). A type is one of them where every member of its union is
/// (`null` and `undefined` aside), and a member is where any part of its intersection is (`Window & typeof globalThis`).
/// `ref/src/names.ts` `platformTarget`.
pub fn platform_target(ty: &str) -> bool {
    const EXACT: &[&str] = &[
        "Window", "Document", "Node", "Element", "ShadowRoot", "DocumentFragment", "Text", "WebSocket", "Worker", "SharedWorker", "MessagePort", "BroadcastChannel", "EventSource", "MediaQueryList", "XMLHttpRequest",
        "XMLHttpRequestUpload", "FileReader", "Notification", "Animation", "MediaRecorder", "MediaSource", "SourceBuffer", "AudioNode", "VisualViewport", "ScreenOrientation", "Screen", "PermissionStatus", "NetworkInformation",
        "BatteryManager", "FontFaceSet", "Performance", "WakeLockSentinel", "AbortSignal", "OffscreenCanvas", "PaymentRequest", "PictureInPictureWindow", "Clipboard",
    ];
    let named = |n: &str| {
        !n.is_empty()
            && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && (EXACT.contains(&n)
                || ((n.starts_with("HTML") || n.starts_with("SVG") || n.starts_with("MathML")) && n.ends_with("Element"))
                || ["IDB", "ServiceWorker", "MediaStream", "RTC", "TextTrack", "SpeechSynthesis", "MIDI"].iter().any(|p| n.starts_with(p))
                || n.ends_with("AudioContext"))
    };
    let t: String = ty.chars().filter(|c| !c.is_whitespace()).collect();
    let t = t.strip_prefix('(').and_then(|x| x.strip_suffix(')')).unwrap_or(&t);
    let members: Vec<&str> = t.split('|').filter(|m| !m.is_empty() && *m != "null" && *m != "undefined").collect();
    !members.is_empty() && members.iter().all(|m| m.split('&').any(|p| named(p.trim_start_matches('(').trim_end_matches(')'))))
}
/// C-3 (2026-12-01, the fifth review's N5-2): a method that dispatches an event synchronously, whatever it is called on —
/// the listeners of those types run in the call, so a listener added in the same apply is part of the run: `dispatchEvent`
/// and `click()` any type (an activation runs `input`, `change`, `submit` too); `abort()` an AbortSignal's `abort`;
/// `focus()`/`blur()` the focus events; `requestSubmit()` `submit`; `reset()` `reset`; `checkValidity()`/`reportValidity()`
/// `invalid`; `showPopover()`/`hidePopover()`/`togglePopover()` `beforetoggle` (2026-12-02). `Some(&[])`: any type.
/// `ref/src/names.ts` `syncDispatch`.
pub fn sync_dispatch(name: &str) -> Option<&'static [&'static str]> {
    Some(match name {
        "dispatchEvent" | "click" => &[],
        "abort" => &["abort"],
        "focus" | "blur" => &["focus", "focusin", "blur", "focusout"],
        "requestSubmit" => &["submit", "formdata"],
        "reset" => &["reset"],
        "checkValidity" | "reportValidity" => &["invalid"],
        // (2026-12-02, the seventh review's N7-4: a popover's `beforetoggle` is fired in the call)
        "showPopover" | "hidePopover" | "togglePopover" => &["beforetoggle"],
        _ => return None,
    })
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
