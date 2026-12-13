//! MO-8y, TY-6g (2026-11-30, the third review's R3-1): the names an `extend` row puts its words on, held against the type
//! the row below names. `extend fn useQuery: { dta: pending fails(Error) }` compiled, and the error boundary it asked for
//! was then not asked for: the overlay holds a name only where the row below writes the record out (`overlay::apply`),
//! and the result types of the libraries that matter are names (`UseQueryResult<TData, TError>`). So each name — a field
//! of the result, a field of a parameter's options, a prop — is asked of TypeScript in the boundary check (TY-6), with
//! the types the declaration below states: a general rule over types, which writes no word and knows no package.
use crate::ast::Span;
use crate::dts::{js_str, tparams_held, OverlayCheck};
use crate::parse::JsDecl;

/// A name an `extend` row puts a word on. `ty`: the type the row below gives what it is a name of, as written;
/// `tparams`: the row's; `what`: what that is; `unwrap`: a parameter that is an accessor of its options (`() => Options`)
/// is asked for the options.
pub struct NameCheck {
    pub row: Span,
    pub name: String,
    pub field: String,
    pub ty: String,
    pub tparams: Option<String>,
    pub what: String,
    pub unwrap: bool,
}
/// The names a file's `extend` rows put words on (`rows`: the file's own rows, the extended ones with their words on —
/// their types are the row's below). A type written out as a record is the overlay's own to hold, and what has no type
/// says nothing.
pub fn names(text: &str, rows: &[JsDecl]) -> Vec<NameCheck> {
    let Ok((_, extends)) = crate::overlay::split(text) else { return vec![] };
    let written = |t: &str| {
        let x = t.trim();
        x.len() >= 2 && x.starts_with('{') && x.ends_with('}')
    };
    let mut out = vec![];
    for e in &extends {
        let Some(row) = rows.iter().find(|r| !matches!(r, JsDecl::Import { .. } | JsDecl::Host { .. }) && r.name() == e.name) else { continue };
        let mut add = |field: &str, ty: &str, tparams: &Option<String>, what: String, unwrap: bool| out.push(NameCheck { row: e.span, name: e.name.clone(), field: field.to_string(), ty: ty.to_string(), tparams: tparams.clone(), what, unwrap });
        match row {
            JsDecl::Fn { params, ptypes, ret, tparams, .. } if !e.comp => {
                if let Some(rt) = ret.as_deref().filter(|t| !written(t)) {
                    for f in e.held.iter().map(|h| &h.0).chain(e.io.iter()) {
                        add(f, rt, tparams, "the type the row below gives the result".to_string(), false);
                    }
                }
                for p in &e.places {
                    let Some(i) = params.iter().position(|n| n.trim_start_matches("...") == p.name) else { continue };
                    let Some(pt) = ptypes.get(i).and_then(|t| t.as_deref()).filter(|t| !written(t)) else { continue };
                    for (f, _) in &p.fields {
                        add(f, pt, tparams, format!("the type the row below gives the parameter {}", p.name), true);
                    }
                }
            }
            JsDecl::Comp { props_type: Some(pt), tparams, .. } if e.comp => {
                for p in &e.places {
                    for (f, _) in &p.fields {
                        add(f, pt, tparams, "the type the row below gives the props".to_string(), false);
                    }
                }
            }
            _ => {}
        }
    }
    out
}
/// The checks, written after the boundary check's own lines. The first line of each asks whether the type has the name
/// (in one member of a union at least; an index signature has every name); the second reads it off a value of the
/// type, for what TypeScript says of a name that is not there ("Did you mean 'data'?": `suggest`).
pub fn append(code: &mut String, overlay: &mut Vec<OverlayCheck>, names: &[NameCheck]) {
    if names.is_empty() {
        return;
    }
    let mut at = code.matches('\n').count();
    let mut push = |code: &mut String, line: String| {
        code.push_str(&line);
        code.push('\n');
        at += 1;
        at
    };
    for n in names {
        let held = tparams_held(n.tparams.as_deref());
        let ty = if n.unwrap { format!("__rx_given<{}>", n.ty) } else { format!("NonNullable<{}>", n.ty) };
        let k = js_str(&n.field);
        let line = push(code, format!("{{ {}const __has: __rx_named<{}, {}> = true; }}", held, ty, k));
        let short: String = if n.ty.chars().count() > 120 { n.ty.chars().take(120).chain("…".chars()).collect() } else { n.ty.clone() };
        overlay.push(OverlayCheck { at: line, row: n.row, name: n.name.clone(), prop: n.field.clone(), has: true, suggest: false, extend: true, says: format!("`{}` is named in the `extend` row, and {} — `{}` — has nothing of that name: a word put on what is not there checks nothing (09 MO-8y)", n.field, n.what, short) });
        if n.field.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_' || c == '$') && n.field.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '$') {
            let line = push(code, format!("{{ {}void (undefined as unknown as {}).{}; }}", held, ty, n.field));
            overlay.push(OverlayCheck { at: line, row: n.row, name: n.name.clone(), prop: n.field.clone(), has: true, suggest: true, extend: true, says: String::new() });
        }
    }
    // what a parameter is given: the options, or — where the library takes an accessor of them — what it answers; and
    // whether a type has a name (over each member of a union)
    push(code, "type __rx_given<T> = NonNullable<T> extends infer U ? U extends (...args: any) => infer R ? NonNullable<R> : U : never;".into());
    push(code, "type __rx_named<P, K extends PropertyKey> = [P extends unknown ? K extends keyof P ? true : never : never] extends [never] ? false : true;".into());
}
