//! What a declared JavaScript type says (`.d.rx`, MO-10): its aliases, what a call of it answers, and the callbacks it takes.

use crate::declare::*;
use crate::signature::SigParam;
use crate::text::{closes_at, js_trim, split_top};
use crate::ty::*;
use crate::value::{Argument, At, Effect, Mode, Run, Value};
use std::collections::HashMap;

// Only unwrap a complete promise type. Promise<T>[] is an array, and
// Promise<T> & Controls can carry methods on the outer object itself.
pub(crate) fn promise_payload(ty: &str) -> Option<&str> {
    let t = ty_clean(ty);
    let rest = t.strip_prefix("PromiseLike").or_else(|| t.strip_prefix("Promise"))?.trim_start();
    let start = t.len() - rest.len();
    if !rest.starts_with('<') || closes_at(t, start) != Some(t.len() - 1) { return None; }
    Some(t[start + 1..t.len() - 1].trim())
}
// Resolve only locally defined type constructors. Type arguments are inserted
// simultaneously so the caller's names cannot capture another formal.
pub(crate) struct Alias {
    pub(crate) params: Vec<(String, Option<String>)>,
    pub(crate) body: String,
    /// A type parameter of the declaration: a value of it is what the caller gave.
    pub(crate) given: bool,
}
pub(crate) type Aliases = HashMap<String, Alias>;
pub(crate) fn js_aliases(decls: &[JsDecl], generics: Option<&str>) -> Aliases {
    let parameters = split_top(generics.unwrap_or("").trim_start_matches('<').strip_suffix('>').unwrap_or(""), ",");
    let param_name = |s: &str| s.trim_start_matches("const ").split(|c: char| c.is_whitespace() || c == '=').next().unwrap_or("").to_string();
    let mut aliases = HashMap::new();
    for d in decls {
        let JsDecl::Type { name, text, .. } = d else { continue };
        let Some(body) = text.strip_prefix("type").or_else(|| text.strip_prefix("interface"))
            .and_then(|t| t.trim_start().strip_prefix(name)) else { continue };
        let mut body = body.trim();
        let mut params = vec![];
        if body.starts_with('<') {
            let Some(end) = closes_at(body, 0) else { continue };
            for p in split_top(&body[1..end], ",") {
                params.push((param_name(&p), split_top(&p, "=").get(1).cloned()));
            }
            body = body[end + 1..].trim();
        }
        if body.starts_with('=') || body.starts_with('{') {
            aliases.insert(name.clone(), Alias { params, body: body.trim_start_matches('=').trim().into(), given: false });
        }
    }
    // A default alone does not constrain the caller.
    for p in parameters {
        let name = param_name(&p);
        if let Some((_, bound)) = split_top(&p, "=").first().and_then(|t| t.split_once(" extends ")) {
            aliases.insert(name, Alias { params: vec![], body: bound.trim().into(), given: true });
        } else {
            // R-f-6a: a bare type parameter is whatever it is given
            if !name.is_empty() { aliases.insert(name, Alias { params: vec![], body: "unknown".into(), given: true }); }
        }
    }
    aliases
}
pub(crate) fn substitute_type(body: &str, args: &HashMap<&str, String>) -> Option<String> {
    if args.is_empty() { return Some(body.into()); }
    let mut out = String::new();
    let (mut from, mut i) = (0, 0);
    let b = body.as_bytes();
    let ident = |c: u8| c.is_ascii_alphabetic() || matches!(c, b'_' | b'$');
    while i < b.len() {
        if matches!(b[i], b'\'' | b'"' | b'`') {
            i = crate::text::quoted_end(b, i, &mut vec![])?;
            continue;
        }
        if !ident(b[i]) { i += 1; continue; }
        let start = i;
        i += 1;
        while i < b.len() && (ident(b[i]) || b[i].is_ascii_digit()) { i += 1; }
        let Some(arg) = args.get(&body[start..i]) else { continue };
        let after = body[i..].trim_start();
        let after = after.strip_prefix('?').unwrap_or(after).trim_start();
        if after.starts_with([':', '(']) || body[..start].trim_end().ends_with('.') { continue; }
        if out.len() + i - from + arg.len() > 65536 { return None; }
        out.push_str(&body[from..start]);
        if arg.bytes().all(|c| ident(c) || c.is_ascii_digit()) {
            out.push_str(arg);
        } else {
            out.push('(');
            out.push_str(arg);
            out.push(')');
        }
        from = i;
    }
    out.push_str(&body[from..]);
    Some(out)
}
pub(crate) fn instantiate(ty: &str, aliases: &Aliases) -> Option<String> {
    let at = ty.find('<').unwrap_or(ty.len());
    let def = aliases.get(ty[..at].trim_end())?;
    let actual = if at == ty.len() { vec![] } else {
        if closes_at(ty, at) != Some(ty.len() - 1) { return None; }
        split_top(&ty[at + 1..ty.len() - 1], ",")
    };
    if actual.len() > def.params.len() { return None; }
    let mut args = HashMap::new();
    for (i, (name, fallback)) in def.params.iter().enumerate() {
        let arg = match actual.get(i) {
            Some(arg) => arg.clone(),
            None => substitute_type(fallback.as_deref()?, &args)?,
        };
        args.insert(name.as_str(), ty_clean(&arg).to_string());
    }
    substitute_type(&def.body, &args)
}
pub(crate) fn js_return_type(ty: &str, aliases: &Aliases) -> String {
    let mut ty = ty.to_string();
    for _ in 0..32 {
        let Some(body) = instantiate(ty_clean(&ty), aliases) else { break };
        ty = body;
    }
    ty
}
// A recursive type graph is not a tree. Stop at a back edge, and
// bound repeated expansion of the same type through different paths.
pub(crate) struct AliasWalk<'a> {
    pub(crate) aliases: &'a Aliases,
    pub(crate) active: HashMap<String, (usize, Vec<Vec<String>>)>,
    pub(crate) remaining: usize,
}
impl<'a> AliasWalk<'a> {
    fn new(aliases: &'a Aliases) -> Self {
        Self { aliases, active: HashMap::new(), remaining: 256 }
    }
    fn enter(&mut self, name: &str, path: &[String]) -> Option<String> {
        if let Some((depth, cycles)) = self.active.get_mut(name) {
            if path.len() > *depth { cycles.push(path[*depth..].to_vec()); }
            return None;
        }
        let body = instantiate(name, self.aliases)?;
        if self.remaining == 0 || self.active.len() >= 32 { return None; }
        self.active.insert(name.to_string(), (path.len(), vec![]));
        self.remaining -= 1;
        Some(body)
    }
}
// MO-10g/j. Record callback obligations on the callable so aliases and
// higher-order helpers carry them through ordinary argument substitution.
/// G3: where a native fn's parameters carry `key` and `keyed`, as `.d.rx` rows have them.
pub(crate) fn rx_key_marks(params: &[SigParam]) -> (Vec<Option<(bool, Vec<String>)>>, Vec<Option<(bool, Vec<String>)>>) {
    let ts: Vec<Option<String>> = params.iter().map(|p| p.ty.clone()).collect();
    (crate::ty::marked(&ts, "key"), crate::ty::marked(&ts, "keyed"))
}
/// G4: the `handler` marks a native fn's summary bears out: none of its runs or answers calls that parameter (or that
/// field of it) in the fn's own computation. Answers the proven marks and the refused positions.
pub(crate) fn proven_handlers(marks: Vec<Option<(bool, Vec<String>)>>, value: &Value) -> (Vec<Option<(bool, Vec<String>)>>, Vec<(String, bool)>) {
    let mut marks = marks;
    let mut refused = vec![];
    let opaque = |m: &Mode| *m == Mode::Opaque;
    let targets = value.runs.iter().map(|(t, _, m)| (t, opaque(m))).chain(value.answers.iter().map(|(t, _, _, _)| (t, false))).chain(value.adapters.iter().map(|(t, _, _)| (t, false)));
    for (t, host) in targets {
        for (depth, arg, path) in &t.args {
            let (0, Argument::One(i)) = (depth, arg) else { continue };
            let Some(Some((whole, fields))) = marks.get_mut(*i) else { continue };
            if *whole {
                refused.push((format!("parameter {}", i + 1), host));
                marks[*i] = None;
            } else {
                let hit: Vec<String> = match path.first() {
                    Some(f) => fields.iter().filter(|x| *x == f || f.starts_with('\0') || f == "*").cloned().collect(),
                    None => fields.clone(),
                };
                fields.retain(|x| !hit.contains(x));
                refused.extend(hit.into_iter().map(|f| (format!("parameter {}'s `{}`", i + 1, f), host)));
                if fields.is_empty() { marks[*i] = None; }
            }
        }
    }
    let marks = if marks.iter().any(|m| m.is_some()) { marks } else { vec![] };
    (marks, refused)
}
/// MO-10m: a host type that shows no function the host would call, and could still hold one (`any`, `unknown`, a bare
/// type parameter, `object`, `{}`, a name the walk cannot open). Primitives and literals hold no function.
pub(crate) fn ty_opaque(t: &str) -> bool {
    let t = t.trim().trim_start_matches("ref ").trim_start_matches("readonly ").trim();
    let primitive = matches!(t, "string" | "number" | "boolean" | "bigint" | "symbol" | "null" | "undefined" | "void" | "never" | "true" | "false")
        || t.starts_with(['"', '\'', '`', '-']) || t.chars().next().is_some_and(|c| c.is_ascii_digit());
    !t.is_empty() && !primitive
}
/// R-f-6a: a type that says nothing of a function it may hold: what the host does with its answer is not declared. The
/// reference's `tyLoose`.
pub(crate) fn ty_loose(t: &str) -> bool {
    let t: String = ty_clean(t).split_whitespace().collect();
    matches!(t.as_str(), "any" | "unknown" | "object" | "{}" | "Object" | "Function")
}
pub(crate) fn js_call_contract(params: &[Option<String>], handlers: &[Option<(bool, Vec<String>)>], ret: Option<&str>, aliases: &Aliases) -> Option<Box<Value>> {
    let mut out = ret.and_then(|t| js_result_effects(t, aliases)).unwrap_or_default();
    take_calls(&mut out, params, handlers, ret, aliases);
    (!out.empty()).then_some(out)
}
/// Of a primitive: what it is given is asked where it is set up, and its answer is what its row says.
pub(crate) fn js_setup_contract(params: &[Option<String>], handlers: &[Option<(bool, Vec<String>)>], ret: Option<&str>, aliases: &Aliases) -> Option<Box<Value>> {
    let mut out = ret.and_then(|t| js_result_effects(t, aliases)).unwrap_or_default();
    take_calls(&mut out, params, handlers, None, aliases);
    (!out.empty()).then_some(out)
}
/// What calling a JavaScript function does with its parameters, joined to what it answers (`out`).
fn take_calls(out: &mut Value, params: &[Option<String>], handlers: &[Option<(bool, Vec<String>)>], ret: Option<&str>, aliases: &Aliases) {
    // `sole`: the position holds this type alone, no other member beside it (`Listener | undefined`, not `A | B`)
    fn visit(out: &mut Value, index: usize, path: &[String], ty: &str, handler: Option<&(bool, Vec<String>)>, walk: &mut AliasWalk, sole: bool) {
        // R-f-6 / MO-10g (2026-12-14): the callback positions calling it hands the host — the whole argument or a field of
        // it — read through the aliases they name (`fn: Listener`, `type Listener = handler () => void`): one that discards
        // its answer (`voids`), one the host calls later (`handlers`). Every check reads these, not the text.
        let members = ty_members(ty, true);
        let sole = sole && members.len() == 1;
        let here = (index, path.to_vec());
        if sole && (crate::ty::void_callback(ty) || crate::ty::void_callback(&js_return_type(&members[0], walk.aliases))) && !out.voids.contains(&here) { out.voids.push(here.clone()); }
        let marked = crate::ty::parse(ty).is_some_and(|t| t.has("handler"));
        if marked || handler.is_some_and(|(whole, fields)| *whole || (path.len() == 1 && fields.contains(&path[0]))) {
            // review P1 (2026-12-14): a handler that answers (`type Later = handler () => number`) still reads it; recorded
            // before the return, or another member's `voids` erased it
            if !members.iter().all(|m| crate::ty::void_callback(m) || crate::ty::void_callback(&js_return_type(m, walk.aliases))) && !out.answered.contains(&here) { out.answered.push(here.clone()); }
            if !out.handlers.contains(&here) { out.handlers.push(here); }
            return;
        }
        for t in ty_members(ty, true) {
            if let Some(body) = walk.enter(&t, path) {
                let start = out.runs.len();
                visit(out, index, path, &body, handler, walk, sole);
                let (_, cycles) = walk.active.remove(&t).unwrap();
                if !cycles.is_empty() {
                    let routes = format!("\0repeat:{}", serde_json::to_string(&cycles).unwrap());
                    for (target, _, _) in &mut out.runs.edit()[start..] {
                        target.args[0].2.insert(path.len(), routes.clone());
                    }
                }
            } else if matches!(t.as_str(), "Function" | "VoidFunction") || ty_fn(&t) {
                // review P1 (2026-12-14): a member, part or choice that reads the answer keeps it — `voids` alone is only a
                // possible drop (`{kind:'read'; cb:()=>number} | {kind:'discard'; cb:()=>void}`, `(()=>void) & (()=>number)`)
                if t != "VoidFunction" && !crate::ty::void_callback(&t) && !out.answered.contains(&here) { out.answered.push(here.clone()); }
                let target = Value { args: vec![(0, Argument::One(index), path.to_vec())].into(), ..Value::default() };
                // A Promise callback is consumed by the host. The host row
                // describes any failures exposed to the caller.
                // G5 (2026-12-13): so does a union that admits one, `T | Promise<T>` (TanStack's QueryFunction); it was
                // read as synchronous, and every promise-returning closure was ASYNC_CALLBACK
                let mode = if ty_step(&t, &TStep::Call).is_some_and(|r| ty_members(&js_return_type(&r, walk.aliases), true).iter().any(|m| promise_payload(m).is_some())) {
                    Mode::Catch(vec![])
                } else { Mode::Sync };
                out.runs.push((target, Default::default(), mode));
            } else if let parts @ [_, _, ..] = split_top(&t, "&").as_slice() {
                for part in parts { visit(out, index, path, part, handler, walk, sole); }
            } else if let Some(items) = t.strip_prefix('[').and_then(|t| t.strip_suffix(']')).filter(|_| closes_at(&t, 0) == Some(t.len() - 1)) {
                for (i, item) in split_top(items, ",").iter().enumerate() {
                    let mut nested = path.to_vec();
                    nested.push(i.to_string());
                    visit(out, index, &nested, item, handler, walk, true);
                }
            } else if let Some(elem) = ty_step(&t, &TStep::Elem) {
                let mut nested = path.to_vec();
                nested.push("*".into());
                visit(out, index, &nested, &elem, handler, walk, true);
            } else if let Some(fields) = ty_fields(&t).filter(|f| !f.is_empty()) {
                for (key, field) in fields {
                    let mut nested = path.to_vec();
                    nested.push(key);
                    visit(out, index, &nested, &field, handler, walk, true);
                }
            } else if ty_opaque(&t) && instantiate(&t, walk.aliases).is_none() {
                let target = Value { args: vec![(0, Argument::One(index), path.to_vec())].into(), ..Value::default() };
                out.runs.push((target, Default::default(), Mode::Opaque));
            }
        }
    }
    // R-f-6a: where the type says nothing of a function it may be given, in what a callback answers ("()") too
    fn loose(out: &mut Value, index: usize, path: &[String], ty: &str, walk: &mut AliasWalk) {
        if path.len() > 8 { return; }
        let at = |k: String| path.iter().cloned().chain([k]).collect::<Vec<_>>();
        for t in ty_members(ty, true) {
            if ty_loose(&t) {
                let here = (index, path.to_vec());
                if !out.loose.contains(&here) { out.loose.push(here); }
            } else if let Some(body) = walk.enter(&t, path) {
                loose(out, index, path, &body, walk);
                walk.active.remove(&t);
            } else if let parts @ [_, _, ..] = split_top(&t, "&").as_slice() {
                for part in parts { loose(out, index, path, part, walk); }
            } else if let Some(answer) = ty_step(&t, &TStep::Call) {
                loose(out, index, &at("()".into()), &promise_payload(&answer).map(|p| p.to_string()).unwrap_or(answer.clone()), walk);
            } else if let Some(items) = t.strip_prefix('[').and_then(|t| t.strip_suffix(']')).filter(|_| closes_at(&t, 0) == Some(t.len() - 1)) {
                for (j, item) in split_top(items, ",").iter().enumerate() { loose(out, index, &at(j.to_string()), item, walk); }
            } else if let Some(elem) = ty_step(&t, &TStep::Elem).filter(|e| !e.is_empty()) {
                loose(out, index, &at("*".into()), &elem, walk);
            } else {
                for (key, field) in ty_fields(&t).unwrap_or_default() { loose(out, index, &at(key), &field, walk); }
            }
        }
    }
    for (i, ty) in params.iter().enumerate() {
        let Some(t) = ty else { continue };
        visit(out, i, &[], t, handlers.get(i).and_then(Option::as_ref), &mut AliasWalk::new(aliases), true);
        loose(out, i, &[], t, &mut AliasWalk::new(aliases));
    }
    let Some(ret) = ret else { return };
    let (mut given, mut answered) = (vec![], vec![]);
    for asks in [false, true] {
        for (i, ty) in params.iter().enumerate() {
            let Some(t) = ty else { continue };
            let at = Value { args: vec![(0, Argument::One(i), vec![])].into(), ..Value::default() };
            let mut found = vec![];
            gives(&mut found, at, t, handlers.get(i).and_then(Option::as_ref), 0, asks.then_some(&given), &mut AliasWalk::new(aliases));
            if asks { answered.append(&mut found); } else { given.append(&mut found); }
        }
    }
    given.append(&mut answered);
    if given.is_empty() { return; }
    let v = holds(ret, &given, 0, out, &mut AliasWalk::new(aliases), &mut vec![]);
    out.join(v);
}
/// (2026-12-21) A position of a JavaScript function's parameters that may hold a function: the value given there, and the
/// type it is declared as where that is no function (`T`, `any`).
type Given = (Value, Option<String>);
/// The type parameter a type is (`T`), or that a type the walk cannot open is made of (`T[K]`, `Partial<T>`).
fn parameter<'t>(t: &'t str, aliases: &Aliases) -> Option<(&'t str, bool)> {
    let word = |c: char| c.is_alphanumeric() || matches!(c, '_' | '$');
    let known = |n: &str| aliases.get(n).is_some_and(|a| a.given);
    if known(t) { return Some((t, true)); }
    if ty_step(t, &TStep::Call).is_some() || aliases.contains_key(t[..t.find('<').unwrap_or(t.len())].trim_end())
        || ty_step(t, &TStep::Elem).is_some() || split_top(t, "&").len() > 1 || promise_payload(t).is_some() || ty_fields(t).is_some_and(|f| !f.is_empty())
        || t.starts_with('[') { return None; }
    t.split(|c| !word(c)).find(|n| known(n)).map(|n| (n, false))
}
/// Each position of a parameter's type that may hold a function; `asked` (what the parameters hold themselves): what a
/// callback there answers instead, given values of its parameters' types.
fn gives(out: &mut Vec<Given>, at: Value, ty: &str, handler: Option<&(bool, Vec<String>)>, depth: usize, asked: Option<&Vec<Given>>, walk: &mut AliasWalk) {
    if depth > 8 || crate::ty::parse(ty).is_some_and(|t| t.has("handler")) || handler.is_some_and(|h| h.0) { return; }
    for t in ty_members(ty, true) {
        let own = parameter(&t, walk.aliases);
        if let Some((n, _)) = own { if asked.is_none() { out.push((at.clone(), Some(n.to_string()))); } }
        if let Some(body) = walk.enter(&t, &[]) {
            if own.is_none() || body != "unknown" { gives(out, at.clone(), &body, handler, depth, asked, walk); }
            walk.active.remove(&t);
        } else if own.is_some() {
        } else if let parts @ [_, _, ..] = split_top(&t, "&").as_slice() {
            for part in parts { gives(out, at.clone(), part, handler, depth, asked, walk); }
        } else if matches!(t.as_str(), "Function" | "VoidFunction") || ty_fn(&t) {
            let Some(asked) = asked else { out.push((at.clone(), None)); continue };
            let Some(answer) = ty_step(&t, &TStep::Call) else { continue };
            let actual: Vec<Value> = ty_param_types(&t).unwrap_or_default().iter().map(|p| {
                let (mut v, p) = (Value::default(), ty_clean(p));
                for (g, open) in asked { if ty_loose(p) || open.as_deref() == Some(p) { v.join(g.clone()); } }
                v
            }).collect();
            let answered = Value { answers: vec![(at.clone(), actual.into(), vec![], false)].into(), ..Value::default() };
            let answer = promise_payload(&answer).map_or(answer.clone(), str::to_string);
            gives(out, answered.clone(), &answer, None, depth + 1, None, walk);
            gives(out, answered, &answer, None, depth + 1, Some(asked), walk);
        } else if let Some(items) = t.strip_prefix('[').and_then(|t| t.strip_suffix(']')).filter(|_| closes_at(&t, 0) == Some(t.len() - 1)) {
            for (i, item) in split_top(items, ",").iter().enumerate() { gives(out, at.select(&i.to_string()), item, None, depth + 1, asked, walk); }
        } else if let Some(item) = ty_step(&t, &TStep::Elem) {
            gives(out, at.select("*"), &item, None, depth + 1, asked, walk);
        } else if let Some(fields) = ty_fields(&t).filter(|f| !f.is_empty()) {
            // a record may be a wider one, with a function its type does not say
            if asked.is_none() { out.push((at.clone(), Some(t.clone()))); }
            for (key, field) in fields {
                if depth == 0 && handler.is_some_and(|h| h.1.contains(&key)) { continue; }
                gives(out, at.select(&key), &field, None, depth + 1, asked, walk);
            }
        } else if ty_opaque(&t) && asked.is_none() { out.push((at.clone(), Some(t.clone()))); }
    }
}
/// (2026-12-21) What a JavaScript function answers holds what it was given, as far as its types say, and calling that calls
/// it. A `T` is the value given as `T` (`once<T>(f: T): T`, `lazy<T>(f: () => T): () => T`), so it holds what that holds
/// (`At::GIVEN`). An `any` may be anything given. A function may call each function given (`compose(f, g)`). A list of data, a
/// number holds nothing. `known`: what the answer is already declared to be; a command says enough.
fn holds(ty: &str, given: &[Given], depth: usize, known: &Value, walk: &mut AliasWalk, path: &mut Vec<String>) -> Value {
    fn child(ty: &str, given: &[Given], depth: usize, known: &Value, walk: &mut AliasWalk, path: &mut Vec<String>, key: String, out: &mut Value) {
        let known = known.select(&key);
        path.push(key);
        let value = holds(ty, given, depth, &known, walk, path);
        let key = path.pop().unwrap();
        if !value.empty() { out.add(key, value); }
    }
    let mut out = Value::default();
    let held = |of: &str| -> Value {
        let mut out = Value::default();
        for (at, open) in given {
            if of.is_empty() || open.as_deref() == Some(of) { out.join(at.clone().out_of(depth).project(&[At::GIVEN.to_string()])); }
        }
        out
    };
    let calls = || -> Value {
        let runs: Vec<Run> = given.iter().filter(|(_, open)| open.as_deref().is_none_or(ty_loose))
            .map(|(at, _)| (at.clone().out_of(depth + 1), Default::default(), Mode::May)).collect();
        Value { runs: runs.into(), ..Value::default() }
    };
    for member in ty_members(ty, true) {
        let t = member.strip_prefix("ref ").unwrap_or(&member).trim();
        if let Some((n, whole)) = parameter(t, walk.aliases) {
            let v = held(n);
            if v.empty() { continue; }
            // `T[K]` is a part of it; `Partial<T>`, `Ref<T>` hold its parts, or it
            if !whole { out.add("*".into(), v.clone()); }
            out.join(if !whole && t.starts_with(n) { v.select("*") } else { v });
        } else if let Some(body) = walk.enter(t, path) {
            let value = holds(&body, given, depth, known, walk, path);
            walk.active.remove(t);
            out.join(value);
        } else if let Some(payload) = promise_payload(t) {
            out.join(holds(payload, given, depth, known, walk, path));
        } else if let parts @ [_, _, ..] = split_top(t, "&").as_slice() {
            for part in parts { out.join(holds(part, given, depth, known, walk, path)); }
        } else if matches!(t, "Function" | "VoidFunction") || ty_step(t, &TStep::Call).is_some() {
            if known.effect.is_some() { continue; }
            let mut nested = calls();
            if let Some(result) = ty_step(t, &TStep::Call) {
                path.push("\0result".into());
                nested.join(holds(&result, given, depth + 1, known.result.as_deref().unwrap_or(&Value::default()), walk, path));
                path.pop();
            }
            if !nested.empty() { out.join(Value { result: Some(Box::new(nested)), ..Value::default() }); }
        } else if let Some(items) = t.strip_prefix('[').and_then(|t| t.strip_suffix(']')).filter(|_| closes_at(t, 0) == Some(t.len() - 1)) {
            for (i, item) in split_top(items, ",").iter().enumerate() { child(item, given, depth, known, walk, path, i.to_string(), &mut out); }
        } else if let Some(item) = ty_step(t, &TStep::Elem) {
            child(&item, given, depth, known, walk, path, "*".into(), &mut out);
        } else if let Some(fields) = ty_fields(t).filter(|f| !f.is_empty()) {
            out.join(held(t));
            for (name, field) in fields { child(&field, given, depth, known, walk, path, name, &mut out); }
        } else if ty_loose(t) {
            let v = held("");
            // any part of an `any` is one
            if t == "any" && !v.empty() { out.join(Value::any_part()); }
            out.join(v);
            let nested = calls();
            if !nested.empty() { out.join(Value { result: Some(Box::new(nested)), ..Value::default() }); }
        } else if ty_opaque(t) { out.join(held(t)); }
    }
    out
}
/// The verifier needs the same argument paths as invocation checking,
/// including handlers (which are exempt from pure-call restrictions).
pub(crate) fn js_callback_paths(params: &[Option<String>], aliases: &Aliases) -> Vec<(usize, Vec<String>)> {
    let Some(contract) = js_call_contract(params, &[], None, aliases) else { return vec![] };
    let mut paths = Vec::new();
    for (target, _, mode) in contract.runs.iter().cloned() {
        if mode.inert() { continue; }
        for (_, arg, mut path) in target.args {
            let Argument::One(index) = arg else { continue };
            for key in &mut path {
                if key.starts_with("\0repeat:") { *key = "**".into(); }
            }
            let entry = (index, path);
            if !paths.contains(&entry) { paths.push(entry); }
        }
    }
    paths
}
/// MO-10b: a JavaScript result can carry commands. Keep their paths in
/// the same value summary used for native actions, so projecting, renaming,
/// forwarding and serializing the object cannot drop the restriction.
pub(crate) fn js_result_effects(ty: &str, aliases: &Aliases) -> Option<Box<Value>> {
    fn child(ty: &str, walk: &mut AliasWalk, path: &mut Vec<String>, key: String, out: &mut Value) {
        path.push(key);
        let value = collect(ty, walk, path);
        out.add(path.pop().unwrap(), value);
    }
    fn collect(ty: &str, walk: &mut AliasWalk, path: &mut Vec<String>) -> Value {
        let mut out = Value::default();
        let io = ty_io(ty.strip_prefix("readonly ").unwrap_or(ty));
        for member in ty_members(ty, true) {
            let t = member.strip_prefix("ref ").unwrap_or(&member).trim();
            if let Some(body) = walk.enter(t, path) {
                let mut value = collect(&body, walk, path);
                let (_, cycles) = walk.active.remove(t).unwrap();
                if !value.empty() { value.join(Value { cycles: cycles.into(), ..Value::default() }); }
                out.join(value);
            } else if let Some(payload) = promise_payload(t) {
                out.join(collect(payload, walk, path));
            } else if t == "VoidFunction" {
                out.effect = Some(Effect::Io);
            } else if let Some(result) = ty_step(t, &TStep::Call) {
                let owned = ty_cleanup(&result);
                let cleanup = owned.is_some();
                let result = owned.unwrap_or(result);
                let result = result.trim();
                let answer = js_return_type(result, walk.aliases);
                // A possible void answer makes this a command. Keep any possible
                // rejection independently, including in void | Promise<void>.
                let mut may_reject = false;
                if io { out.effect = Some(Effect::Io); }
                for arm in ty_members(&answer, true) {
                    let arm = js_return_type(&arm, walk.aliases);
                    let payload = promise_payload(&arm);
                    may_reject |= payload.is_some();
                    // R-g (2026-12-14): so does answering what undoes it (`subscribe(…): () => void`): the call did
                    // something to undo — a listener added, a blocker set
                    if ty_clean(&arm) == "void" || payload.is_some_and(|p| ty_clean(p) == "void") || ty_clean(&arm) == "VoidFunction" || ty_disposer(&arm) {
                        out.effect = Some(Effect::Io);
                    }
                }
                path.push("\0result".into());
                let mut nested = collect(result, walk, path);
                if matches!(ty_members(&answer, true).as_slice(), [one] if ty_disposer(one)) { nested.disposer = true; nested.cleanup = cleanup; }
                path.pop();
                if may_reject { nested.promise.push("Error".into()); }
                // R-g (2026-12-14): its own callback parameters are call positions, as a declared fn's are (MO-10g): an
                // action or io function given to one while rendering may run there (IO-2), unless the parameter says
                // `handler` (written on it, on a field of it, or on the alias it names). They are what calling it does:
                // its result's runs.
                let params: Vec<Option<String>> = ty_param_types(t).into_iter().flatten().map(Some).collect();
                if !params.is_empty() {
                    take_calls(&mut nested, &params, &alias_marked(&params, "handler", walk.aliases), Some(result), walk.aliases);
                }
                if !nested.empty() { out.join(Value { result: Some(Box::new(nested)), ..Value::default() }); }
            } else if let parts @ [_, _, ..] = split_top(t, "&").as_slice() {
                // A callable can itself carry commands. Parse a bare arrow
                // first so an intersection in its result stays on the result.
                for part in parts { out.join(collect(part, walk, path)); }
            } else if let Some(ty) = ty_step(t, &TStep::Elem) {
                child(&ty, walk, path, "*".into(), &mut out);
            } else if let Some(fields) = ty_fields(t) {
                for (name, field) in fields {
                    child(&field, walk, path, name, &mut out);
                }
            } else if let Some(items) = t.strip_prefix('[').and_then(|t| t.strip_suffix(']')) {
                for (i, item) in split_top(items, ",").iter().enumerate() {
                    child(item, walk, path, i.to_string(), &mut out);
                }
            }
        }
        out
    }
    let v = collect(ty, &mut AliasWalk::new(aliases), &mut vec![]);
    (!v.empty()).then(|| Box::new(v))
}
/// R-g (2026-12-14): a function type's parameter types, as written (`(fn: handler () => void, n?: number) => T`), words
/// kept. None: not a function type the text shows. The ref's `tyParamTypes`.
pub(crate) fn ty_param_types(t0: &str) -> Option<Vec<String>> {
    let mut t = js_trim(t0);
    loop {
        let before = t;
        for w in ["readonly ", "handler ", "tracked "] { if let Some(r) = t.strip_prefix(w) { t = js_trim(r); } }
        if ty_io(t) { t = js_trim(&t[2..]); }
        if t == before { break; }
    }
    // its own type parameters: `<T>(f: T) => T`
    if t.starts_with('<') { t = js_trim(&t[closes_at(t, 0)? + 1..]); }
    if !t.starts_with('(') { return None; }
    let end = closes_at(t, 0)?;
    if !js_trim(&t[end + 1..]).starts_with("=>") { return None; }
    Some(split_top(&t[1..end], ",").iter().map(|p| js_trim(p)).filter(|p| !p.is_empty()).map(|p| {
        let parts = split_top(p.strip_prefix("...").unwrap_or(p), ":");
        if parts.len() > 1 { js_trim(&parts[1..].join(":")).to_string() } else { "any".to_string() }
    }).collect())
}
/// R-g (2026-12-14): `rx_marked` through type aliases — a parameter, or a field of a record parameter, whose type names an
/// alias of a type the word marks (`type Listener = handler () => void`). The ref's `aliasMarked`.
pub(crate) fn alias_marked(ptypes: &[Option<String>], word: &str, aliases: &Aliases) -> Vec<Option<(bool, Vec<String>)>> {
    fn named(t: &str) -> bool {
        let mut cs = t.char_indices();
        if !cs.next().is_some_and(|(_, c)| c.is_ascii_alphabetic() || c == '_' || c == '$') { return false; }
        let end = t.char_indices().find(|&(_, c)| !(c.is_ascii_alphanumeric() || c == '_' || c == '$' || c == '.')).map_or(t.len(), |(i, _)| i);
        let rest = &t[end..];
        rest.is_empty() || (rest.starts_with('<') && rest.ends_with('>'))
    }
    let resolve = |t0: &str| {
        let mut t = js_trim(t0).to_string();
        for _ in 0..16 {
            if !named(&t) { break; }
            let Some(body) = instantiate(&t, aliases) else { break };
            t = js_trim(&body).to_string();
        }
        t
    };
    let resolved: Vec<Option<String>> = ptypes.iter().map(|t0| t0.as_deref().map(|t0| {
        let t = resolve(t0);
        if !(t.starts_with('{') && t.ends_with('}') && closes_at(&t, 0) == Some(t.len() - 1)) { return t; }
        let fields: Vec<String> = split_top(&t[1..t.len() - 1], ",;").iter().map(|f| match f.find(':') {
            Some(i) => format!("{}: {}", &f[..i], resolve(&f[i + 1..])),
            None => f.clone(),
        }).collect();
        format!("{{ {} }}", fields.join("; "))
    })).collect();
    crate::ty::marked(&resolved, word)
}
/// Whether a declared type is a primitive's — `string`, `number`, `boolean`, `bigint`, `null`, `undefined`, `void`, a
/// literal, or a union of those: a value of it holds nothing.
pub fn ty_scalar(t: &str) -> bool {
    let ms = ty_members(t, false);
    !ms.is_empty()
        && ms.iter().all(|m| {
            matches!(m.as_str(), "string" | "number" | "boolean" | "bigint" | "null" | "undefined" | "void" | "never" | "true" | "false")
                || (!m.is_empty() && m.trim_start_matches('-').chars().all(|c| c.is_ascii_digit() || c == '.') && m.chars().any(|c| c.is_ascii_digit()))
                || (m.len() >= 2 && ((m.starts_with('"') && m.ends_with('"')) || (m.starts_with('\'') && m.ends_with('\''))) && !m[1..m.len() - 1].contains(['"', '\'']))
        })
}
pub use crate::ty::ty_disposer;
/// Whether a declared type is a function's.
pub fn ty_fn(t: &str) -> bool {
    ty_step(t, &TStep::Call).is_some()
}
