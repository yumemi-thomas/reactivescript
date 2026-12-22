//! src/lib.rs lists the modules so that each uses only those above it. A module that needs one below it has something in it
//! that belongs lower, or in a layer of its own. `check`'s files are one layer, and inside it the state is owned: each part of
//! `Checker` keeps its fields to the file that declares it. The compiler's privacy holds the owners to that; these tests hold
//! the arrangement that makes privacy mean something.
//!
//! The sources are read as Rust tokens, so a comment, a string or the shape of an import cannot hide a use.

use proc_macro2::{Delimiter, TokenStream, TokenTree as T};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    for f in std::fs::read_dir(dir).unwrap().map(|f| f.unwrap().path()) {
        if f.is_dir() { files(&f, out) } else if f.extension().is_some_and(|x| x == "rs") { out.push(f) }
    }
}
fn is(t: Option<&T>, c: char) -> bool {
    matches!(t, Some(T::Punct(p)) if p.as_char() == c)
}
fn word(t: Option<&T>) -> Option<String> {
    match t { Some(T::Ident(i)) => Some(i.to_string()), _ => None }
}
fn group(t: Option<&T>, d: Delimiter) -> Option<Vec<T>> {
    match t { Some(T::Group(g)) if g.delimiter() == d => Some(g.stream().into_iter().collect()), _ => None }
}
/// A file's tokens, without the modules under `#[cfg(test)]`.
fn code(src: &str) -> Vec<T> {
    let all: Vec<T> = src.parse::<TokenStream>().unwrap().into_iter().collect();
    let (mut out, mut i) = (vec![], 0);
    while i < all.len() {
        let test = is(all.get(i), '#') && all.get(i + 1).is_some_and(|t| t.to_string().replace(' ', "") == "[cfg(test)]");
        if test && word(all.get(i + 2)).as_deref() == Some("mod") {
            i += 5; // `# [cfg(test)] mod name { … }`
            continue;
        }
        out.push(all[i].clone());
        i += 1;
    }
    out
}
/// Every run of tokens in `ts`: the file's own, and each group's inside it.
fn each<'t>(ts: &'t [T], f: &mut dyn FnMut(&[T])) {
    f(ts);
    for t in ts {
        if let T::Group(g) = t { each(&g.stream().into_iter().collect::<Vec<_>>(), f) }
    }
}
fn compiler() -> Vec<(String, Vec<T>)> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut all = vec![];
    files(&src, &mut all);
    all.sort();
    let path = |f: &PathBuf| f.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
    all.iter().map(|f| (path(f), code(&std::fs::read_to_string(f).unwrap()))).filter(|(p, _)| p != "check/tests.rs").collect()
}

/// What follows `crate::`: a name, `*`, or the first name of each item of a group, which may hold groups.
fn heads(ts: &[T], out: &mut Vec<String>) {
    if let Some(inner) = group(ts.first(), Delimiter::Brace) {
        for item in inner.split(|t| is(Some(t), ',')).filter(|x| !x.is_empty()) { heads(item, out) }
    } else if is(ts.first(), '*') {
        out.push("*".into());
    } else {
        out.extend(word(ts.first()));
    }
}
/// The modules of the crate that the file at `path` names, through `crate::` or through enough `super::` to reach the top.
fn modules_used(path: &str, code: &[T]) -> Vec<String> {
    let depth = path.split('/').count();
    let mut out = vec![];
    each(code, &mut |ts| {
        for (i, t) in ts.iter().enumerate() {
            let Some(w) = word(Some(t)) else { continue };
            let mut at = i + 1;
            if w == "super" {
                if i > 1 && is(ts.get(i - 1), ':') && word(ts.get(i - 2)).is_some() { continue } // a chain is read from its start
                let mut up = 1;
                while is(ts.get(at), ':') && word(ts.get(at + 2)).as_deref() == Some("super") { (at, up) = (at + 3, up + 1) }
                if up < depth { continue }
            } else if w != "crate" {
                continue;
            }
            if is(ts.get(at), ':') && is(ts.get(at + 1), ':') { heads(&ts[at + 2..], &mut out) }
            // `use crate as c`: the names after it would say nothing
            else if word(ts.get(at)).as_deref() == Some("as") { out.push("*".into()) }
        }
    });
    out
}
/// What code asks of the tree as JSON: a node turned into it, and the key that says which node a value is.
fn json_reads(code: &[T]) -> Vec<String> {
    const KINDS: [&str; 2] = ["\"k\"", "\"/k\""];
    let literal = |t: Option<&T>| matches!(t, Some(T::Literal(l)) if KINDS.contains(&l.to_string().trim_start_matches('r').trim_matches('#')));
    // File-local constants and simple bindings, including ones declared inside a rule.
    let mut keys = BTreeSet::new();
    each(code, &mut |ts| {
        for (i, t) in ts.iter().enumerate() {
            if !matches!(word(Some(t)).as_deref(), Some("const" | "static" | "let")) { continue; }
            let Some(name) = word(ts.get(i + 1)) else { continue };
            let mut decl = ts[i + 2..].iter().take_while(|t| !is(Some(t), ';'));
            if decl.any(|t| is(Some(t), '=')) && literal(decl.next()) { keys.insert(name); }
        }
    });
    let kind = |t: Option<&T>| literal(t) || word(t).is_some_and(|w| keys.contains(&w));
    let mut out = vec![];
    each(code, &mut |ts| {
        for (i, t) in ts.iter().enumerate() {
            if let Some(w @ ("to_json" | "to_value" | "decls_json" | "stmts_json")) = word(Some(t)).as_deref() {
                if word(ts.get(i.wrapping_sub(1))).as_deref() != Some("fn") { out.push(format!("{w}(…)")) }
            }
            // `v["k"]`, `m.get("k")`, `v.pointer("/k")`; a list that starts with one (`&["k"]`) is none of them
            let index = group(Some(t), Delimiter::Bracket).filter(|x| x.len() == 1 && i > 0 && !is(ts.get(i - 1), '&'));
            let asked = matches!(word(Some(t)).as_deref(), Some("get" | "get_mut" | "pointer" | "pointer_mut" | "contains_key" | "remove"));
            let call = if asked { group(ts.get(i + 1), Delimiter::Parenthesis) } else { None };
            if let Some(x) = index.or(call) { if kind(x.first()) { out.push(format!("{t}{}", if asked { "(\"k\")" } else { "" })) } }
            // the text of one: `{"k":…`
            if matches!(t, T::Literal(l) if l.to_string().replace('\\', "").contains("\"k\":")) { out.push(t.to_string()) }
        }
    });
    out
}
/// Each struct a file declares: its name, and its fields with the type of each and whether something outside can reach it.
fn structs(code: &[T]) -> BTreeMap<String, Vec<(String, bool, String)>> {
    let mut out = BTreeMap::new();
    for (i, t) in code.iter().enumerate() {
        if word(Some(t)).as_deref() != Some("struct") { continue }
        let Some(body) = code[i + 2..].iter().take_while(|t| !is(Some(t), ';')).find_map(|t| group(Some(t), Delimiter::Brace)) else { continue };
        let (mut fields, mut angle, mut from) = (vec![], 0, 0);
        for at in 0..=body.len() {
            match body.get(at) {
                Some(T::Punct(p)) if p.as_char() == '<' => angle += 1,
                Some(T::Punct(p)) if p.as_char() == '>' => angle -= 1,
                _ => {}
            }
            if at < body.len() && !(is(body.get(at), ',') && angle == 0) { continue }
            let field = &body[from..at];
            from = at + 1;
            let Some(colon) = field.iter().position(|t| is(Some(t), ':')) else { continue };
            // Follow a qualified path and a Box around a part, e.g. Box<walk::Walk<'a>>.
            let mut ty = &field[colon + 1..];
            while let Some(open) = ty.iter().position(|t| is(Some(t), '<')) {
                if word(ty.get(open.wrapping_sub(1))).as_deref() != Some("Box") { break; }
                ty = &ty[open + 1..];
            }
            let ty = ty.iter().take_while(|t| !is(Some(t), '<')).filter_map(|t| word(Some(t))).last().unwrap_or_default();
            fields.push((word(field.get(colon - 1)).unwrap(), field[..colon].iter().any(|t| word(Some(t)).as_deref() == Some("pub")), ty));
        }
        out.insert(word(code.get(i + 1)).unwrap(), fields);
    }
    out
}

fn tokens(src: &str) -> Vec<T> {
    code(src)
}

#[test]
fn the_scans_see_what_they_look_for() {
    let used = |path: &str, src: &str| modules_used(path, &tokens(src));
    assert_eq!(used("emit.rs", "use crate::ast::Expr; fn f() { crate::serve::request(); }"), ["ast", "serve"]);
    assert_eq!(used("emit.rs", "use crate::{ast::{Expr, Stmt}, check::{self, Opts}, serve as s};"), ["ast", "check", "serve"]);
    assert_eq!(used("emit.rs", "pub(crate) use crate::{{ast, check}, *};"), ["ast", "check", "*"]);
    assert_eq!(used("emit.rs", "use crate as c;"), ["*"]);
    assert_eq!(used("emit.rs", "fn f() { println!(\"{}\", crate::app::run()) }"), ["app"]);
    assert_eq!(used("emit.rs", "use super::{app, serve::request};"), ["app", "serve"]);
    assert_eq!(used("check/runs.rs", "use super::{app}; use super::super::serve;"), ["serve"]);
    assert_eq!(used("check/stands/answers.rs", "use super::super::serve; use super::super::super::app;"), ["app"]);
    assert_eq!(used("emit.rs", "// use crate::app;\n/// crate::app\nfn f() { \"crate::app\"; }\n#[cfg(test)]\nmod tests { use crate::app; }"), [""; 0]);

    let read = |src: &str| json_reads(&tokens(src)).len();
    for src in ["v[\"k\"] == \"id\"", "x.y[\"k\"].as_str()", "m.get(\"k\")", "v.pointer(\"/k\")", "v.pointer(r\"/k\")", "e.to_json()", "serde_json::to_value(e)", "s.contains(\"{\\\"k\\\":\\\"id\\\"\")", "f(|| g!(m.get(\"k\")))"] {
        assert_eq!(read(src), 1, "{src}");
    }
    for src in ["json!({ \"a\": 1 })", "f(&[\"k\"])", "v[\"name\"]", "m.get(\"children\")", "// v[\"k\"]", "fn to_json() {}", "\"/k\""] {
        assert_eq!(read(src), 0, "{src}");
    }

    assert_eq!(read(r#"fn f() { const K: &str = "k"; v[K] }"#), 1);
    assert_eq!(read(r#"const KEY: &str = "/k"; fn f() { v.pointer(KEY) }"#), 1);
    assert_eq!(read(r#"const KEY: &str = "name"; fn f() { v[KEY] }"#), 0);

    let own = structs(&tokens("#[derive(Default)] pub(super) struct A<'a> { /// one\n x: HashMap<K, (V, W)>, pub(super) y: Vec<&'a B>, #[a] z: C } struct U; struct T(u8); struct E {}"));
    let flat = |n: &str| own[n].iter().map(|(a, b, c)| (a.as_str(), *b, c.as_str())).collect::<Vec<_>>();
    assert_eq!(flat("A"), [("x", false, "HashMap"), ("y", true, "Vec"), ("z", false, "C")]);
    assert!(flat("E").is_empty() && !own.contains_key("U") && !own.contains_key("T"));
}

#[test]
fn a_module_uses_only_those_above_it() {
    let src = compiler();
    let lib = &src.iter().find(|f| f.0 == "lib.rs").unwrap().1;
    let order: Vec<String> = (1..lib.len()).filter(|i| word(lib.get(i - 1)).as_deref() == Some("mod")).filter_map(|i| word(lib.get(i))).collect();
    let rank = |m: &str| order.iter().position(|x| x == m);
    let (mut bad, mut seen) = (vec![], 0);
    for (path, code) in &src {
        let top = path.split('/').next().unwrap().trim_end_matches(".rs");
        if matches!(top, "lib" | "main") { continue }
        let me = rank(top).unwrap_or_else(|| panic!("{path}: {top} is not in src/lib.rs's list"));
        for m in modules_used(path, code) {
            let Some(it) = rank(&m) else { panic!("{path}: crate::{m} is no module of src/lib.rs") };
            seen += 1;
            if it > me { bad.push(format!("{path} uses {m}, which is below it")) }
        }
    }
    assert!(seen > 100, "read {seen} uses: the modules moved?");
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// What a rule asks of the tree it asks of the nodes (src/visit.rs): the JSON of one is for what leaves the compiler.
#[test]
fn no_rule_reads_the_tree_as_json() {
    let may = ["ast.rs", "diag.rs", "main.rs"]; // where it is made, a diagnostic's own, and where `rxc --json` prints both
    let bad: Vec<String> = compiler().iter().filter(|(p, _)| !may.contains(&p.as_str())).flat_map(|(p, c)| json_reads(c).into_iter().map(move |x| format!("{p}: {x}"))).collect();
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// The remaining loose fields are explicit exceptions. A new field must belong to a
/// part declared below check.rs, where Rust privacy keeps other rules out.
fn checker_state(src: &[(String, Vec<T>)]) -> (BTreeSet<String>, Vec<String>) {
    let checker = structs(&src.iter().find(|f| f.0 == "check.rs").unwrap().1).remove("Checker").unwrap();
    let loose = [
        ("sites", "Option"), ("scalar_aliases", "HashSet"), ("holds_mode", "Cell"),
        ("model", "ModelBuilder"), ("opts", "Opts"), ("line", "i64"),
        ("resolving_context_failures", "HashSet"), ("later", "Vec"),
        ("factory_inf", "Option"), ("rows_busy", "HashSet"), ("row_envs", "HashMap"),
    ];
    let declared: BTreeMap<_, _> = src.iter().filter(|(p, _)| p.starts_with("check/"))
        .flat_map(|(p, c)| structs(c).into_iter().map(move |(n, f)| (n, (p, f)))).collect();
    let (mut parts, mut bad) = (BTreeSet::new(), vec![]);
    for (field, _, ty) in checker {
        if loose.contains(&(field.as_str(), ty.as_str())) { continue; }
        let Some((path, fields)) = declared.get(&ty) else {
            bad.push(format!("Checker.{field}: {ty} has no owner in check/"));
            continue;
        };
        for (name, public, _) in fields {
            if *public { bad.push(format!("{path}: {ty}.{name} is visible outside its owner")); }
        }
        parts.insert(ty);
    }
    (parts, bad)
}

/// An edit is explicit and lends just one symbol, region or contract. Look in return
/// types (including nested Options and tuples), never in arguments or method bodies.
fn mutable_returns(path: &str, code: &[T]) -> Vec<String> {
    let mut bad = vec![];
    each(code, &mut |ts| {
        for (i, t) in ts.iter().enumerate() {
            if word(Some(t)).as_deref() != Some("fn") { continue; }
            let Some(name) = word(ts.get(i + 1)) else { continue };
            if name == "index_mut" { bad.push(format!("{path}: IndexMut")); continue; }
            let signature = &ts[i + 2..];
            let end = signature.iter().position(|t| is(Some(t), ';') || matches!(t, T::Group(g) if g.delimiter() == Delimiter::Brace)).unwrap_or(signature.len());
            let Some(arrow) = signature[..end].windows(2).position(|w| is(w.first(), '-') && is(w.get(1), '>')) else { continue };
            let result = &signature[arrow + 2..end];
            let mut lends = false;
            each(result, &mut |xs| lends |= xs.iter().any(|t| word(Some(t)).as_deref() == Some("mut")));
            if !lends { continue; }
            let ty = result.iter().cloned().collect::<TokenStream>().to_string();
            if name == "edit" && matches!((path, ty.replace(' ', "").as_str()),
                ("check/scope.rs", "&mutSym<'a>" | "&mutRegion") | ("check/imports.rs", "&mutContract")) { continue; }
            bad.push(format!("{path}: {name} returns {ty}"));
        }
    });
    bad
}

#[test]
fn the_checkers_parts_keep_their_state() {
    let src = compiler();
    let (parts, mut bad) = checker_state(&src);
    assert!(parts.len() >= 15, "{parts:?}");
    for (p, c) in &src {
        if p == "check.rs" || p.starts_with("check/") { bad.extend(mutable_returns(p, c)); }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn checker_boundary_faults_are_detected() {
    let faults = |fields: &str, part: &str| checker_state(&[
        ("check.rs".into(), code(&format!("struct Here {{ a: usize }} struct Checker {{ {fields} }}"))),
        ("check/walk.rs".into(), code(part)),
    ]).1;
    assert!(faults("walk: Box<walk::Walk>", "struct Walk { a: usize }").is_empty());
    for field in ["extra_facts: HashMap<SId, String>", "extra: Here"] {
        assert_eq!(faults(field, "").len(), 1, "{field}");
    }
    assert!(faults("extra: Box<walk::Extra>", "struct Extra { pub(super) a: usize }")[0].contains("Extra.a"));
    for src in [
        "impl Runs { pub(super) fn raw(&mut self) -> &mut HashMap<SId, String> { &mut self.declared } }",
        "impl Runs { fn edit(&mut self) -> Option<&mut String> { None } }",
        "impl std::ops::IndexMut<SId> for Names { fn index_mut(&mut self, s: SId) -> &mut Sym { &mut self.syms[s] } }",
    ] { assert_eq!(mutable_returns("check/runs.rs", &code(src)).len(), 1, "{src}"); }
    assert!(mutable_returns("check/scope.rs", &code("impl Regions { fn edit(&mut self, r: RId) -> &mut Region { &mut self.rs[r] } }")).is_empty());
}

/// These answer from what they are given. One that names the checker can reach every rule's state again.
#[test]
fn the_parts_below_the_rules_do_not_know_the_checker() {
    let src = compiler();
    for part in ["scope", "report", "walk", "closures", "tree"] {
        let code = &src.iter().find(|f| f.0 == format!("check/{part}.rs")).unwrap_or_else(|| panic!("check/{part}.rs is gone")).1;
        let mut names = false;
        each(code, &mut |ts| names |= ts.iter().any(|t| word(Some(t)).as_deref() == Some("Checker")));
        assert!(!names, "check/{part}.rs names Checker");
    }
}
