//! TY-4b, TY-6 (spec/13): a `.d.rx` as TypeScript — the `.d.ts` a program's projection imports for the JS module the rows
//! declare (MO-8), the `any`s that stand for a module read by its signature (TY-4c), and the boundary check that holds the
//! real module's exports to the rows. Text, with no mappings: a row is kept as text (07 §2), and what TypeScript says of a
//! check is placed on its row by the check's line. Moved out of project.rs (2026-11-29), whose projection of a program is
//! a tree with mappings (tsx.rs) and this is not.

use crate::ast::Span;
use crate::parse::JsDecl;
use crate::signature::{ExportSig, ModSig};
use indexmap::{IndexMap, IndexSet};
use std::collections::{HashMap, HashSet};

pub(crate) fn js_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

/// TY-4c: an `.rx` module read by its signature (MO-9) is typed by the `.d.ts` TypeScript emits from its projection (TY-1c);
/// none is shipped here, so its exports are `any`.
pub(crate) fn signature_stub(sig: &ModSig) -> String {
    sig.exports
        .iter()
        .map(|(n, x)| match x {
            ExportSig::Type(..) => format!("export type {n} = any;"),
            ExportSig::Comp { .. } => format!("export declare function {n}(props: any): any;"),
            // a class is a value and the type of its instances (`errored fallback(e: NotFound)`)
            ExportSig::ErrClass { .. } => format!("export declare const {n}: any;\nexport type {n} = any;"),
            _ => format!("export declare const {n}: any;"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}
/// MO-8: a `.d.rx` as TypeScript's `.d.ts` for the same JS module.
pub(crate) fn declaration_file(decls: &[JsDecl]) -> String {
    let own: IndexSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Type { .. })).map(|d| d.name()).collect();
    let mut head: Vec<String> = vec![];
    if decls.iter().any(|d| matches!(d, JsDecl::Comp { .. } | JsDecl::Fn { shape: crate::parse::Shape::Comp, .. })) {
        // MO-11a: a field's types
        if !own.contains("View") {
            head.push("type View = import(\"@solidjs/web/jsx-runtime\").JSX.Element;".into());
        }
        if !own.contains("Component") {
            head.push("type Component<P = any> = (props: P) => View;".into());
        }
    }
    // MO-8d: a generic component's type parameters come before its props, as a generic function's do
    let fn_of = |props: &[crate::parse::JsProp], tparams: &Option<String>, props_type: &Option<String>| -> String { format!("{}(props: {}) => View", tparams.as_deref().unwrap_or(""), props_text(props, props_type, false)) };
    // MO-11q: `Dialog.Root` and its siblings are members of one exported object (itself a component when it is declared one)
    let mut members: IndexMap<String, Vec<&JsDecl>> = IndexMap::new();
    for d in decls {
        if let JsDecl::Comp { name, .. } = d {
            if let Some((h, _)) = name.split_once('.') {
                members.entry(h.to_string()).or_default().push(d);
            }
        }
    }
    let object_of = |h: &str| -> String {
        let ms: Vec<String> = members[h]
            .iter()
            .map(|m| match m {
                JsDecl::Comp { name, props, tparams, props_type, .. } => format!("{}: {};", &name[h.len() + 1..], fn_of(props, tparams, props_type)),
                _ => unreachable!(),
            })
            .collect();
        format!("{{ {} }}", ms.join(" "))
    };
    let comps: HashSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Comp { .. })).map(|d| d.name()).collect();
    let objects: Vec<String> = members.keys().filter(|h| !comps.contains(h.as_str())).map(|h| format!("export declare const {h}: {};", object_of(h))).collect();
    // MO-8t: `export fn toaster.show(…)` — a method of a declared value, a member of that value's type; of a declared fn,
    // a function of the namespace TypeScript merges with it
    let sig_of = |d: &JsDecl| -> (String, String, String) {
        let JsDecl::Fn { params, ptypes, ret, tparams, refs, shape, opts, .. } = d else { unreachable!() };
        // MO-10a: a `ref` parameter is an accessor in JS; MO-8e: an optional one is `?`
        let ps = params.iter().enumerate().map(|(i, n)| {
            let o = if opts.get(i).copied().unwrap_or(false) { "?" } else { "" };
            match (refs.get(i).copied().unwrap_or(false), ptypes.get(i).and_then(|t| t.as_ref())) {
                (true, t) => format!("{n}{o}: (() => {})", t.map(String::as_str).unwrap_or("any")),
                (false, Some(t)) => format!("{n}{o}: {t}"),
                (false, None) if !o.is_empty() => format!("{n}?: any"),
                (false, None) => n.clone(),
            }
        });
        (tparams.clone().unwrap_or_default(), ps.collect::<Vec<_>>().join(", "), accessor_result(ret.as_ref(), shape))
    };
    let mut methods: HashMap<&str, Vec<&JsDecl>> = HashMap::new();
    for d in decls {
        if let JsDecl::Fn { name, .. } = d {
            if let Some((h, _)) = name.split_once('.') {
                methods.entry(h).or_default().push(d);
            }
        }
    }
    let methods_of = |h: &str| -> &[&JsDecl] { methods.get(h).map_or(&[], Vec::as_slice) };
    head.into_iter()
        .chain(objects)
        .chain(decls.iter().filter(|d| !matches!(d, JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. }) && !matches!(d, JsDecl::Comp { name, .. } | JsDecl::Fn { name, .. } if name.contains('.'))).map(|d| match d {
            // MO-8u: the row named `default` is the module's default export — a word TypeScript does not take as a name
            JsDecl::Comp { name, props, tparams, props_type, .. } if name == "default" => format!("declare function __default{}(props: {}): View;\nexport default __default;", tparams.as_deref().unwrap_or(""), props_text(props, props_type, false)),
            JsDecl::Value { name, ty, .. } if name == "default" => format!("declare const __default: {};\nexport default __default;", ty.as_deref().unwrap_or("any")),
            // SV-7a (2026-12-03): a class's row is its constructor's, and its instances' type under its name
            JsDecl::Fn { name, ctor: true, .. } if name == "default" => {
                let (tp, ps, ret) = sig_of(d);
                format!("declare const __default: {{ new {tp}({ps}): {ret} }};\nexport default __default;")
            }
            JsDecl::Fn { name, ctor: true, .. } => {
                let (tp, ps, ret) = sig_of(d);
                let alias = if own.contains(name.as_str()) { String::new() } else { format!("\nexport type {name}{tp} = {ret};") };
                format!("export declare const {name}: {{ new {tp}({ps}): {ret} }};{alias}")
            }
            JsDecl::Fn { name, .. } if name == "default" => {
                let (tp, ps, ret) = sig_of(d);
                format!("declare function __default{tp}({ps}): {ret};\nexport default __default;")
            }
            JsDecl::Comp { name, props, tparams, props_type, .. } if members.contains_key(name) => format!("export declare const {name}: ({}) & {};", fn_of(props, tparams, props_type), object_of(name)),
            JsDecl::Comp { name, props, tparams, props_type, .. } => format!("export declare function {name}{}(props: {}): View;", tparams.as_deref().unwrap_or(""), props_text(props, props_type, false)),
            JsDecl::Type { text, .. } => format!("export {text}"),
            JsDecl::Error { name, .. } => format!("export declare class {name}$ extends Error {{}}\nexport declare const {name}: (message?: string) => {name}$;\nexport type {name} = {name}$;"),
            JsDecl::Fn { name, .. } => {
                let (tp, ps, ret) = sig_of(d);
                let ms = methods_of(name);
                let ns = if ms.is_empty() { String::new() } else { format!("\nexport declare namespace {name} {{ {} }}", ms.iter().map(|m| { let (tp, ps, ret) = sig_of(m); format!("function {}{tp}({ps}): {ret};", &m.name()[name.len() + 1..]) }).collect::<Vec<_>>().join(" ")) };
                format!("export declare function {name}{tp}({ps}): {ret};{ns}")
            }
            JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. } => unreachable!(), // MO-12a, MO-14: filtered above
            JsDecl::Value { name, ty, .. } => {
                // MO-8g; MO-8t: with the methods its declaration gives rows
                let ms = methods_of(name);
                if ms.is_empty() {
                    format!("export declare const {name}: {};", ty.as_deref().unwrap_or("any"))
                } else {
                    let obj = ms.iter().map(|m| { let (tp, ps, ret) = sig_of(m); format!("{}: {tp}({ps}) => {ret};", &m.name()[name.len() + 1..]) }).collect::<Vec<_>>().join(" ");
                    match ty.as_deref() {
                        Some(t) => format!("export declare const {name}: ({t}) & {{ {obj} }};"),
                        None => format!("export declare const {name}: {{ {obj} }};"),
                    }
                }
            }
        }))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}

/// MO-10b: a declared result's type as JS has it: a `ref` result, or a `ref` part of a tuple or record, is an accessor.
pub(crate) fn accessor_result(ret: Option<&String>, shape: &crate::parse::Shape) -> String {
    use crate::parse::{Part, Shape};
    let accessor = |t: &str| format!("(() => {})", t);
    let Some(r) = ret else { return "any".into() };
    match shape {
        Shape::Part(Part::Ref) => accessor(r),
        // MO-10b: an `as const` tuple
        _ if r.starts_with("readonly ") && r["readonly ".len()..].trim_start().starts_with('[') => {
            format!("readonly {}", accessor_result(Some(&r["readonly ".len()..].trim_start().to_string()), shape))
        }
        Shape::Items(items) if items.contains(&Part::Ref) && r.starts_with('[') && r.ends_with(']') => {
            let xs = crate::parse::split_top(&r[1..r.len() - 1], ",");
            format!("[{}]", xs.iter().enumerate().map(|(i, x)| if items.get(i) == Some(&Part::Ref) { accessor(x.trim()) } else { x.trim().to_string() }).collect::<Vec<_>>().join(", "))
        }
        Shape::Fields(fields) if fields.iter().any(|f| f.1 == Part::Ref) && r.starts_with('{') && r.ends_with('}') => {
            let xs = crate::parse::members(&r[1..r.len() - 1]);
            format!(
                "{{ {} }}",
                xs.iter()
                    .map(|x| match x.find(':') {
                        Some(i) => {
                            let k = x[..i].trim();
                            let name = k.strip_prefix("readonly ").map(str::trim).unwrap_or(k).trim_end_matches('?');
                            let ref_part = fields.iter().any(|f| f.0 == name && f.1 == Part::Ref);
                            format!("{}: {};", k, if ref_part { accessor(x[i + 1..].trim()) } else { x[i + 1..].trim().to_string() })
                        }
                        None => format!("{};", x.trim()),
                    })
                    .collect::<Vec<_>>()
                    .join(" ")
            )
        }
        _ => r.clone(),
    }
}
/// A declared component's props as TypeScript reads them: the record of its fields, or (MO-8o) the type the library
/// declares and, after `&`, the record of the fields that carry words.
/// `held`: for the boundary check (TY-6), where the row's type parameters are found from the library's type alone
/// (`NoInfer`): a field written again must not decide what `Option` is.
fn props_text(props: &[crate::parse::JsProp], props_type: &Option<String>, held: bool) -> String {
    let fs: Vec<String> = props.iter().map(|p| format!("{}{}: {};", p.name, if p.optional { "?" } else { "" }, p.ty.as_deref().unwrap_or("any"))).collect();
    let rec = format!("{{ {} }}", fs.join(" "));
    match props_type {
        None => rec,
        Some(t) if props.is_empty() => t.clone(),
        Some(t) if held => format!("{} & NoInfer<{}>", t, rec),
        Some(t) => format!("{} & {}", t, rec),
    }
}
/// TY-6: the boundary check for a `.d.rx` — its rows as TypeScript types, and the real module's exports assigned to them.
/// A `ref` parameter or result part is an accessor (`() => T`); a component is a function of its declared props; an error
/// class a constructor of an `Error`. Rows TypeScript cannot see (`pure`, `uses`, `pending`, `fails`) are not checked here.
/// Returns the code and, per check, (its line in the code, the declaration's row, the export's name).
pub fn boundary_file(decls: &[JsDecl], module: &str) -> (String, Vec<(usize, Span, String)>) {
    let (code, checks, _) = boundary_checks(decls, module, &[]);
    (code, checks)
}
/// MO-8o, TY-6f: a field of the record after a props' type, held against the library's type for that prop. `at`: the
/// check's line in the code; `row`, `name`: the row (its text, whose line the answer computes); `has`: the line asks that the prop exists (else that the field's
/// type fits it); `says`: the finding, to which TypeScript's reason is added for a type.
pub struct OverlayCheck {
    pub at: usize,
    pub row: Span,
    pub name: String,
    pub prop: String,
    pub has: bool,
    pub says: String,
    /// TY-6g: the line is not a check of its own — what TypeScript says there of a name the line before did not find
    /// ("Did you mean 'data'?") is added to that finding
    pub suggest: bool,
    /// TY-6g: the name is one an `extend` row puts a word on
    pub extend: bool,
}
/// A row's type parameters, read: for each, its modifiers, its name, its bound and its default.
fn tparams_read(tparams: Option<&str>) -> Vec<(String, String, Option<String>, Option<String>)> {
    let Some(t) = tparams.map(str::trim).filter(|t| t.starts_with('<') && t.ends_with('>')) else { return vec![] };
    let is_word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let mut out = vec![];
    for part in crate::parse::split_top(&t[1..t.len() - 1], ",") {
        let mut rest = part.as_str();
        while let Some(r) = ["const ", "in ", "out "].iter().find_map(|m| rest.strip_prefix(m)) {
            rest = r.trim_start();
        }
        let mods = part[..part.len() - rest.len()].to_string();
        let n = rest.find(|c: char| !is_word(c)).unwrap_or(rest.len());
        let (name, rest) = (rest[..n].to_string(), rest[n..].trim());
        if name.is_empty() {
            continue;
        }
        // the default: after the first `=` outside brackets that is not an arrow's
        let (mut depth, mut i) = (0i64, 0);
        while i < rest.len() && !(depth == 0 && rest[i..].starts_with('=') && !rest[i..].starts_with("=>")) {
            depth += crate::parse::nests(rest, i);
            i = crate::parse::token_end(rest, i);
        }
        let (bound, default) = (&rest[..i], rest.get(i + 1..).map(|d| d.trim().to_string()));
        let bound = bound.trim().strip_prefix("extends").map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
        out.push((mods, name, bound, default.filter(|d| !d.is_empty())));
    }
    out
}
/// TypeScript 7.1 (microsoft/TypeScript#64673) relates two instances of a conditional type that distributes over a type
/// parameter, and does not relate an instance of one to the type as it is written: `<T>(v: T) => T extends any[] ? T[number]
/// : T` is not assignable to itself. A row that writes such a conditional is therefore held as an instance: its type is an
/// alias of a parameter of its own (`unknown`), which each of the row's type parameters is bound by besides. What the row
/// says is the same: a parameter bound by `unknown` is bound by nothing, and a default says nothing to an assignment.
fn as_instance(tparams: Option<&str>) -> Option<String> {
    let ps = tparams_read(tparams);
    if ps.is_empty() {
        return None;
    }
    let each = |(mods, name, bound, _): (String, String, Option<String>, Option<String>)| format!("{mods}{name} extends {}", bound.map_or("__Any".into(), |b| format!("({b}) & __Any")));
    Some(format!("<{}>", ps.into_iter().map(each).collect::<Vec<_>>().join(", ")))
}
/// A row's type parameters as types of the block an overlay check is written in, so that the library's props are a type
/// TypeScript can read a prop of (a conditional over a type parameter is not): a parameter is its default, else its
/// bound, else a type of its own that nothing else is; one whose bound comes back to itself is `any`.
pub(crate) fn tparams_held(tparams: Option<&str>) -> String {
    let is_word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let mentions = |text: &str, name: &str| text.match_indices(name).any(|(i, _)| !text[..i].chars().next_back().is_some_and(|c| is_word(c) || c == '.') && !text[i + name.len()..].chars().next().is_some_and(is_word));
    // (name, the type it is held at, or None: a type of its own)
    let mut ps: Vec<(String, Option<String>)> = tparams_read(tparams).into_iter().map(|(_, name, bound, default)| (name, default.or(bound))).collect();
    if ps.is_empty() {
        return String::new();
    }
    // a parameter held at a type that comes back to it would be a circular alias
    let names: Vec<String> = ps.iter().map(|p| p.0.clone()).collect();
    let reaches = |from: usize, ps: &[(String, Option<String>)]| -> bool {
        let mut seen = vec![false; ps.len()];
        let mut todo = vec![from];
        while let Some(i) = todo.pop() {
            let Some(text) = &ps[i].1 else { continue };
            for (j, n) in names.iter().enumerate() {
                if mentions(text, n) {
                    if j == from {
                        return true;
                    }
                    if !seen[j] {
                        seen[j] = true;
                        todo.push(j);
                    }
                }
            }
        }
        false
    };
    for i in 0..ps.len() {
        if reaches(i, &ps) {
            ps[i].1 = Some("any".into());
        }
    }
    ps.iter()
        .map(|(n, held)| match held {
            Some(t) => format!("type {} = {}; ", n, t),
            None => format!("interface {} {{ readonly __rx_type_parameter: {}; }} ", n, js_str(n)),
        })
        .collect()
}
/// TY-6 with, per check of a record's field against the library's props (MO-8o), what it asks.
pub fn boundary_checks(decls: &[JsDecl], module: &str, below_types: &[JsDecl]) -> (String, Vec<(usize, Span, String)>, Vec<OverlayCheck>) {
    let mut overlay: Vec<OverlayCheck> = vec![];
    let own: IndexSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Type { .. })).map(|d| d.name()).chain(below_types.iter().map(|d| d.name())).collect();
    let mut out: Vec<String> = vec![format!("import * as __real from {};", serde_json::to_string(module).unwrap_or_default())];
    if !own.contains("View") {
        out.push("type View = import(\"@solidjs/web\").JSX.Element;".into());
    }
    if !own.contains("Component") {
        out.push("type Component<P = any> = (props: P) => View;".into());
    }
    for d in decls.iter().chain(below_types.iter().filter(|b| !decls.iter().any(|d| matches!(d, JsDecl::Type { .. }) && d.name() == b.name()))) {
        if let JsDecl::Type { text, .. } = d {
            out.push(text.clone());
        }
    }
    let accessor = |t: &str| format!("(() => {})", t);
    let result = accessor_result;
    let mut checks = vec![];
    for d in decls {
        let (name, line, ty) = match d {
            JsDecl::Fn { name, span: line, params, ptypes, refs, ret, shape, tparams, opts, ctor, .. } => {
                let ps: Vec<String> = params
                    .iter()
                    .enumerate()
                    .map(|(i, n)| {
                        let t = ptypes.get(i).and_then(|t| t.clone()).unwrap_or_else(|| "any".into());
                        let t = if refs.get(i).copied().unwrap_or(false) { accessor(&t) } else { t };
                        format!("{}{}: {}", n, if opts.get(i).copied().unwrap_or(false) { "?" } else { "" }, t)
                    })
                    .collect();
                (name, *line, format!("{}{}({}) => {}", if *ctor { "new " } else { "" }, tparams.as_deref().unwrap_or(""), ps.join(", "), result(ret.as_ref(), shape)))
            }
            JsDecl::Comp { name, span: line, props, tparams, props_type, .. } => (name, *line, format!("{}(props: {}) => any", tparams.as_deref().unwrap_or(""), props_text(props, props_type, true))),
            JsDecl::Error { name, span: line, .. } => (name, *line, "abstract new (...args: any[]) => Error".into()),
            JsDecl::Value { name, span: line, ty, .. } => (name, *line, ty.clone().unwrap_or_else(|| "any".into())),
            JsDecl::Type { .. } | JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. } => continue,
        };
        let key = name.replace('.', "$$"); // MO-11q: a member (`Dialog.Trigger`), read as a property of its object
        let tparams = match d {
            JsDecl::Fn { tparams, .. } | JsDecl::Comp { tparams, .. } => tparams.as_deref(),
            _ => None,
        };
        let conditional = |rest: &str| rest.contains(" extends ") && rest.contains('?');
        match (tparams, as_instance(tparams)) {
            (Some(tp), Some(held)) if ty.strip_prefix(tp).is_some_and(conditional) => out.push(format!("type __decl_{}<__Any = unknown> = {}{};", key, held, &ty[tp.len()..])),
            _ => out.push(format!("type __decl_{} = {};", key, ty)),
        }
        out.push(format!("const __check_{}: __decl_{} = __real.{};", key, key, name));
        checks.push((out.len(), line, name.clone()));
        // MO-8o, TY-6f: `P & NoInfer<{ … }>` holds the component to the type and says nothing of the record, which an
        // intersection can only narrow. Each field of the record is held on its own: the library's props have a prop of
        // that name (in one member of a union at least; an index signature has every name), and what the field says
        // the prop is is something the library's type for it takes (the record narrows a prop, it does not retype it).
        if let JsDecl::Comp { props, tparams, props_type: Some(pt), .. } = d {
            let held = tparams_held(tparams.as_deref());
            for p in props {
                let k = js_str(&p.name);
                out.push(format!("{{ {}const __has: __rx_has<{}, {}> = true; }}", held, pt, k));
                overlay.push(OverlayCheck { at: out.len(), row: line, name: name.clone(), prop: p.name.clone(), has: true, suggest: false, extend: false, says: format!("`{}` is written in the record after the props' type, and {} has no prop of that name: a field of the record is a prop of the library's, written again for its words (MO-8o)", p.name, pt) });
                if let Some(t) = &p.ty {
                    out.push(format!("{{ {}const __is: __rx_prop<{}, {}> | undefined = undefined as unknown as ({}); }}", held, pt, k, t));
                    overlay.push(OverlayCheck { at: out.len(), row: line, name: name.clone(), prop: p.name.clone(), has: false, suggest: false, extend: false, says: format!("`{}` is written `{}` in the record after the props' type, and the library's type for that prop does not take it: the record may narrow a prop of {}, not give it another type (MO-8o)", p.name, t, pt) });
                }
            }
        }
    }
    if !overlay.is_empty() {
        // a prop of the props' type, over each member of a union; whether any member has it
        out.push("type __rx_prop<P, K extends PropertyKey> = P extends unknown ? K extends keyof P ? P[K] : never : never;".into());
        out.push("type __rx_has<P, K extends PropertyKey> = [P extends unknown ? K extends keyof P ? true : never : never] extends [never] ? false : true;".into());
    }
    (out.join("\n") + "\n", checks, overlay)
}

/// MO-8k: a package's declaration that is not beside the package's file (the project's `rx-types/`, a shared `@rx-types`
/// package, a generated `.rx-types/` draft) is projected where TypeScript looks for a package's types when it ships none:
/// `node_modules/@types/<scope>__<name>/<subpath or index>.d.ts`.
pub fn types_path_of(dts: &str) -> Option<String> {
    let stem = dts.strip_suffix(".d.rx")?;
    let (root, spec) = if let Some(i) = stem.find("node_modules/.rx-types/") {
        (&stem[..i], &stem[i + "node_modules/.rx-types/".len()..])
    } else if let Some(i) = stem.find("node_modules/@rx-types/") {
        let rest = &stem[i + "node_modules/@rx-types/".len()..];
        let (m, sub) = rest.split_once('/')?;
        return Some(format!("{}node_modules/@types/{m}/{sub}.d.ts", &stem[..i]));
    } else if stem.starts_with("rx-types/") {
        ("", &stem["rx-types/".len()..])
    } else if let Some(i) = stem.find("/rx-types/") {
        (&stem[..i + 1], &stem[i + "/rx-types/".len()..])
    } else {
        return None;
    };
    let seg: Vec<&str> = spec.split('/').collect();
    let n = if spec.starts_with('@') { 2 } else { 1 };
    if seg.len() < n {
        return None;
    }
    let m = seg[..n].join("/").trim_start_matches('@').replacen('/', "__", 1);
    let sub = if seg.len() > n { seg[n..].join("/") } else { "index".to_string() };
    Some(format!("{root}node_modules/@types/{m}/{sub}.d.ts"))
}

