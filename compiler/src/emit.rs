//! The code generator (spec/11 CP-1a, a port of `ref/compile/emit.ts`): a checked program → one JavaScript module per `.rx`
//! module (MO-1), the reactive lowering as `__rt` calls (CP-4b), the views as JSX, which Solid's compiler then lowers for the
//! target (`lower_views`, CP-1b). Lexical scopes become JS scopes: every region is a JS function, every declaration a
//! `const`. Names are mangled (`v$x` the value or accessor, `w$x` a source's writer, `p$x` a companion `pre` memo). The
//! module is a tree (`js.rs`), never text (CP-3).
use crate::ast::{IdMap, IdSet, NodeId, Span};

use crate::ast::{instantiates, kept_parts, Decl, Expr, ExprKind, Field, Lit, Markup, MarkupKind, PathSeg, Program, Stmt, StmtKind};
use crate::awaits::{inner_catches, is_handler, non_tail_awaits, view_readers};
use crate::ast::{any_node, children, constant, has_await, own_use, program_nodes, uses_now, Node};
use crate::check::unwrap_server;
use crate::js::*;
use crate::link::{rt, rt_tag, rtc, take_rt_names};
use crate::modules::{defaulted, given, shown, shown_in, takes_view, type_only, types_of, views_of, Given, ModuleSet, Types};
use crate::names::{builtin, in_prelude, language, scalar, Lang};
use crate::parse::{JsDecl, Part, Shape as FShape};
use crate::signature::ExportSig;
use indexmap::{IndexMap, IndexSet};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq)]
pub struct CompileError(pub String);
type R<T> = Result<T, CompileError>;
fn fail<T>(msg: impl Into<String>) -> R<T> {
    Err(CompileError(msg.into()))
}

const VOID_TAGS: &[&str] = &["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"];
fn mg(n: &str) -> String {
    format!("v${n}")
}
/// MO-8t: an import's names, and after each the methods its declaration gives rows of their own (`export fn
/// toaster.show(…)`): each is bound as a declared fn is, under the name the loader gave its mentions (`toaster.show`),
/// and written as that member of the import (`v$toaster.show`)
fn with_methods(names: &[crate::ast::ImportName], ds: Option<&Vec<JsDecl>>) -> Vec<crate::ast::ImportName> {
    let mut out = vec![];
    for n in names {
        out.push(n.clone());
        let prefix = format!("{}.", n.name);
        for m in ds.map(|v| v.as_slice()).unwrap_or(&[]) {
            if let JsDecl::Fn { name, .. } = m {
                if name.starts_with(&prefix) {
                    out.push(crate::ast::ImportName { name: name.clone(), alias: format!("{}{}", n.alias, &name[n.name.len()..]) });
                }
            }
        }
    }
    out
}
/// a component: an uppercase JSX tag
fn cm(n: &str) -> String {
    format!("V${n}")
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Acc,
    Src,
    Val,
    Fn,
    Ifn,
    /// MO-10: a declared JS primitive
    Jfn,
    Act,
    Comp,
}
/// MO-10i (2026-12-01, the sixth review's N6-2): a list's own methods that call a function they are given with the list's
/// rows (JavaScript's closed list): a JavaScript function given there is lent the rows (`__rt.lendEach`).
const EACH: &[&str] = &["map", "forEach", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight", "toSorted"];
/// N6-2: what a function value is called in a message (`ref/compile/emit.ts`'s `fnName`).
fn fn_name(e: &Expr) -> String {
    match &e.k {
        ExprKind::Id(n) => n.clone(),
        ExprKind::Member { o, p, .. } => match &o.k {
            ExprKind::Id(r) => format!("{r}.{p}"),
            _ => p.clone(),
        },
        ExprKind::Index { o, .. } => format!("{}[…]", fn_name(o)),
        ExprKind::Call { f, .. } => format!("{}(…)", fn_name(f)),
        _ => "the function".to_string(),
    }
}
/// N5-1: what a method is called on (`Gen::receiver`).
#[derive(Clone, Copy, PartialEq)]
enum Recv {
    Js,
    Value,
    Lang,
}
#[derive(Clone)]
struct FnRef {
    params: Vec<(String, bool)>,
    /// its declaration (`Gen::holder`)
    decl: Option<NodeId>,
}
/// A declaration a binding is of: one of the set's, or in a copy the lowering made (`Gen::made`).
enum Held<'p> {
    Set(&'p Decl),
    Made(std::rc::Rc<Decl>),
}
impl Held<'_> {
    fn get(&self, id: NodeId) -> &Decl {
        match self {
            Held::Set(d) => d,
            Held::Made(m) => crate::ast::decl_in(m, id).expect("a made declaration holds what it was found in"),
        }
    }
}
#[derive(Clone)]
struct Bind {
    kind: Kind,
    js: String,
    /// RG-4b: a component's props, or a projection of them that holds a view
    given: Option<Given>,
    /// RG-4c: a context that holds a view
    view_ctx: bool,
    /// RG-4c: a component's props: the views it shows (`<props.f … />`), and whether it takes plain content as well
    shows: Vec<(String, bool)>,
    /// RG-4c: a component whose children are a view or plain content
    plain: bool,
    /// RG-4c: a component whose children are a value
    kids_value: bool,
    w: Option<String>,
    f: Option<FnRef>,
    prev: Option<String>,
    /// `client` JS (12 SF-5b)
    client: bool,
    /// MO-10: a primitive's result (Jfn), or an instance's (with `inst`, the name of its raw result)
    shape: Option<FShape>,
    inst: Option<String>,
    /// MO-10i: a library's draft (a callback's parameter, or a turn of a loop over a path of one): a place, read as a copy
    draft: bool,
    /// MO-10i: a JS fn's callbacks whose parameters are its drafts (argument, parameter positions); its result's
    /// function parts that take such callbacks, by tuple index or field
    drafts: Vec<(usize, Vec<usize>)>,
    part_drafts: Vec<(String, Vec<(usize, Vec<usize>)>)>,
    /// MO-10i, N7-3: the fields of an options record whose callbacks a JS fn gives a library's draft
    field_drafts: Vec<(usize, String, Vec<usize>)>,
    /// MO-10i (2026-11-22): a JS module's name — a draft it is called with is lent, not given; and the parameters its
    /// declaration marks `draft`, which are given the draft itself
    js_fn: bool,
    draft_args: Vec<usize>,
    /// E-9b: the equation whose expression a name stands for where it is read; its place among the names of a call that
    /// are evaluated once, and whether it is read apart
    sub: Option<NodeId>,
    shared: Option<(usize, bool)>,
    /// R-11a: its own declaration, where it is an equation or a source with a question, and the scope it is read in: what
    /// reads it reads ahead if it does
    of: Option<(NodeId, Env)>,
    /// W-1c (2026-11-29): a `let` of imperative scope, which a write of the whole value assigns
    let_local: bool,
    /// N6-2 (2026-12-01): a `let` local whose value where it was declared is JavaScript's (`js_origin`), until it is
    /// written again
    js_init: bool,
    /// Honest words, part A (2026-12-01): a `let` local the handler made to be filled — a list or a record written where
    /// it is declared, or a list's copy (`own_container`) — that nothing writes again: lent as itself ('o')
    own_init: bool,
    /// N6-2: a JS import its declaration says is no function
    not_fn: bool,
    /// AC-1l (2026-12-02): an answer — a `let` of an `await`, a callback's parameter in an effect's apply — that a write of
    /// a whole source lands only if no later run of the same action (or apply) has written that source (`__rt.over`)
    answer: bool,
}
/// RG-4c: a component whose children are a view or plain content.
fn takes_plain(d: &Decl, types: &Types) -> bool {
    matches!(d, Decl::Component { props, props_type, decls, view, tparams, .. } if shown(props, props_type.as_deref(), decls, view, types, tparams.as_deref()).get("children").is_some_and(|v| v.mixed))
}
/// RG-4c: children that are a value — declared a value's type (`children: number[]`), or used as one where every caller
/// gives one (`kids_value`) — are given as the value written between the tags, not as content to show.
fn kids_as_value(d: &Decl, types: &Types) -> bool {
    matches!(d, Decl::Component { props_type, tparams, kids_value, .. } if *kids_value || takes_view(props_type.as_deref(), types, "children", tparams.as_deref()) == Some(false))
}
/// 09 MO-15a (2026-12-01): the words of a JS fn's row a development build checks (`__rt.word`'s last argument): `pure`
/// (the row's) or `import-pure`, `instantiates`, and each callback place marked `handler` or `listener(…)` —
/// `handler:<i>`, `handler:<i>.<field>`, `listener:<i>`, `listener:<i>.<field>`. Of a class's row (its constructor is
/// called with `new`), only `pure` or `import-pure` (MO-15d); none for a row with none of them. A drafted row's words are rx-declare's, proven by the
/// code (MO-8v): only what the import claims of it, `import pure`, is checked. `ref/compile/emit.ts`'s `rowWords`.
fn row_words(decls: Option<&[JsDecl]>, name: &str, import_pure: bool, import_reads: bool, drafted: bool) -> Option<String> {
    // (`import pure` over a module no declaration covers: the word is the import's alone; MO-15f: `import reads` too)
    let row = decls.and_then(|ds| ds.iter().find(|y| y.name() == name));
    let Some(JsDecl::Fn { pure, reads, instantiates, cbs, listens, ctor, side, draft_args, refs, .. }) = row else {
        return (row.is_none() && (import_pure || import_reads)).then(|| if import_pure { "import-pure" } else { "import-reads" }.to_string());
    };
    // (MO-15f: a drafted row that says `reads` is proven, and `pure` on the import does not lower it — nothing to check)
    let import_pure = import_pure && !(drafted && *reads);
    // (a server fn is not called where the check runs, and a wrapper would keep its module in the client's bundle)
    if *side == Some(crate::ast::Side::Server) {
        return None;
    }
    // (a class's row: its constructor is called with `new`, and only a claim that it is pure is checked — MO-15d asks
    // again what each `new` made; a drafted row's `pure` is proven, MO-8v)
    if *ctor {
        return (*pure && !drafted).then(|| "pure".to_string()).or_else(|| (import_pure && !*pure).then(|| "import-pure".to_string()));
    }
    if drafted {
        return (import_pure && !*pure).then(|| "import-pure".to_string()).or_else(|| (import_reads && !*pure && !*reads).then(|| "import-reads".to_string()));
    }
    let mut out: Vec<String> = vec![];
    // (MO-15f: a row's `reads`, or the import's, where no `pure` is said)
    out.extend([(*pure, "pure"), (import_pure && !*reads, "import-pure"), (*reads, "reads"), (import_reads, "import-reads")].into_iter().find(|w| w.0).map(|w| w.1.to_string()));
    if *instantiates {
        out.push("instantiates".into());
    }
    let listened = |i: usize, f: Option<&str>| listens.iter().any(|(j, lf, ..)| *j == i && lf.as_deref() == f);
    for (i, c) in cbs.iter().enumerate() {
        let Some((whole, fields)) = c else { continue };
        if *whole && !listened(i, None) {
            out.push(format!("handler:{i}"));
        }
        let (every, named): (Vec<&String>, Vec<&String>) = fields.iter().partition(|f| f.as_str() == crate::parse::EVERY_FIELD || f.starts_with('!'));
        for f in named {
            if !listened(i, Some(f)) {
                out.push(format!("handler:{i}.{f}"));
            }
        }
        if every.iter().any(|f| f.as_str() == crate::parse::EVERY_FIELD) {
            let not: String = every.iter().filter(|f| f.starts_with('!')).map(|f| f.as_str()).collect();
            out.push(format!("handler:{i}.{}{not}", crate::parse::EVERY_FIELD));
        }
    }
    for (i, f, ..) in listens {
        out.push(match f {
            Some(f) => format!("listener:{i}.{f}"),
            None => format!("listener:{i}"),
        });
    }
    // (re-check 12's N12-5, N12-4: a `draft` parameter, watched after the call; a `ref` parameter of a `pure` claim, read-only)
    out.extend(draft_args.iter().map(|i| format!("draft:{i}")).chain(refs.iter().enumerate().filter(|r| *r.1 && (*pure || import_pure)).map(|(i, _)| format!("ref:{i}"))));
    if out.is_empty() { None } else { Some(out.join(" ")) }
}
/// Honest words, part A: a list's methods that answer a new list (ECMAScript's), whatever the list holds.
const COPYING: [&str; 7] = ["slice", "concat", "toSorted", "toReversed", "toSpliced", "filter", "with"];
/// Honest words, part A: whether a local is written anywhere in what follows its `let` (a whole write or a path's, in a
/// statement or a closure's body): a local written again may hold anything.
fn written_again(ss: &[Stmt], name: &str) -> bool {
    fn go(n: Node, name: &str) -> bool {
        if let Node::S(s) = n {
            if let StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. } = &s.k {
                if !target.is_ctx() && target.name == name {
                    return true;
                }
            }
        }
        children(n, false).into_iter().any(|c| go(c, name))
    }
    ss.iter().any(|s| go(Node::S(s), name))
}
fn bind(kind: Kind, js: impl Into<String>) -> Bind {
    Bind { kind, js: js.into(), given: None, view_ctx: false, shows: vec![], plain: false, kids_value: false, w: None, f: None, prev: None, client: false, shape: None, inst: None, draft: false, drafts: vec![], part_drafts: vec![], field_drafts: vec![], js_fn: false, draft_args: vec![], sub: None, shared: None, of: None, let_local: false, js_init: false, own_init: false, not_fn: false, answer: false }
}
fn val(js: impl Into<String>) -> Bind {
    bind(Kind::Val, js)
}
/// W-1c: a `let` of imperative scope.
fn let_val(js: impl Into<String>) -> Bind {
    Bind { let_local: true, ..val(js) }
}

struct Frame {
    vars: IndexMap<String, Bind>,
    parent: Option<usize>,
}
type Env = usize;

#[derive(Clone, Default)]
struct Ctx {
    imp: bool,
    /// an element's `ref`: its closure is called while the view is made
    is_ref: bool,
    gen: bool,
    is_async: bool,
    tail: bool,
    self_: Option<String>,
    effect: bool,
    dynamic: bool,
}
fn reactive() -> Ctx {
    Ctx::default()
}

// ---------------------------------------------------------------- usage analysis (the oracle's walkers, at compile time)
#[derive(Default)]
struct Usage {
    optimistic: HashSet<String>,
    paths: HashSet<String>,
    prev_of: HashSet<String>,
    /// plain writes (not guesses): a question source that is guessed by path and written plainly lowers to a layer over a writable truth
    plain: HashSet<String>,
}
fn usage(programs: &[&Program], extra: &[Vec<Stmt>]) -> Usage {
    let mut u = Usage::default();
    fn walk(n: Node, self_name: Option<&str>, u: &mut Usage) {
        let mut next = self_name;
        match n {
            Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) => {
                if matches!(n, Node::S(Stmt { k: StmtKind::Optimistic { .. }, .. })) {
                    u.optimistic.insert(target.name.clone());
                } else if !target.is_ctx() {
                    u.plain.insert(target.name.clone());
                }
                if !target.path.is_empty() {
                    u.paths.insert(target.name.clone());
                }
            }
            Node::E(Expr { k: ExprKind::Pending(e), .. }) if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) => {
                let mut y = &**e;
                while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &y.k {
                    y = o;
                }
                if let ExprKind::Id(name) = &y.k {
                    u.paths.insert(name.clone());
                }
            }
            Node::E(Expr { k: ExprKind::Pre { name, .. }, .. }) if Some(name.as_str()) != self_name => {
                u.prev_of.insert(name.clone());
            }
            Node::D(Decl::Eq { name, .. } | Decl::Source { name, .. }) => next = Some(name),
            _ => {}
        }
        for c in children(n, true) {
            walk(c, next, u);
        }
    }
    for p in programs {
        program_nodes(p).for_each(|n| walk(n, None, &mut u));
    }
    for ss in extra {
        ss.iter().for_each(|s| walk(Node::S(s), None, &mut u));
    }
    u
}
/// Free names of an expression, for ordering declarations (JS consts have a temporal dead zone; memos compute eagerly).
fn deps(n: Node, self_name: &str, out: &mut IndexSet<String>) {
    match n {
        Node::E(Expr { k: ExprKind::Id(name), .. }) => {
            out.insert(name.clone());
        }
        Node::E(Expr { k: ExprKind::Pre { name, .. }, .. }) if name != self_name => {
            out.insert(name.clone());
        }
        Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) => {
            out.insert(target.name.clone());
        }
        _ => {}
    }
    for c in children(n, true) {
        deps(c, self_name, out);
    }
}

// ---------------------------------------------------------------- the modules

/// One ES module per `.rx` module (MO-1), before Solid's compiler lowers its views.
pub struct Compiled {
    pub files: IndexMap<String, Vec<S>>,
    /// each module's `.rx` path
    pub paths: IndexMap<String, String>,
    pub entry: String,
    /// CSS-4: the modules' stylesheets, beside their JavaScript
    pub css: String,
    /// CSS-4: each module's own stylesheet, by its output name
    pub module_css: IndexMap<String, String>,
    /// each module's `.rx` lines, by its output name: what `lower_view` maps a position's place onto
    pub lines: IndexMap<String, std::sync::Arc<crate::ast::LineIndex>>,
}

/// 09 MO-1: one ES module per `.rx` module. A dependency's module is a factory over the app (`__rt.module` runs it once per
/// app, the first time an importer instantiates — inside the mounted root, so its state is owned there); the entry's is
/// `main`. `extra`: statements the program does not hold that run against it (a scenario's handler rows), for usage only.
pub fn compile_modules(set: &ModuleSet, extra: &[Vec<Stmt>]) -> R<Compiled> {
    compile_linked(set, extra, false)
}

/// `compile_modules`, with each module importing its dependencies by their `.rx` paths (relative to the importer) when
/// `by_source`, as a bundler resolves them, rather than as the sibling `.mjs` files `compile_modules` names.
pub fn compile_linked(set: &ModuleSet, extra: &[Vec<Stmt>], by_source: bool) -> R<Compiled> {
    compile_linked_as(set, extra, by_source, false, &Default::default())
}
/// CP-4d: `library`, the entry is compiled as a dependency is (`module(__rt)`, its exports), for a JS host that imports
/// an `.rx` module for its components (`./pages.rx?rx-lib`) rather than mounting a program from it. `plans` (MO-13i): the
/// fns that hand JavaScript their result in parts.
pub fn compile_linked_as<'a>(set: &'a ModuleSet, extra: &[Vec<Stmt>], by_source: bool, library: bool, plans: &'a crate::check::Plans) -> R<Compiled> {
    compile_dev(set, extra, by_source, library, plans, None)
}
/// 14 DEV-1: `compile_linked_as`, for a development build when `dev` is the project root: each source's creating call runs
/// under its key and shape (`__rt.key(k, shape, () => …)`, DEV-2). Without it the output is the production build's.
pub fn compile_dev<'a>(set: &'a ModuleSet, extra: &[Vec<Stmt>], by_source: bool, library: bool, plans: &'a crate::check::Plans, dev: Option<&str>) -> R<Compiled> {
    let programs: Vec<&Program> = set.order.iter().map(|p| &set.programs[p]).collect();
    let mut g = Gen::new(usage(&programs, extra), set);
    g.by_source = by_source;
    g.plans = Some(plans);
    g.dev = dev.map(str::to_string);
    let mut files = IndexMap::new();
    let mut paths = IndexMap::new();
    let mut module_css = IndexMap::new();
    let mut lines = IndexMap::new();
    for path in &set.order {
        let p = &set.programs[path];
        let css0 = g.css.len();
        g.begin_module(path, p);
        take_rt_names();
        if let Some(root) = &g.dev {
            let ids = crate::devkeys::dev_ids(p, &crate::devkeys::module_key(path, root));
            (g.dev_keys, g.dev_sites) = (ids.keys, ids.sites);
        }
        let mut deps: Vec<&str> = vec![];
        // MO-13c: a module a JS import's printed signature stands for is the compiled JavaScript that import names,
        // whose `__rx` is the module's factory
        let mut compiled: HashMap<&str, &str> = HashMap::new();
        for d in &p.decls {
            if let Decl::Import { resolved: Some(r), from, through, .. } = d {
                // MO-6e: an import a signature's re-export sent to the declaring module is reached through the module it named
                let r = through.as_ref().map_or(r, |t| &t.resolved);
                if !deps.contains(&r.as_str()) {
                    deps.push(r);
                }
                if !crate::modules::is_rx(from) {
                    compiled.insert(r, from);
                }
            }
        }
        let mut body: Vec<S> = deps
            .iter()
            .map(|d| match compiled.get(d) {
                Some(from) => S::ImportNamed(vec![("__rx".to_string(), g.dep_var(d))], from.to_string()),
                None => S::ImportDefault(g.dep_var(d), if by_source { relative(path, d) } else { format!("./{}", g.out(d)) }),
            })
            .collect();
        if *path == set.entry && !library {
            let root = g.new_env(None);
            let inner = g.block(&p.decls, &p.view, root, None, true)?;
            body.append(&mut g.top);
            body.push(S::ExportDefault(Func {
                name: Some("main".into()),
                params: vec![P::Id("__app".into())],
                directives: vec![],
                body: vec![crate::link::prelude_decl(), S::Return(Some(arrow_block(vec![], inner, false)))],
                is_async: false,
                generator: false,
            }));
        } else {
            let exported: Vec<&str> = p.decls.iter().filter(|d| d.exported() && !matches!(d, Decl::TypeDecl { .. })).filter_map(|d| d.name()).collect();
            let is_comp = |n: &str| p.decls.iter().any(|d| matches!(d, Decl::Component { name, .. } if name == n)) || made_component(p, n, &set.declarations); // MO-11j
            // each where it is declared (the source map's place for the name a dependency exports)
            let decl_at = |n: &str| p.decls.iter().find(|d| d.name() == Some(n) && !matches!(d, Decl::TypeDecl { .. })).map(|d| d.span().start);
            let mut props: Vec<Prop> = exported.iter().map(|n| { let v = id(if is_comp(n) { cm(n) } else { mg(n) }); Prop::Kv(Key::Str(n.to_string()), match decl_at(n) { Some(a) => E::At(a, Box::new(v)), None => v }) }).collect();
            // MO-6e: what the module re-exports, handed on as it binds it (a package's entry is imported by its own name)
            for d in &p.decls {
                if let Decl::Import { reexport: true, resolved: Some(r), names, .. } = d {
                    for n in names {
                        if !g.is_type(r, &n.name) {
                            props.push(Prop::Kv(Key::Str(n.alias.clone()), E::At(d.span().start, Box::new(id(g.import_bind(r, &n.name, &n.alias).js)))));
                        }
                    }
                }
            }
            let tail = E::Obj(props);
            let root = g.new_env(None);
            let mut inner = g.block(&p.decls, &[], root, Some(tail), false)?;
            body.append(&mut g.top);
            let mut fbody = vec![crate::link::prelude_decl()];
            fbody.append(&mut inner);
            body.push(S::ExportDefault(Func { name: Some("module".into()), params: vec![P::Id("__app".into())], directives: vec![], body: fbody, is_async: false, generator: false }));
        }
        crate::link::finish(&mut body, deps.len(), *path != set.entry || library); // 11 CP-4b: its helpers imported by name; a factory stamped
        module_css.insert(g.out(path), g.css[css0..].join("\n"));
        files.insert(g.out(path), body);
        paths.insert(g.out(path), path.clone());
        lines.insert(g.out(path), p.lines.clone());
    }
    Ok(Compiled { files, paths, entry: g.out(&set.entry), css: g.css.join("\n"), module_css, lines })
}

struct Gen<'p> {
    /// the module being compiled's lines (rsvelte P4: a line is computed from a span)
    lines: std::sync::Arc<crate::ast::LineIndex>,
    /// 14 DEV-1: a development build's project root (`Some("")`: module paths as they are); each source's (key, shape)
    /// in the module being compiled (DEV-2, `devkeys.rs`)
    dev: Option<String>,
    dev_keys: IdMap<(String, String)>,
    /// DEV-8a: each component element's site and place in the module being compiled; the block being emitted collects the
    /// aliases its view's elements are made through (`const S$n = __rt.site(site, V$X)`, declared before its view)
    dev_sites: IdMap<(String, usize)>,
    site_aliases: Option<Vec<(String, E, Option<u32>)>>,
    /// MO-10i: expressions written where a read of a draft needs no copy: handed straight back to the library (a value
    /// written to a draft's path, the callback's result, an argument of a draft's own method), or consumed by an operator
    /// that makes a primitive of them
    raw: IdSet,
    /// C-2: a whole store read there is copied
    kept: IdSet,
    /// declarations the lowering made
    made: Vec<std::rc::Rc<Decl>>,
    /// every declaration of the set, at any depth, by id: what a binding's `of`, `sub` and `FnRef` name
    decl_index: IdMap<&'p Decl>,
    /// MO-10i: the arguments of a JS fn's call, with the fn's name: a draft read there is lent (`__rt.lent`)
    lent: IdMap<String>,
    /// MO-10i (2026-12-01, the sixth review's N6-2): what may be a JavaScript function used as a value where the language
    /// calls it — given to a `.rx` fn, a closure, a built-in, a `.rx` component's prop, picked by `?:` as a callee: lent
    /// by `__rt.lendFn` wherever it is called from
    wrap_fn: IdSet,
    /// MO-10i (2026-11-30; the fifth review's N5-1): how each argument of a call that hands JavaScript what it is given
    /// is lent — 's' a source's value as it is, 'e' a value made from the state, 'l' a list or a record written at the
    /// call around one, 'd' a draft's copy — read where the call is printed (`__rt.lent`, `lentOn`)
    lent_kind: IdMap<char>,
    /// MO-10f (2026-11-28): what is handed whole to JavaScript — an argument of a JS fn or of a JS value's method, a prop of
    /// a JS component, what a JS context is provided: a result read by its parts is the library's own object there, not
    /// the `.rx` view of it whose `ref` parts are values (`to_js`)
    whole: IdSet,
    /// MO-10i: closures written where a JS fn hands their parameters a draft, with those positions
    draft_closures: IdMap<Vec<usize>>,
    /// MO-10i (2026-11-22): where a name is written as a call's whole argument, in the module being emitted: name →
    /// (callee's name, argument index) — how a closure bound to a name is known to be a draft's callback
    arg_calls: HashMap<String, Vec<(String, usize)>>,
    u: Usage,
    plans: Option<&'p crate::check::Plans>,
    set: &'p ModuleSet,
    file: String,
    /// Modules imported by source path, for a bundler (`compile_linked`), not as sibling `.mjs` files.
    by_source: bool,
    css: Vec<String>,
    /// module-level code: hoisted server functions and the module's error classes
    top: Vec<S>,
    top_fns: HashSet<String>,
    /// RG-7b: the contexts whose `use` is, where emission stands, written in their own provision (the name of what is
    /// above it), or in a block that provides them (None: that block's provision, found as any).
    above: Vec<(String, Option<String>)>,
    up_seq: usize,
    /// a module-level server fn → its hoisted function
    server_names: IndexMap<String, String>,
    mod_decls: &'p [Decl],
    /// MO-11t: the props of the JS components this module imports that take a view
    views: crate::modules::ViewProps,
    /// what the module imports from JavaScript for its types alone
    type_only: HashSet<String>,
    /// an equation's hoisted awaits were just written, for its accessor to claim (`reg`)
    claims: bool,
    sf_seq: usize,
    /// CSS-2: the scope class of the view being emitted
    style_hash: Option<String>,
    hoisted: IdMap<String>,
    /// R-f-4a: an await a `catch` takes, settled to the failure: the answer its reader computes
    settled: IdMap<E>,
    hoisted_catch: IdMap<String>,
    hoist_seq: usize,
    frames: Vec<Frame>,
    style_ids: u32,
    /// RG-4c: `props.f`, in a component that shows that view
    shown: Vec<String>,
    /// by module
    types: std::cell::RefCell<HashMap<String, std::rc::Rc<Types>>>,
}

const AWAIT_NOT_LOWERED: &str = "`await` outside an equation's result position is not lowered yet";

/// MO-10: the scenario prelude's `./prims`, a JS module of Solid primitives (`ref/compile/prims-solid.ts`).
fn is_prims(from: &str) -> bool {
    from == "prims" || from == "prims.js" || from.ends_with("/prims") || from.ends_with("/prims.js")
}

impl<'p> Gen<'p> {
    /// A JS import that becomes a real ES import (MO-8): a package's always; a relative one too when the modules go to a
    /// bundler (`by_source`, the product), where `./util.js` is the app's own file. `./api` stays the app's injected API
    /// (`createApp({ api })`, CP-4), and in the scenario runners every relative import is the harness's.
    fn js_import(&self, from: &str) -> bool {
        !from.starts_with('.') || (self.by_source && from != "./api")
    }
    /// SV-5a: the module a declared JS error class is identified by: a package's specifier, or the app's own `.d.rx`
    /// as `modules::package_relative` names it — after its named package, else below the nearest package.json above it,
    /// else by its own name: the same from every entry, in every checkout and on every machine. No machine path in a
    /// client bundle.
    fn class_module(&self, from: &str, declared: Option<&str>) -> String {
        match declared.filter(|_| from.starts_with('.')) {
            Some(dts) => self.set.declaration_ids.get(dts).cloned().unwrap_or_else(|| dts.rsplit('/').next().unwrap_or(dts).to_string()),
            None => from.to_string(),
        }
    }
    fn new(u: Usage, set: &'p ModuleSet) -> Self {
        Gen {
            dev: None,
            dev_keys: Default::default(),
            dev_sites: Default::default(),
            site_aliases: None,
            u,
            plans: None,
            set,
            file: "main.rx".into(),
            by_source: false,
            css: vec![],
            top: vec![],
            top_fns: HashSet::new(),
            above: vec![],
            up_seq: 0,
            server_names: IndexMap::new(),
            mod_decls: &[],
            views: Default::default(),
            claims: false,
            type_only: HashSet::new(),
            sf_seq: 0,
            style_hash: None,
            hoisted: Default::default(),
            settled: Default::default(),
            hoisted_catch: Default::default(),
            hoist_seq: 0,
            frames: vec![],
            style_ids: 0,
            shown: vec![],
            types: Default::default(),
            raw: Default::default(),
            kept: Default::default(),
            made: vec![],
            decl_index: {
                let mut ix = IdMap::default();
                for p in set.programs.values() {
                    crate::ast::each_decl(&p.decls, &p.view, &mut |d| {
                        ix.insert(d.id(), d);
                    });
                }
                ix
            },
            lent: Default::default(),
            wrap_fn: Default::default(),
            lent_kind: Default::default(),
            whole: Default::default(),
            draft_closures: Default::default(),
            arg_calls: HashMap::new(),
            lines: Default::default(),
        }
    }
    // ---- environments
    fn new_env(&mut self, parent: Option<Env>) -> Env {
        self.frames.push(Frame { vars: IndexMap::new(), parent });
        self.frames.len() - 1
    }
    fn set(&mut self, env: Env, n: &str, b: Bind) {
        self.frames[env].vars.insert(n.to_string(), b);
    }
    /// N6-2: a `let` local written again holds what the write gave it — where it is bound.
    /// AC-1l: an `await`, or what is computed from the run's own values alone (answers, the action's parameters); not a
    /// functional write, which reads the source (W-6).
    fn answer_of(&self, e: &Expr, env: Env) -> bool {
        let mut ns = IndexSet::new();
        crate::check::free_names(e, &HashSet::new(), &mut ns);
        matches!(&e.k, ExprKind::Await { .. }) || (!matches!(&e.k, ExprKind::Fn { .. }) && !ns.is_empty() && ns.iter().all(|n| self.lookup(env, n).is_some_and(|b| b.answer)))
    }
    fn unset_js_init(&mut self, env: Env, n: &str) {
        let mut e = Some(env);
        while let Some(i) = e {
            if let Some(b) = self.frames[i].vars.get_mut(n) {
                b.js_init = false;
                b.answer = false;
                return;
            }
            e = self.frames[i].parent;
        }
    }
    fn lookup(&self, env: Env, n: &str) -> Option<Bind> {
        let mut e = Some(env);
        while let Some(i) = e {
            if let Some(b) = self.frames[i].vars.get(n) {
                return Some(b.clone());
            }
            e = self.frames[i].parent;
        }
        None
    }
    fn params(&mut self, env: Env, ps: &[String]) -> Env {
        let e = self.new_env(Some(env));
        for p in ps {
            self.set(e, p, val(mg(p)));
        }
        e
    }

    // ---- modules
    fn out(&self, path: &str) -> String {
        if path == self.set.entry {
            "main.mjs".into()
        } else if let Some(i) = self.set.order.iter().position(|p| p == path) {
            format!("m{i}.mjs")
        } else {
            let base = path.rsplit('/').next().unwrap();
            format!("{}.mjs", base.strip_suffix(".rx").unwrap_or(base))
        }
    }
    fn mod_index(&self, path: &str) -> i64 {
        self.set.order.iter().chain(self.set.signatures.keys()).position(|p| p == path).map(|i| i as i64).unwrap_or(-1)
    }
    fn dep_var(&self, path: &str) -> String {
        format!("__m{}", self.mod_index(path))
    }
    /// Begin a module: what a hoisted server function may name at module level (SF-3: imports, error classes, server fns).
    fn begin_module(&mut self, path: &str, p: &'p Program) {
        self.lines = p.lines.clone();
        let decls = &p.decls[..];
        self.type_only = type_only(p, self.set);
        self.file = path.to_string();
        self.top = vec![];
        self.top_fns = HashSet::new();
        self.mod_decls = decls;
        self.views = crate::modules::ViewProps::of(self.set, decls);
        self.arg_calls = crate::check::scope_facts(decls, &[]).arg_calls;
        self.server_names = IndexMap::new();
        for d in decls {
            match d {
                Decl::Server { name, .. } => {
                    self.server_names.insert(name.clone(), format!("sf${name}"));
                }
                Decl::Eq { name, e, .. } if unwrap_server(e).is_some() => {
                    self.server_names.insert(name.clone(), format!("sf${name}"));
                }
                _ => {}
            }
        }
        // a package's JS (`@solidjs/web/server-functions`): a real import at module level, where a hoisted server fn's wrappers are
        for d in decls {
            if let Decl::Import { resolved: None, from, names, declared, .. } = d {
                if !self.js_import(from) {
                    continue;
                }
                if names.is_empty() {
                    // 07 §1a: for its effect
                    self.top.push(S::At(d.span().start, Box::new(S::ImportBare(from.clone()))));
                    continue;
                }
                // a type its declaration file declares binds nothing: the JS module exports no such name
                let is_type = |n: &str| declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).is_some_and(|ds| ds.iter().any(|y| matches!(y, JsDecl::Type { name, .. } if name == n)));
                let ns: Vec<(String, String)> = names.iter().filter(|n| !in_prelude(d, &n.name, self.set.conformance) && !is_type(&n.name) && !self.type_only.contains(&n.alias)).map(|n| (n.name.clone(), format!("w${}", n.alias))).collect();
                if !ns.is_empty() {
                    self.top.push(S::At(d.span().start, Box::new(S::ImportNamed(ns, from.clone()))));
                }
            }
        }
    }
    /// SF-1d: a wrapped server fn — the wrapper calls kept around it at module level, where Solid's directive pass finds it.
    fn server_wrapped(&mut self, name: &str, e: &Expr) -> R<String> {
        // a server fn below module level has no hoisted name: the reference writes `const undefined = …` (and reads it back)
        let f = self.server_names.get(name).cloned().unwrap_or("undefined".into());
        let v = self.chain(name, e)?;
        // CP-8: at the wrapping call, where its name and the wrapper's are written (a hoisted server fn's own body is mapped)
        self.top.push(if e.span.is_none() { konst(f.clone(), v) } else { S::At(e.span.start, Box::new(konst(f.clone(), E::At(e.span.start, Box::new(v))))) });
        Ok(f)
    }
    fn chain(&mut self, name: &str, x: &Expr) -> R<E> {
        match &x.k {
            ExprKind::ServerFn { params, body, .. } => self.server_hoist(name, params, body, true, x.span),
            ExprKind::Call { f, args, .. } if matches!(&f.k, ExprKind::Id(_)) => {
                let ExprKind::Id(fname) = &f.k else { unreachable!() };
                let found = self.mod_decls.iter().any(|d| matches!(d, Decl::Import { resolved: None, from, names, .. } if self.js_import(from) && names.iter().any(|n| &n.alias == fname)));
                if !found {
                    return fail(format!("{name}: a server fn's wrapper is a package's function (here, {fname})"));
                }
                let mut out = vec![];
                for a in args {
                    out.push(if unwrap_server(a).is_some() {
                        self.chain(name, a)?
                    } else if let ExprKind::Lit(l) = &a.k {
                        lit(l)
                    } else {
                        return fail(format!("{name}: a wrapper's other arguments are literals"));
                    });
                }
                Ok(call(id(format!("w${fname}")), out))
            }
            _ => fail(format!("{name}: not a wrapped server fn")),
        }
    }
    /// 12 SF-7a: a server fn as Solid's `"use server"` function at module level — it may name only its parameters, its locals
    /// and module-level bindings, which SF-3 makes always possible: every name a body may use is a module-level import, error
    /// class or server fn, bound here from the calling app.
    /// `at`: where it is written (its function and its call are put there, for the source map).
    fn server_hoist(&mut self, name: &str, params: &[String], body: &[Stmt], expression: bool, at: Span) -> R<E> {
        let f = match self.server_names.get(name) {
            Some(f) if !expression && !self.top_fns.contains(f) => f.clone(),
            _ => {
                let f = format!("sf${name}${}", self.sf_seq);
                self.sf_seq += 1;
                f
            }
        };
        let env = self.new_env(None);
        let mut pre: Vec<S> = vec![];
        let decls = self.mod_decls;
        for x in decls {
            match x {
                Decl::Import { resolved: None, names, from, declared_errors, declared_error_fields, declared, .. } => {
                    for n in &with_methods(names, declared.as_ref().and_then(|dp| self.set.declarations.get(dp))) {
                        if in_prelude(x, &n.name, self.set.conformance) {
                            continue;
                        }
                        if self.js_import(from) {
                            self.set(env, &n.alias, val(format!("w${}", n.alias)));
                            // SV-5a: the body may run in an app no page of this module was made in (a request to the
                            // server function alone): the module's declared JS error classes are known to it there too,
                            // so what it fails with crosses as itself
                            if declared_errors.as_ref().is_some_and(|e| e.contains(&n.name)) {
                                let mut a = vec![id(format!("w${}", n.alias)), str(format!("{}#{}", self.class_module(from, declared.as_deref()), n.name))];
                                if let Some((_, fs)) = declared_error_fields.as_ref().and_then(|xs| xs.iter().find(|(k, _)| k == &n.name)) {
                                    a.push(E::Arr(fs.iter().map(|f| str(f.clone())).collect()));
                                }
                                pre.push(S::At(x.span().start, Box::new(S::Expr(rtc("jsClass", a)))));
                            }
                            continue;
                        }
                        self.set(env, &n.alias, val(mg(&n.alias)));
                        let v = if declared_errors.as_ref().is_some_and(|e| e.contains(&n.name)) { "jsError" } else { "api" };
                        pre.push(S::At(x.span().start, Box::new(konst(mg(&n.alias), rtc(v, vec![str(n.name.clone())])))));
                    }
                }
                Decl::Error { name, .. } => {
                    self.set(env, name, val(mg(name)));
                    pre.push(S::At(x.span().start, Box::new(konst(mg(name), call(id(format!("g${name}")), vec![id("__app")])))));
                }
                Decl::Server { name, .. } => {
                    let js = self.server_names[name].clone();
                    self.set(env, name, val(js));
                }
                Decl::Eq { name, e, .. } if unwrap_server(e).is_some() => {
                    let js = self.server_names[name].clone();
                    self.set(env, name, val(js));
                }
                // a value fn (SF-3: it reads nothing reactive)
                Decl::Fn { name, params, decls: ds, tail, named, .. } if !instantiates(params, ds, tail, *named) => {
                    let mut b = bind(Kind::Fn, mg(name));
                    b.f = Some(FnRef { params: params.iter().map(|p| (p.name.clone(), p.r#ref)).collect(), decl: Some(x.id()) });
                    self.set(env, name, b);
                }
                _ => {}
            }
        }
        // declared again inside: the body is extracted with it (found by S-app-notes)
        for x in decls {
            if let Decl::Fn { name, .. } = x {
                if self.frames[env].vars.get(name).and_then(|b| b.f.as_ref()).and_then(|f| f.decl) == Some(x.id()) {
                    let f = self.fn_decl(x, env)?;
                    pre.push(S::At(x.span().start, Box::new(f)));
                }
            }
        }
        let penv = self.params(env, params);
        let body = self.stmts(body, penv, &Ctx { imp: true, gen: true, ..Ctx::default() }, false)?;
        let mut fbody = vec![konst("__app", dot(id("globalThis"), "__rx_app")), crate::link::prelude_decl()];
        fbody.extend(pre);
        fbody.push(at_s(at, S::Return(Some(rtc(
            "serverCall",
            vec![
                str(name),
                E::Func(Box::new(Func { name: None, params: params.iter().map(|p| P::Id(mg(p))).collect(), directives: vec![], body, is_async: false, generator: true })),
                id("__a"),
            ],
        )))));
        let func = Func { name: Some(f.clone()), params: vec![P::Rest("__a".into())], directives: vec!["use server".into()], body: fbody, is_async: true, generator: false };
        if expression {
            return Ok(at_e(at, E::Func(Box::new(func))));
        }
        self.top_fns.insert(f.clone());
        self.top.push(at_s(at, S::Func(func)));
        Ok(id(f))
    }

    // ---- blocks: a region's declarations, then its view
    fn block(&mut self, decls: &[Decl], view: &[Markup], env: Env, exports_tail: Option<E>, style_root: bool) -> R<Vec<S>> {
        // RG-7b: a `use` in a block that provides its context is that block's provision, not what an enclosing provision's
        // expression reads above
        let n = self.above.len();
        for d in decls {
            if let Decl::Provide { name, .. } = d {
                self.above.push((name.clone(), None));
            }
        }
        let out = self.block_styled(decls, view, env, exports_tail, style_root);
        self.above.truncate(n);
        out
    }
    fn block_styled(&mut self, decls: &[Decl], view: &[Markup], env: Env, exports_tail: Option<E>, style_root: bool) -> R<Vec<S>> {
        let prev = self.style_hash.clone();
        if style_root {
            // a component's view (or the program's) has its own scope; a branch keeps its view's
            self.style_hash = self.style(view)?;
        }
        let r = self.block0(decls, view, env, exports_tail);
        self.style_hash = prev;
        r
    }
    fn tsrx_file(&self) -> String {
        self.file.strip_suffix(".rx").unwrap_or(&self.file).to_string()
    }
    /// 07 CSS-5: a style expression through TSRX's engine — its class map literal; its stylesheet joins the module's.
    fn class_map(&mut self, css: &str, line: usize) -> R<E> {
        use solidjs_compiler::style::*;
        let filename = format!("{}.{line}.tsrx", self.tsrx_file());
        // `export const __s = <style>…`: the element the reference compiles starts at line 1, column 19
        let r = compile_style(StyleInput { css, location: StyleLocation { filename: &filename, line: 1, column: 19 }, elements: &[], kind: StyleKind::Expression, minify: false })
            .map_err(|e| CompileError(format!("<style> (line {line}): {}", e.message)))?;
        if !r.css.is_empty() {
            self.css.push(r.css);
        }
        let map = E::Obj(r.class_map.into_iter().map(|c| Prop::Kv(Key::Str(c.class_name), str(c.value))).collect());
        Ok(call(dot(id("Object"), "freeze"), vec![map]))
    }
    /// 07 §6b: a view's <style> through TSRX's engine (Solid's compiler): the view's elements as TSRX sees the fragment the
    /// reference compiles — HTML elements with their static attributes, components with the children passed to them, and
    /// every region (a branch, a loop body, a boundary) as an expression TSRX matches conservatively, as it does its own
    /// control flow. Its scoped stylesheet joins the module's; its hash is the view's scope class.
    fn style(&mut self, view: &[Markup]) -> R<Option<String>> {
        use solidjs_compiler::style::*;
        let Some((css, line)) = view.iter().find_map(|m| if let MarkupKind::Style(css) = &m.kind { Some((css.clone(), m.line(&self.lines))) } else { None }) else { return Ok(None) };
        // what the fragment's markup contributes: at the root a container is transparent; inside an element it is a
        // `Dynamic` child followed by what it holds
        enum Item {
            El(Element),
            Container(Vec<Item>),
        }
        fn tree(g: &mut Gen, ms: &[Markup]) -> Vec<Item> {
            let mut out = vec![];
            for m in ms {
                match &m.kind {
                    MarkupKind::Text(_) | MarkupKind::Style(_) | MarkupKind::Portal { .. } => {}
                    MarkupKind::Read(_) => out.push(Item::Container(vec![])),
                    MarkupKind::El { tag, attrs, children } if tag.is_empty() => out.extend(tree(g, children)),
                    MarkupKind::El { tag, .. } if g.shown.contains(tag) => out.push(Item::Container(vec![])),   // RG-4c: the caller's
                    MarkupKind::El { tag, attrs, children } => {
                        g.style_ids += 1;
                        let kind = if tag.as_bytes()[0].is_ascii_lowercase() { ElementKind::Native(tag.clone()) } else { ElementKind::Component };
                        let attributes = attrs
                            .iter()
                            .filter(|a| !is_handler(&a.name) && a.name != "...")
                            .map(|a| Attribute {
                                name: a.name.clone(),
                                value: match &a.e.k {
                                    ExprKind::Lit(Lit::Str(s)) => Some(AttributeValue::Static(s.clone())),
                                    ExprKind::Lit(Lit::Bool(true)) => None,
                                    _ => Some(AttributeValue::Dynamic),
                                },
                            })
                            .collect();
                        let kids = flatten(tree(g, children));
                        out.push(Item::El(Element { id: g.style_ids, kind, attributes, has_spread: attrs.iter().any(|a| a.name == "..."), children: kids }));
                    }
                    MarkupKind::Mif { t, f, .. } => {
                        out.push(Item::Container(tree(g, t)));
                        out.push(Item::Container(tree(g, f)));
                    }
                    MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } => out.push(Item::Container(tree(g, body))),
                    MarkupKind::Loading { fallback, body, .. } | MarkupKind::Errored { fallback, body, .. } => {
                        out.push(Item::Container(tree(g, fallback)));
                        out.push(Item::Container(tree(g, body)));
                    }
                }
            }
            out
        }
        fn flatten(items: Vec<Item>) -> Vec<ElementChild> {
            let mut out = vec![];
            for i in items {
                match i {
                    Item::El(e) => out.push(ElementChild::Element(e)),
                    Item::Container(xs) => {
                        out.push(ElementChild::Dynamic);
                        out.extend(flatten(xs));
                    }
                }
            }
            out
        }
        fn roots(items: Vec<Item>, out: &mut Vec<Element>) {
            for i in items {
                match i {
                    Item::El(e) => out.push(e),
                    Item::Container(xs) => roots(xs, out),
                }
            }
        }
        let items = tree(self, view);
        let mut elements = vec![];
        roots(items, &mut elements);
        let filename = format!("{}.tsrx", self.tsrx_file());
        // `export const __view = () => <><style>…`: the element starts at line 1, column 30
        let r = compile_style(StyleInput { css: &css, location: StyleLocation { filename: &filename, line: 1, column: 30 }, elements: &elements, kind: StyleKind::Block, minify: false })
            .map_err(|e| CompileError(format!("<style> (line {}): {}", line.map(|l| l.to_string()).unwrap_or("?".into()), e.message)))?;
        self.css.push(r.css);
        Ok(Some(r.hash))
    }

    fn block0(&mut self, decls: &[Decl], view: &[Markup], env: Env, exports_tail: Option<E>) -> R<Vec<S>> {
        let mut out: Vec<S> = vec![konst("__o", rtc("owner", vec![]))];
        // MO-1: each .rx dependency instantiated (once per app), its exports bound by name
        let mut instantiated: HashSet<String> = HashSet::new();
        let mut bound: HashSet<String> = HashSet::new();
        for d in decls {
            let Decl::Import { resolved: Some(r), names, from, through, .. } = d else { continue };
            let n0 = out.len();
            let via = through.as_ref().map_or(r, |t| &t.resolved); // MO-6e: the module the code reaches the names through
            let iv = format!("__i{}", self.mod_index(via));
            if instantiated.insert(iv.clone()) {
                // MO-1b: once per app. A bundler's module is one factory function wherever it is imported from, so by source the
                // factory is its own key: a module shared by two programs gets the same key in both (11 CP-7). MO-13c: so is
                // the compiled module a printed signature stands for, in every build.
                let key = if self.by_source || !crate::modules::is_rx(from) { id(self.dep_var(via)) } else { str(self.out(via)) };
                out.push(konst(iv.clone(), rtc("module", vec![key, id(self.dep_var(via))])));
            }
            for n in names {
                if self.is_type(r, &n.name) {
                    continue; // a type binds nothing
                }
                // MO-6e: a name used here and given on (`import { A }` beside `export { A }`, one export of one module) is one binding
                if !bound.insert(n.alias.clone()) {
                    continue;
                }
                let mut ib = self.import_bind(r, &n.name, &n.alias);
                if ib.kind == Kind::Acc && self.u.prev_of.contains(&n.alias) {
                    ib.prev = Some(format!("p${}", n.alias));
                }
                let (js, prev) = (ib.js.clone(), ib.prev.clone());
                self.set(env, &n.alias, ib);
                let there = through.as_ref().and_then(|t| t.names.iter().find(|(a, _)| *a == n.alias).map(|(_, x)| x.clone())).unwrap_or_else(|| n.name.clone());
                out.push(konst(js.clone(), E::Index(Box::new(id(iv.clone())), Box::new(str(there)), false)));
                if let Some(p) = prev {
                    out.push(konst(p, rtc("pre", vec![id(js)])));
                }
            }
            at(&mut out, n0, d.span().start);
        }
        // names first: hoisted functions and components; every other declaration is a const
        for d in decls {
            match d {
                Decl::Import { resolved: Some(_), .. } => {}
                Decl::Import { names, pure, side, declared_side, declared, .. } => {
                    for n in &with_methods(names, declared.as_ref().and_then(|dp| self.set.declarations.get(dp))) {
                        // MO-10a: a declared primitive
                        let x = declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).and_then(|ds| ds.iter().find(|y| y.name() == n.name));
                        if let Some(JsDecl::Fn { params, refs, shape, drafts, part_drafts, field_drafts, .. }) = x.filter(|x| x.instance(self.set.row_drafted(declared.as_deref().unwrap_or(""), &n.name), *pure)) {
                            let mut b = bind(Kind::Jfn, mg(&n.alias));
                            b.f = Some(FnRef { params: params.iter().enumerate().map(|(i, p)| (p.clone(), refs.get(i).copied().unwrap_or(false))).collect(), decl: None });
                            b.shape = Some(shape.clone());
                            b.drafts = drafts.clone();
                            b.field_drafts = field_drafts.clone();
                            b.part_drafts = part_drafts.clone();
                            b.js_fn = true;
                            self.set(env, &n.alias, b);
                            continue;
                        }
                        // MO-11a: a JS component is a JSX tag
                        if let Some(JsDecl::Comp { .. }) = x {
                            let mut c = bind(Kind::Comp, cm(&n.alias));
                            c.shape = Some(FShape::Comp);
                            self.set(env, &n.alias, c);
                            continue;
                        }
                        let mut b = val(mg(&n.alias));
                        b.client = *side == Some(crate::ast::Side::Client)
                            || declared_side.as_ref().is_some_and(|ds| ds.iter().any(|(k, s)| *k == n.name && *s == crate::ast::Side::Client));
                        if let Some(JsDecl::Fn { drafts, part_drafts, draft_args, field_drafts, .. }) = x {
                            b.drafts = drafts.clone();
                            b.field_drafts = field_drafts.clone();
                            b.part_drafts = part_drafts.clone();
                            b.draft_args = draft_args.clone();
                        }
                        b.not_fn = x.is_some_and(|x| !matches!(x, JsDecl::Fn { .. }));
                        b.js_fn = true;
                        self.set(env, &n.alias, b);
                    }
                }
                Decl::Fn { name, params, decls: ds, tail, named, .. } => {
                    let mut b = bind(if instantiates(params, ds, tail, *named) { Kind::Ifn } else { Kind::Fn }, mg(name));
                    b.f = Some(FnRef { params: params.iter().map(|p| (p.name.clone(), p.r#ref)).collect(), decl: Some(d.id()) });
                    self.set(env, name, b);
                }
                Decl::Component { name, .. } => {
                    let mut b = bind(Kind::Comp, cm(name));
                    b.plain = takes_plain(d, &self.types(&self.file));
                    b.kids_value = kids_as_value(d, &self.types(&self.file));
                    self.set(env, name, b)
                }
                Decl::Action { name, .. } => self.set(env, name, bind(Kind::Act, mg(name))),
                Decl::Server { name, .. } | Decl::Error { name, .. } => self.set(env, name, val(mg(name))),
                Decl::Context { name, ty, .. } => {
                    // RG-4c: a context that holds a view
                    let mut b = val(mg(name));
                    b.view_ctx = crate::modules::view_ctx(ty.as_deref(), &self.types(&self.file)).is_some();
                    self.set(env, name, b)
                }
                Decl::Source { name, question, .. } => {
                    let mut b = bind(Kind::Src, mg(name));
                    if *question {
                        b.of = Some((d.id(), env));
                    }
                    b.w = Some(format!("w${name}"));
                    b.prev = self.u.prev_of.contains(name).then(|| format!("p${name}"));
                    self.set(env, name, b);
                }
                // SF-1d: a server fn, not an accessor
                Decl::Eq { name, e, .. } if unwrap_server(e).is_some() => self.set(env, name, val(mg(name))),
                Decl::Eq { name, e, deferred, .. } => {
                    let mut b = bind(Kind::Acc, mg(name));
                    b.of = Some((d.id(), env));
                    if let ExprKind::Call { f, .. } = &e.k {
                        if let ExprKind::Id(fname) = &f.k {
                            // MO-11f: a factory's component is a JSX tag
                            if self.lookup(env, fname).is_some_and(|x| x.kind == Kind::Jfn && x.shape == Some(FShape::Comp)) {
                                let mut c = bind(Kind::Comp, cm(name));
                                c.inst = Some(cm(name));
                                c.shape = Some(FShape::Comp);
                                self.set(env, name, c);
                                continue;
                            }
                            if let Some(jf) = self.lookup(env, fname).filter(|x| x.kind == Kind::Jfn) {
                                b.inst = Some(format!("r${name}"));
                                b.shape = jf.shape.clone();
                                b.part_drafts = jf.part_drafts.clone(); // MO-10i
                            } else if let Some(jf) = self.lookup(env, fname) {
                                b.part_drafts = jf.part_drafts.clone();
                            }
                        }
                    }
                    // MO-10i: a result's function part that takes drafts, bound to a name; an alias of the result
                    match &e.k {
                        ExprKind::Id(on) => {
                            if let Some(ob) = self.lookup(env, on) {
                                b.part_drafts = ob.part_drafts.clone();
                            }
                        }
                        ExprKind::Member { .. } | ExprKind::Index { .. } => {
                            if let Some(d) = self.part_drafts_of(e, env) {
                                b.drafts = d;
                            }
                        }
                        _ => {}
                    }
                    if self.guessed_eq(name, e, *deferred) {
                        b.w = Some(format!("w${name}"));
                    }
                    b.prev = self.u.prev_of.contains(name).then(|| format!("p${name}"));
                    self.set(env, name, b);
                }
                _ => {}
            }
        }
        // RG-4b: the equations that are projections of the component's props, in whatever order they are written
        let mut more = true;
        while std::mem::take(&mut more) {
            for d in decls {
                let Decl::Eq { name, e, deferred: false, key: None, .. } = d else { continue };
                if unwrap_server(e).is_some() || self.guessed_eq(name, e, false) || self.frames[env].vars.get(name).is_none_or(|b| b.given.is_some()) {
                    continue;
                }
                if let Some(g) = self.given(e, env) {
                    self.frames[env].vars.get_mut(name).unwrap().given = Some(g);
                    more = true;
                }
            }
        }
        for d in decls {
            let Decl::Import { resolved: None, names, from, declared_errors, declared_error_fields, declared, pure: import_pure, reads: import_reads, side: import_side, declared_side, .. } = d else { continue };
            let n0 = out.len();
            for n in names {
                let (name, alias) = (&n.name, &n.alias);
                if self.type_only.contains(alias) {
                    continue;
                }
                // a type its declaration file declares binds nothing
                if declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).is_some_and(|ds| ds.iter().any(|y| matches!(y, JsDecl::Type { name: tn, .. } if tn == name))) {
                    continue;
                }
                let v = if in_prelude(d, name, self.set.conformance) {
                    crate::link::prelude_use(name)
                } else if self.js_import(from) {
                    if declared_errors.as_ref().is_some_and(|e| e.contains(name)) {
                        // SV-5a: a declared JS error class, by its declaration's identity (the same on server and client)
                        let mut a = vec![id(format!("w${alias}")), str(format!("{}#{}", self.class_module(from, declared.as_deref()), name))];
                        if let Some((_, fs)) = declared_error_fields.as_ref().and_then(|xs| xs.iter().find(|(k, _)| k == name)) {
                            a.push(E::Arr(fs.iter().map(|f| str(f.clone())).collect()));
                        }
                        rtc("jsClass", a)
                    } else {
                        // MO-15a: a fn whose row says a word the checkers believe is checked in a development build
                        let w = id(format!("w${alias}"));
                        let drafted = declared.as_deref().is_some_and(|dp| self.set.row_drafted(dp, name));
                        let server = *import_side == Some(crate::ast::Side::Server) || declared_side.as_ref().is_some_and(|ds| ds.iter().any(|(k, s)| k == name && *s == crate::ast::Side::Server));
                        match row_words(declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).map(|v| v.as_slice()), name, *import_pure, *import_reads, drafted).filter(|_| !server) {
                            // (a default import is named as the program names it: `import pure Decimal from "decimal.js"`)
                            Some(words) => rtc("word", vec![w, str(if name == "default" { alias.clone() } else { name.clone() }), str(from.clone()), str(words)]),
                            None => w,
                        }
                    }
                } else if declared_errors.as_ref().is_some_and(|e| e.contains(name)) {
                    rtc("jsError", vec![str(name.clone())])
                } else if from.ends_with("/api") {
                    rtc("api", vec![str(name.clone())])
                } else if is_prims(from) {
                    // MO-10: the scenario prelude's Solid primitives
                    rtc("prim", vec![str(name.clone())])
                } else {
                    return fail(format!("{name} from \"{from}\" is not in the scenario prelude"));
                };
                let js = if self.lookup(env, alias).is_some_and(|b| b.kind == Kind::Comp) { cm(alias) } else { mg(alias) };
                out.push(konst(js.clone(), v));
                out.extend(self.reg(alias, vec![("value", id(js))], d.span().start));
            }
            at(&mut out, n0, d.span().start);
        }
        for d in decls {
            let Decl::Error { name, params, msg, .. } = d else { continue };
            let inner = self.params(env, params);
            let body = match msg {
                Some(m) => self.expr(m, inner, &reactive())?,
                None => str(name.clone()),
            };
            let make = rtc(
                "errorClass",
                vec![str(name.clone()), strs(params), E::Arrow { params: params.iter().map(|p| P::Id(mg(p))).collect(), body: Body::Expr(Box::new(body)), is_async: false }],
            );
            if self.frames[env].parent.is_some() {
                out.push(S::At(d.span().start, Box::new(konst(mg(name), make)))); // R-f-1
                continue;
            }
            // SV-5a: its identity is its declaration's (the module's package-relative path and its name), the same on the
            // server and the client whatever order either makes its classes in
            let make = match make {
                E::Call(f, mut a) => {
                    a.push(str(format!("{}#{}", self.set.declaration_ids.get(&self.file).cloned().unwrap_or_else(|| self.file.clone()), name)));
                    E::Call(f, a)
                }
                m => m,
            };
            let t0 = self.top.len();
            // a module's error class is the module's, created once (by whichever app asks first): a server function's body,
            // hoisted to module level (SF-7a), throws the class an action's catch tests
            self.top.push(S::Let(format!("c${name}"), None));
            self.top.push(S::Func(Func {
                name: Some(format!("g${name}")),
                params: vec![P::Id("__app".into())],
                directives: vec![],
                body: vec![crate::link::prelude_decl(), S::Return(Some(E::Assign("??=", Box::new(id(format!("c${name}"))), Box::new(make))))],
                is_async: false,
                generator: false,
            }));
            at(&mut self.top, t0, d.span().start);
            out.push(S::At(d.span().start, Box::new(konst(mg(name), call(id(format!("g${name}")), vec![id("__app")]))))); // R-f-1
        }
        for d in decls {
            let Decl::Context { name, dflt, .. } = d else { continue };
            let n0 = out.len();
            let dv = match dflt {
                Some(x) => thunk(self.expr(x, env, &reactive())?),
                None => E::Null,
            };
            // RG-7: the declaration is the context's identity
            out.push(konst(mg(name), rtc("context", vec![str(name.clone()), dv])));
            out.extend(self.reg(name, vec![("value", id(mg(name)))], d.span().start));
            at(&mut out, n0, d.span().start);
        }
        for d in decls {
            if let Decl::Fn { .. } = d {
                let s = self.fn_decl(d, env)?;
                out.push(S::At(d.span().start, Box::new(s)));
            }
        }
        for d in decls {
            if let Decl::Component { .. } = d {
                let s = self.component(d, env)?;
                out.push(S::At(d.span().start, Box::new(s)));
            }
        }
        for d in decls {
            let Decl::Action { name, params, body, ret, .. } = d else { continue };
            let n0 = out.len();
            let penv = self.params(env, params);
            // AC-1i (B10): an action that answers at the call is a plain function, its body a handler's
            let now = ret.is_some();
            params.iter().for_each(|p| self.frames[penv].vars.get_mut(p).expect("a parameter").answer = !now); // AC-1l: the run's own values
            let body = self.stmts(body, penv, &Ctx { imp: true, gen: !now, ..Ctx::default() }, false)?;
            let gen = E::Func(Box::new(Func { name: None, params: params.iter().map(|p| P::Id(mg(p))).collect(), directives: vec![], body, is_async: false, generator: !now }));
            out.push(konst(mg(name), rtc(if now { "now" } else { "action" }, vec![gen])));
            out.extend(self.reg(name, vec![("value", id(mg(name)))], d.span().start));
            at(&mut out, n0, d.span().start);
        }
        for d in decls {
            let Decl::Eq { name, e, .. } = d else { continue };
            if unwrap_server(e).is_none() {
                continue;
            }
            // 12 SF-1d: a wrapped server fn, at module level
            let f = self.server_wrapped(name, e)?;
            out.push(S::At(d.span().start, Box::new(konst(mg(name), rtc("serverWrap", vec![str(name.clone()), id(f)])))));
        }
        for d in decls {
            let Decl::Server { name, params, body, .. } = d else { continue };
            // 12 SF-7a: the call site's (question or request); the function is module-level
            let f = self.server_hoist(name, params, body, false, d.span())?;
            out.push(S::At(d.span().start, Box::new(konst(mg(name), rtc("serverRef", vec![str(name.clone()), f])))));
        }
        // values in dependency order (E-7: equations are unordered in the source; C-1 makes this a DAG)
        let vals: Vec<&Decl> = decls
            .iter()
            .filter(|d| matches!(d, Decl::Source { .. } | Decl::Provide { .. }) || matches!(d, Decl::Eq { e, .. } if unwrap_server(e).is_none()))
            .collect();
        let key = |d: &Decl| match d {
            Decl::Provide { name, .. } => format!("provide:{name}"),
            _ => d.name().unwrap().to_string(),
        };
        let local: HashSet<&str> = vals.iter().filter(|d| !matches!(d, Decl::Provide { .. })).filter_map(|d| d.name()).collect();
        let mut done: HashSet<String> = HashSet::new();
        let mut busy: HashSet<String> = HashSet::new();
        let mut order: Vec<&Decl> = vec![];
        fn visit<'d>(d: &'d Decl, vals: &[&'d Decl], local: &HashSet<&str>, key: &dyn Fn(&Decl) -> String, done: &mut HashSet<String>, busy: &mut HashSet<String>, order: &mut Vec<&'d Decl>) {
            let k = key(d);
            if done.contains(&k) || busy.contains(&k) {
                return;
            }
            busy.insert(k.clone());
            let self_name = match d {
                Decl::Provide { .. } => "",
                _ => d.name().unwrap(),
            };
            let e = match d {
                Decl::Eq { e, .. } => e,
                Decl::Source { init, .. } => init,
                Decl::Provide { e, .. } => e,
                _ => unreachable!(),
            };
            let mut ds = IndexSet::new();
            deps(Node::E(e), self_name, &mut ds);
            for n in &ds {
                if local.contains(n.as_str()) && n != self_name {
                    if let Some(t) = vals.iter().find(|x| !matches!(x, Decl::Provide { .. }) && x.name() == Some(n.as_str())) {
                        visit(t, vals, local, key, done, busy, order);
                    }
                }
            }
            // RG-7b: a block's provision is the block's, wherever it is written in it: what uses it here is made after it
            let own = if let Decl::Provide { name, .. } = d { Some(name.as_str()) } else { None };
            let mut us = IndexSet::new();
            uses_now(Node::E(e), false, own, &mut us);
            for c in &us {
                for t in vals.iter() {
                    if matches!(t, Decl::Provide { name, .. } if name == c) {
                        visit(t, vals, local, key, done, busy, order);
                    }
                }
            }
            busy.remove(&k);
            done.insert(k);
            order.push(d);
        }
        for d in &vals {
            visit(d, &vals, &local, &key, &mut done, &mut busy, &mut order);
        }
        for d in order {
            let n0 = out.len();
            let mut v = self.value(d, env)?;
            out.append(&mut v);
            at(&mut out, n0, d.span().start);
        }
        for d in decls {
            let Decl::Effect { inputs, body, .. } = d else { continue };
            let n0 = out.len();
            let inner = self.new_env(Some(env));
            let mut h = self.hoist_all(&inputs.iter().collect::<Vec<_>>(), env)?;
            out.append(&mut h);
            let mut ins = vec![];
            for i in inputs {
                ins.push(self.expr(i, env, &reactive())?);
            }
            let apply = self.stmts(body, inner, &Ctx { imp: true, effect: true, ..Ctx::default() }, true)?;
            // C-3c: the effect's place, for the runtime's breaker to name — its module (as a declaration's identity is, SV-5a:
            // the path from its package), its line, and each input as written
            let mut place = vec![str(format!("{}:{}", self.set.declaration_ids.get(&self.file).cloned().unwrap_or_else(|| self.file.clone()), d.line(&self.lines)))];
            place.extend(inputs.iter().map(|i| str(crate::check::show(i))));
            // SC-2: the apply reads σ, untracked
            out.push(sexpr(rtc(
                "effect",
                vec![E::Num(inputs.len() as f64), thunk(E::Arr(ins)), arrow(&["$p"], rtc("untrack", vec![arrow_block(vec![], apply, false)])), E::Arr(place)],
            )));
            at(&mut out, n0, d.span().start);
        }
        match exports_tail {
            Some(t) => out.push(S::Return(Some(t))),
            None => {
                let mut h = self.hoist_all(&view_readers(view, &|t| t.starts_with(|c: char| c.is_ascii_uppercase())), env)?;
                out.append(&mut h);
                // a block with no view returns null, which a fn's body drops (strip_return_null)
                // DEV-8a: the sites of this block's view, declared before it
                let was = self.site_aliases.replace(vec![]);
                let m = if view.is_empty() { Ok(E::Null) } else { self.markup(view, env) };
                let aliases = std::mem::replace(&mut self.site_aliases, was).unwrap_or_default();
                let m = m?;
                // each at its element's line, as the element is (a source map names the component there)
                out.extend(aliases.into_iter().map(|(a, e, at)| match at {
                    Some(l) => S::At(l, Box::new(konst(&a, e))),
                    None => konst(&a, e),
                }));
                // the view returned where it is written (its first item's place)
                match view.iter().find_map(|v| self.at_of(v)) {
                    Some(a) => out.push(S::At(a, Box::new(S::Return(Some(m))))),
                    None => out.push(S::Return(Some(m))),
                }
            }
        }
        Ok(out)
    }

    /// An imported name's binding, from the exporting module's declaration (MO-3: a source is read-only here, so an accessor).
    /// Whether `name` is a type of the module at `path` (it binds nothing).
    fn is_type(&self, path: &str, name: &str) -> bool {
        self.set.programs.get(path).is_some_and(|p| p.decls.iter().any(|x| matches!(x, Decl::TypeDecl { name: n, .. } if n == name)))
            || self.set.signatures.get(path).and_then(|s| s.exports.get(name)).is_some_and(|x| matches!(x, ExportSig::Type(..)))
    }
    fn import_bind(&self, path: &str, name: &str, alias: &str) -> Bind {
        let js = mg(alias);
        if !self.set.programs.contains_key(path) {
            if let Some(sig) = self.set.signatures.get(path).and_then(|s| s.exports.get(name)) {
                // MO-9: the kind is the signature's
                return match sig {
                    ExportSig::Fn { params, instantiating, .. } => {
                        let mut b = bind(if *instantiating || params.iter().any(|p| p.r#ref) { Kind::Ifn } else { Kind::Fn }, js);
                        b.f = Some(FnRef { params: params.iter().map(|p| (p.name.clone(), p.r#ref)).collect(), decl: None });
                        b
                    }
                    ExportSig::Comp { sig } => {
                        // MO-11j: a made component is a JS component
                        let mut b = bind(Kind::Comp, cm(alias));
                        if sig.made {
                            b.shape = Some(FShape::Comp);
                        }
                        b.plain = sig.props.get("children").and_then(|p| p.view.as_ref()).is_some_and(|v| v.mixed);
                        b
                    }
                    ExportSig::Action => bind(Kind::Act, js),
                    ExportSig::Source { .. } | ExportSig::Eq { .. } => bind(Kind::Acc, js),
                    _ => val(js),
                };
            }
        }
        let Some(d) = self.set.programs.get(path).and_then(|p| p.decls.iter().find(|x| x.name() == Some(name))) else { return val(js) };
        match d {
            Decl::Fn { params, decls, tail, named, .. } => {
                let mut b = bind(if instantiates(params, decls, tail, *named) { Kind::Ifn } else { Kind::Fn }, js);
                b.f = Some(FnRef { params: params.iter().map(|p| (p.name.clone(), p.r#ref)).collect(), decl: Some(d.id()) });
                b
            }
            Decl::Component { .. } => {
                let mut b = bind(Kind::Comp, cm(alias));
                b.plain = takes_plain(d, &self.types(path));
                b.kids_value = kids_as_value(d, &self.types(path));
                b
            }
            Decl::Action { .. } => bind(Kind::Act, js),
            Decl::Eq { .. } if made_component(&self.set.programs[path], name, &self.set.declarations) => {
                // MO-11j: a JS component, applied as JSX's <X />
                let mut b = bind(Kind::Comp, cm(alias));
                b.shape = Some(FShape::Comp);
                b
            }
            // SF-1d: a wrapped server fn is the function, as it is in its own module, not an accessor
            Decl::Eq { e, .. } if unwrap_server(e).is_some() => val(js),
            Decl::Source { .. } | Decl::Eq { .. } => bind(Kind::Acc, js),
            _ => val(js),
        }
    }

    /// The scenario harness's table of names (CP-4c): a conformance build's, and an app's where an equation's accessor
    /// claims its hoisted awaits. An app has no such table, and one would keep every instance.
    /// `at`: where the name is declared (each entry is put there, for the source map).
    fn reg(&mut self, name: &str, entry: Vec<(&'static str, E)>, at: u32) -> Option<S> {
        let claims = std::mem::take(&mut self.claims);
        let entry = entry.into_iter().map(|(k, v)| (k, E::At(at, Box::new(v)))).collect();
        (self.set.conformance || claims).then(|| sexpr(rtc("reg", vec![str(name), obj(entry)])))
    }
    fn reg_get(&mut self, name: &str, b: &Bind, writer: bool, at: u32) -> Option<S> {
        let mut kv = vec![("get", id(b.js.clone()))];
        if writer {
            kv.push(("w", id(b.w.clone().unwrap())));
        }
        self.reg(name, kv, at)
    }
    /// MO-10f: what is handed whole to JavaScript, and the lists and records written there around it.
    fn to_js(&mut self, a: &Expr) {
        self.whole.insert(a.id());
        match &a.k {
            ExprKind::Arr(items) => items.iter().filter(|i| !matches!(i.k, ExprKind::Spread(_))).for_each(|i| self.to_js(i)),
            ExprKind::Rec(fields) => fields.iter().for_each(|f| if let Field::Kv { v, .. } = f { self.to_js(v) }),
            _ => {}
        }
    }
    /// MO-10f: whether a call's callee is JavaScript's — a JS fn, or a method of a value that came from JavaScript (a JS
    /// import, a library's result, read along a path).
    fn js_callee(&self, f: &Expr, env: Env) -> bool {
        let mut r = f;
        if matches!(r.k, ExprKind::Id(_)) {
            return matches!(&r.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|b| b.js_fn));
        }
        if !matches!(r.k, ExprKind::Member { .. } | ExprKind::Index { .. }) {
            return false;
        }
        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &r.k {
            r = o;
        }
        matches!(&r.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|b| b.js_fn || b.inst.is_some()))
    }
    fn value(&mut self, d: &Decl, env: Env) -> R<Vec<S>> {
        if let Decl::Provide { name, e, .. } = d {
            if self.lookup(env, name).is_some_and(|b| b.js_fn) {
                self.to_js(e); // MO-10f: a JS context's value is read by JavaScript
            } else {
                // N7-2 (2026-12-02): a JavaScript function provided to an `.rx` context is lent what its readers call it with
                self.mark_wrap(e, env);
            }
            let b = if let ExprKind::Id(n) = &e.k { self.lookup(env, n) } else { None };
            let src = b.as_ref().filter(|b| b.kind == Kind::Src);
            // RG-7b: a `use` of its own context, written in what it is given, is what is above it: read before it is provided
            let n = self.above.len();
            let mut out = vec![];
            if own_use(e, name) {
                let v = format!("up${}", self.up_seq);
                self.up_seq += 1;
                out.push(konst(v.clone(), rtc("above", vec![self.reference(name, env, &reactive())?, id("__o")])));
                self.above.push((name.clone(), Some(v)));
            }
            let made = (|| -> R<(Vec<S>, E)> {
                let hoisted = if src.is_some() { vec![] } else { self.hoist_all(&[e], env)? };
                let entry = match src {
                    Some(b) => obj(vec![("get", at_e(e.span, id(b.js.clone()))), ("w", at_e(e.span, id(b.w.clone().unwrap())))]),
                    None => {
                        let get = if self.given(e, env).is_some_and(|g| g.held()) { self.held(e, env)? } else { rtc("memo", vec![E::Null, thunk(self.expr(e, env, &reactive())?)]) };
                        obj(vec![("get", get)])
                    }
                };
                Ok((hoisted, entry))
            })();
            self.above.truncate(n);
            let (mut hoisted, entry) = made?;
            out.append(&mut hoisted);
            let c = self.reference(name, env, &reactive())?;
            out.push(sexpr(rtc("provide", vec![c, entry])));
            return Ok(out);
        }
        let name = d.name().unwrap();
        let b = self.frames[env].vars.get(name).unwrap().clone();
        let mut out = match d {
            // (an `await … catch` result is lowered in place only by a plain equation's form, value1's: elsewhere its await is
            // hoisted and settled)
            Decl::Source { question: true, init, .. } => self.hoist_in(Some(name), init, env, true, false)?,
            Decl::Eq { e, key, deferred, .. } if !matches!(&e.k, ExprKind::Draft { .. }) => {
                self.updater_closure(name, d.span().start, e, env);
                let rc = !self.guessed_eq(name, e, *deferred) && key.is_none() && !*deferred;
                let mut v = self.hoist_in(Some(name), e, env, true, rc)?;
                v.append(&mut self.hoist_catches(name, e, env)?);
                v
            }
            _ => vec![],
        };
        out.append(&mut self.value1(d, env, &b)?);
        Ok(out)
    }
    /// 07 §3 / R-1: each `await` that is not the equation's result is its own async memo, asked only while the conditions that
    /// reach it hold (E-11, awaits.rs); the equation reads it where the `await` was.
    fn hoist(&mut self, name: Option<&str>, e: &Expr, env: Env, tail: bool) -> R<Vec<S>> {
        self.hoist_in(name, e, env, tail, true)
    }
    fn hoist_in(&mut self, name: Option<&str>, e: &Expr, env: Env, tail: bool, root_catch: bool) -> R<Vec<S>> {
        let mut out = vec![];
        for h in crate::awaits::non_tail_awaits_in(e, tail, root_catch) {
            let v = format!("a${}${}", name.unwrap_or(""), self.hoist_seq);
            self.hoist_seq += 1;
            let mut guards = vec![];
            for g in &h.guards {
                let x = self.expr(g.e, env, &reactive())?;
                guards.push(if g.nullish { bin("==", x, E::Null) } else if g.neg { not(x) } else { x });
            }
            let ExprKind::Await { e: inner, init, stream } = &h.node.k else { unreachable!() };
            let body0 = self.expr(inner, env, &Ctx { tail: true, ..Ctx::default() })?;
            let body = if *stream { body0 } else { rtc("awaited", vec![body0]) };
            // R-f-4: a matching rejection is settled where it is awaited, as in tail position (05 H-4) — to the failure it
            // caught; the answer is the reader's to compute, outside the await, so that it reads its sources as the rest of
            // the expression does (R-f-4a)
            let body = match h.caught.map(|c| &c.k) {
                Some(ExprKind::Catch { name: cn, classes, alt, .. }) => {
                    let inner = self.new_env(Some(env));
                    if let Some(n) = cn {
                        self.set(inner, n, val(mg(n)));
                    }
                    let cls = self.classes(classes.as_deref(), env)?;
                    let a = self.expr(alt, inner, &reactive())?;
                    let pn = cn.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                    self.settled.insert(h.node.id(), arrow(&[&pn], a));
                    rtc("settle", vec![thunk(body), arrow(&["__e"], rtc("isA", vec![id("__e"), cls]))])
                }
                _ => body,
            };
            self.hoisted.insert(h.node.id(), v.clone());
            let lv = match init {
                Some(i) => rtc("firstPaint", vec![thunk(self.expr(i, env, &reactive())?)]),
                None => undef(),
            };
            let lv = if self.client_call(inner, env) { rtc("clientQuestion", vec![lv]) } else { lv };
            let f = if guards.is_empty() {
                body
            } else {
                let mut it = guards.into_iter();
                let first = it.next().unwrap();
                let c = it.fold(first, |a, b| bin("&&", a, b));
                E::Cond(Box::new(c), Box::new(body), Box::new(undef()))
            };
            out.push(konst(v.clone(), rtc("memo", vec![name.map(str).unwrap_or(E::Null), thunk(f), lv])));
            if let Some(n) = name {
                out.push(sexpr(rtc("hoisted", vec![str(n), id(v)])));
                self.claims = true;
            }
        }
        Ok(out)
    }
    /// R-f-4: each catch inside an equation gets one boundary, made once beside it (awaits.rs `inner_catches`).
    fn hoist_catches(&mut self, name: &str, e: &Expr, env: Env) -> R<Vec<S>> {
        let mut out = vec![];
        for h in inner_catches(e) {
            let ExprKind::Catch { e: x, name: cn, classes, alt } = &h.node.k else { unreachable!() };
            let v = format!("c${}${}", name, self.hoist_seq);
            self.hoist_seq += 1;
            let mut guards = vec![];
            for g in &h.guards {
                let x = self.expr(g.e, env, &reactive())?;
                guards.push(if g.nullish { bin("==", x, E::Null) } else if g.neg { not(x) } else { x });
            }
            let inner = self.new_env(Some(env));
            if let Some(n) = cn {
                self.set(inner, n, val(mg(n)));
            }
            let body = self.expr(x, env, &reactive())?;
            let cls = self.classes(classes.as_deref(), env)?;
            let a = self.expr(alt, inner, &reactive())?;
            let p = cn.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
            let f = if guards.is_empty() {
                body
            } else {
                let mut it = guards.into_iter();
                let first = it.next().unwrap();
                let c = it.fold(first, |a, b| bin("&&", a, b));
                E::Cond(Box::new(c), Box::new(body), Box::new(undef()))
            };
            self.hoisted_catch.insert(h.node.id(), v.clone());
            out.push(konst(v, rtc("catchMemo", vec![thunk(f), arrow(&["__e"], rtc("isA", vec![id("__e"), cls])), arrow(&[&p], a)])));
        }
        Ok(out)
    }
    fn hoist_all(&mut self, es: &[&Expr], env: Env) -> R<Vec<S>> {
        let mut out = vec![];
        for x in es {
            out.append(&mut self.hoist(None, x, env, false)?);
        }
        Ok(out)
    }
    /// DEV-8a: the alias an element of an .rx component is made through in a development build, declared by the block whose
    /// view it is in; the component's own name elsewhere.
    /// Where markup that has a line was written (text and markup a pass made have none).
    fn at_of(&self, m: &Markup) -> Option<u32> {
        m.line(&self.lines).map(|_| m.span.start)
    }
    fn sited(&mut self, m: &Markup, js: String) -> String {
        let at = self.at_of(m);
        let (Some((site, n)), Some(aliases)) = (self.dev_sites.get(&(m.id())), self.site_aliases.as_mut()) else { return js };
        let a = format!("S${n}");
        if !aliases.iter().any(|(x, _, _)| *x == a) {
            aliases.push((a.clone(), rtc("site", vec![str(site.clone()), id(js)]), at));
        }
        a
    }
    /// 14 DEV-1b: in a development build, a source's creating call under its key and shape.
    fn dev_key(&self, d: &Decl, call: E) -> E {
        match self.dev_keys.get(&(d.id())) {
            Some((k, h)) => rtc("key", vec![str(k.clone()), str(h.clone()), thunk(call)]),
            None => call,
        }
    }
    fn value1(&mut self, d: &Decl, env: Env, b: &Bind) -> R<Vec<S>> {
        let prev = |out: &mut Vec<S>| {
            if let Some(p) = &b.prev {
                out.push(konst(p.clone(), rtc("pre", vec![id(b.js.clone())])));
            }
        };
        let pair = || Pat::Arr(vec![b.js.clone(), b.w.clone().unwrap()]);
        if let Decl::Eq { name, e, .. } = d {
            self.kept.extend(kept_parts(e, name).into_iter().map(|x| x.id()));
        }
        match d {
            Decl::Source { name, init, question: false, key, ty, .. } => {
                let x = self.expr(init, env, &reactive())?;
                // 11 CP-4b (step 2): a production build names the first value's shape where it is written out
                let shape = if self.dev.is_some() || self.u.optimistic.contains(name) { None } else { crate::link::source_shape(init, key.is_some(), ty.as_deref()) };
                let mut args = vec![str(name.clone()), if shape == Some("signalSource") { x } else { rtc("untrack", vec![thunk(x)]) }];
                // AC-3: a guess over a writable — an optimistic layer derived from it (`true`); `false` before a key
                if shape.is_none() { args.extend(if self.u.optimistic.contains(name) { Some(E::Bool(true)) } else { key.as_ref().map(|_| E::Bool(false)) }); }
                if let (Some(k), None | Some("storeSource")) = (key, shape) {
                    args.push(str(k.clone())); // ST-4a: a new value written to it is reconciled by its key
                }
                let mut out = vec![S::Const(pair(), match shape { Some(shape) => rtc(shape, args), None => self.dev_key(d, rtc("source", args)) })];
                out.extend(self.reg_get(name, b, true, d.span().start));
                prev(&mut out);
                Ok(out)
            }
            Decl::Source { name, init, key, .. } => {
                let lv = self.loading_value(init, env)?;
                let mode = obj(vec![("optimistic", E::Bool(self.u.optimistic.contains(name))), ("structured", E::Bool(self.u.paths.contains(name))), ("record", E::Bool(matches!(init.k, ExprKind::Rec(_)))), ("plain", E::Bool(self.u.plain.contains(name)))]);
                let x = self.expr(init, env, &Ctx { tail: true, self_: Some(name.clone()), ..Ctx::default() })?;
                let mut args = vec![str(name.clone()), arrow(&["__prev"], x), lv, mode];
                if let Some(k) = key {
                    args.push(str(k.clone()));
                }
                let mut out = vec![S::Const(pair(), self.dev_key(d, rtc(crate::link::question_kind(self.u.optimistic.contains(name), self.u.paths.contains(name), self.u.plain.contains(name), false), args)))];
                out.extend(self.reg_get(name, b, true, d.span().start));
                prev(&mut out);
                Ok(out)
            }
            Decl::Eq { name, e, key, deferred, .. } if self.guessed_eq(name, e, *deferred) => {
                // AC-3 over an equation: createOptimistic(fn) / createOptimisticStore(fn, seed) — derived, its setter only guesses
                let lv = self.loading_value(e, env)?;
                // ST-4a: a key applies at any depth (Solid's); a record result is the store's root, its keyed lists inside it
                let record = matches!(e.k, ExprKind::Rec(_));
                let mode = obj(vec![("optimistic", E::Bool(true)), ("structured", E::Bool(self.u.paths.contains(name) || key.is_some())), ("derived", E::Bool(true)), ("record", E::Bool(record))]);
                let x = self.expr(e, env, &Ctx { tail: true, self_: Some(name.clone()), ..Ctx::default() })?;
                let mut args = vec![str(name.clone()), arrow(&["__prev"], x), lv, mode];
                if let Some(k) = key {
                    args.push(str(k.clone()));
                }
                let mut out = vec![S::Const(pair(), rtc(crate::link::question_kind(true, self.u.paths.contains(name) || key.is_some(), false, true), args))];
                out.extend(self.reg_get(name, b, true, d.span().start));
                prev(&mut out);
                Ok(out)
            }
            Decl::Eq { name, e, key, deferred, .. } => {
                let fin = |mut out: Vec<S>, g: &mut Self| {
                    out.extend(g.reg_get(name, b, false, d.span().start));
                    prev(&mut out);
                    Ok(out)
                };
                if b.given.as_ref().is_some_and(|g| g.held()) {
                    let v = self.held(e, env)?;
                    return fin(vec![konst(b.js.clone(), v)], self);
                }
                // ST-3
                if let ExprKind::Draft { seed, body } = &e.k {
                    let ExprKind::Pre { name: sn, init: Some(si) } = &seed.k else { return fail("a draft's seed must be `pre self -> seed`") };
                    if sn != name {
                        return fail("a draft's seed must be `pre self -> seed`");
                    }
                    let inner = self.new_env(Some(env));
                    self.set(inner, "d", val("v$d"));
                    let s = self.expr(si, env, &reactive())?;
                    let db = self.draft_body(body, inner)?;
                    return fin(vec![konst(b.js.clone(), rtc("draft", vec![rtc("untrack", vec![thunk(s)]), arrow_block(vec![P::Id("v$d".into())], db, false)]))], self);
                }
                // RG-6
                if let ExprKind::Call { f, .. } = &e.k {
                    if let ExprKind::Id(fname) = &f.k {
                        if self.lookup(env, fname).is_some_and(|x| x.kind == Kind::Ifn) {
                            let v = self.instantiate(e, env)?;
                            return fin(vec![konst(b.js.clone(), v)], self);
                        }
                    }
                }
                if let Some(mut fx) = self.foreign(e, env, &b)? {
                    if b.kind == Kind::Comp {
                        fx.extend(self.reg(name, vec![("value", id(b.js.clone()))], d.span().start));
                        return Ok(fx);
                    }
                    return fin(fx, self);
                }
                if let Some(k) = key {
                    let x = self.expr(e, env, &Ctx { tail: true, ..Ctx::default() })?;
                    return fin(vec![konst(b.js.clone(), rtc("keyed", vec![str(name.clone()), str(k.clone()), thunk(x), E::Bool(matches!(e.k, ExprKind::Rec(_)))]))], self);
                }
                // R-f-4 over a tail await: the flight is an inner memo, read through a boundary
                if let (ExprKind::Catch { e: ce, name: cn, classes, alt }, false) = (&e.k, deferred) {
                    let inner = self.new_env(Some(env));
                    if let Some(n) = cn {
                        self.set(inner, n, val(mg(n)));
                    }
                    let x = self.expr(ce, env, &Ctx { tail: true, self_: Some(name.clone()), ..Ctx::default() })?;
                    let lv = self.loading_value(ce, env)?;
                    let i = format!("i${name}");
                    let cls = self.classes(classes.as_deref(), env)?;
                    let a = self.expr(alt, inner, &reactive())?;
                    let pn = cn.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                    // a matching rejection is an answer (R-f-4): caught where it is awaited, not by the boundary; the answer
                    // is computed by its reader (R-f-4a)
                    let awaited = matches!(ce.k, ExprKind::Await { .. });
                    let body = if awaited { rtc("settle", vec![thunk(x), arrow(&["__e"], rtc("isA", vec![id("__e"), cls.clone()]))]) } else { x };
                    let read = if awaited { rtc("caught", vec![call(id(i.clone()), vec![]), arrow(&[&pn], a.clone())]) } else { call(id(i.clone()), vec![]) };
                    let out = vec![
                        konst(i.clone(), rtc("memo", vec![str(name.clone()), arrow(&["__prev"], body), lv])),
                        konst(
                            b.js.clone(),
                            rtc(
                                "catchMemo",
                                // AC-4: `refresh` re-asks the inner memo
                                vec![thunk(read), arrow(&["__e"], rtc("isA", vec![id("__e"), cls])), arrow(&[&pn], a), id(i.clone())],
                            ),
                        ),
                    ];
                    return fin(out, self);
                }
                let x = self.expr(e, env, &Ctx { tail: true, self_: Some(name.clone()), ..Ctx::default() })?;
                let lv = self.loading_value(e, env)?;
                fin(vec![konst(b.js.clone(), rtc(if *deferred { "deferred" } else { "memo" }, vec![str(name.clone()), arrow(&["__prev"], x), lv]))], self)
            }
            _ => fail("unreachable"),
        }
    }
    fn given(&self, e: &Expr, env: Env) -> Option<Given> {
        given(e, &|n| self.lookup(env, n).and_then(|b| b.given))
    }
    /// RG-4c: a view the component was given, as it is read: no computation of its own, so it is made where it is read.
    fn held(&mut self, e: &Expr, env: Env) -> R<E> {
        if defaulted(e, &|n| self.lookup(env, n).and_then(|b| b.given)).is_some() {
            let ExprKind::If { t, f, .. } = &e.k else { unreachable!() };
            let (v, d) = (self.expr(f, env, &reactive())?, self.expr(t, env, &reactive())?);
            return Ok(thunk(rtc("preOr", vec![v, thunk(d)])));
        }
        Ok(thunk(self.expr(e, env, &reactive())?))
    }
    /// RG-4c: whether a view was given, asked without making it. The question is the argument as it was written, read
    /// with each view in it standing for itself (`__rt.ask`: content, a view given on, a choice or a default of them);
    /// a value in it answers as JavaScript has it. `some`: whether it is not `undefined` (`??`, `!= undefined`). Of a
    /// prop that is not declared `View`, the question is its value's, and nothing is emitted here.
    fn asked(&mut self, e: &Expr, env: Env, not_lit: Option<E>) -> R<Option<E>> {
        if !self.given(e, env).is_some_and(|g| g.held() && g.view()) {
            return Ok(None);
        }
        let v = rtc("ask", vec![thunk(self.expr(e, env, &reactive())?)]);
        Ok(Some(match not_lit { Some(x) => bin("!==", v, x), None => v }))
    }
    /// … and a condition that asks it: the view itself or a choice of views (`bare`: an `if`, a `?:`, the left of
    /// `&&`), `!v`, `v == undefined`, `a && b`, `a || b`.
    fn asks(&mut self, c: &Expr, env: Env, bare: bool) -> R<Option<E>> {
        if bare {
            if let Some(a) = self.asked(c, env, None)? {
                return Ok(Some(a));
            }
        }
        Ok(match &c.k {
            ExprKind::Un { op, e } if op == "!" => self.asks(e, env, true)?.map(not),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "==" | "!=") && matches!(r.k, ExprKind::Lit(Lit::Undefined | Lit::Null)) => self.asked(l, env, Some(if matches!(r.k, ExprKind::Lit(Lit::Null)) { E::Null } else { undef() }))?.map(|a| if op == "==" { not(a) } else { a }),
            ExprKind::Bin { op, l, r } if bare && matches!(op.as_str(), "&&" | "||") => {
                let (a, b) = (self.asks(l, env, true)?, self.asks(r, env, true)?);
                if a.is_none() && b.is_none() {
                    None
                } else {
                    let a = match a { Some(a) => a, None => self.expr(l, env, &reactive())? };
                    let b = match b { Some(b) => b, None => self.expr(r, env, &reactive())? };
                    Some(bin(static_op(op), a, b))
                }
            }
            _ => None,
        })
    }
    /// SV-7b: a call into `client` JS — awaited, a client question: Solid's `ssrSource: "client"`, never asked on the server.
    fn client_call(&self, e: &Expr, env: Env) -> bool {
        let f = if let ExprKind::Catch { e, .. } = &e.k { &**e } else { e };
        if let ExprKind::Call { f, .. } = &f.k {
            if let ExprKind::Id(n) = &f.k {
                return self.lookup(env, n).is_some_and(|b| b.client);
            }
        }
        false
    }
    fn tail_client(&self, e: &Expr, env: Env) -> bool {
        fn walk(g: &Gen, n: Node, env: Env) -> bool {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } => return false,
                    ExprKind::Await { e, .. } if !g.hoisted.contains_key(&(x.id())) && g.client_call(e, env) => return true,
                    _ => {}
                }
            }
            children(n, true).into_iter().any(|c| walk(g, c, env))
        }
        walk(self, Node::E(e), env)
    }
    /// R-7: the first paint of an `await … -> v`; SV-7b: a client question's ssrSource
    fn loading_value(&mut self, e: &Expr, env: Env) -> R<E> {
        let lv = self.loading_value0(e, env)?;
        Ok(if self.tail_client(e, env) { rtc("clientQuestion", vec![lv]) } else { lv })
    }
    fn loading_value0(&mut self, e: &Expr, env: Env) -> R<E> {
        fn find<'a>(n: Node<'a>) -> Option<&'a Expr> {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } => return None,
                    ExprKind::Await { init: Some(i), .. } => return Some(i),
                    _ => {}
                }
            }
            children(n, true).into_iter().find_map(find)
        }
        Ok(match find(Node::E(e)) {
            Some(i) => rtc("firstPaint", vec![thunk(self.expr(i, env, &reactive())?)]),
            None => undef(),
        })
    }
    fn draft_body(&mut self, ss: &[Stmt], env: Env) -> R<Vec<S>> {
        let mut out = vec![];
        for s in ss {
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    self.set(env, name, val(mg(name)));
                    out.push(konst(mg(name), self.expr(e, env, &reactive())?));
                }
                StmtKind::Expr(e) => out.push(sexpr(self.expr(e, env, &reactive())?)),
                StmtKind::Write { target, e } => {
                    let mut path = vec![];
                    for p in &target.path {
                        path.push(match p {
                            PathSeg::Name(n) => str(n.clone()),
                            PathSeg::Expr(x) => self.expr(x, env, &reactive())?,
                        });
                    }
                    let last = path.pop().unwrap_or_else(undef);
                    let mut block = vec![S::Let("__t".into(), Some(id("v$d")))];
                    for k in path {
                        let slot = E::Index(Box::new(id("__t")), Box::new(k), false);
                        block.push(sexpr(E::Assign("=", Box::new(id("__t")), Box::new(E::Assign("??=", Box::new(slot), Box::new(E::Obj(vec![])))))));
                    }
                    let v = self.expr(e, env, &reactive())?;
                    block.push(sexpr(E::Assign("=", Box::new(E::Index(Box::new(id("__t")), Box::new(last), false)), Box::new(v))));
                    out.push(S::Block(block));
                }
                s => return fail(format!("{} in a draft block", s.kind())),
            }
        }
        Ok(out)
    }
    fn fn_decl(&mut self, d: &Decl, env: Env) -> R<S> {
        let Decl::Fn { name, params, decls, tail, named, .. } = d else { unreachable!() };
        let inner = self.new_env(Some(env));
        for p in params {
            let mut b = bind(if p.r#ref { Kind::Acc } else { Kind::Val }, mg(&p.name));
            b.prev = (p.r#ref && self.u.prev_of.contains(&p.name)).then(|| format!("p${}", p.name));
            self.set(inner, &p.name, b);
        }
        let ps: Vec<P> = params.iter().map(|p| P::Id(mg(&p.name))).collect();
        // E-9a: a `ref` parameter left out reads `undefined` — its accessor is one of that
        let absent = || -> Vec<S> { params.iter().filter(|p| p.r#ref && p.opt).map(|p| S::Expr(E::Assign("??=", Box::new(id(mg(&p.name))), Box::new(thunk(undef()))))).collect() };
        // N7-2 (2026-12-02): a JavaScript function a `.rx` fn answers is lent what it is called with (through `?:`, `??`)
        self.mark_wrap(tail, inner);
        if !instantiates(params, decls, tail, *named) {
            let x = if *named { self.named(decls, tail, inner)? } else { self.expr(tail, inner, &reactive())? };
            let mut body = absent();
            body.push(S::Return(Some(x)));
            return Ok(S::Func(Func { name: Some(mg(name)), params: ps, directives: vec![], body, is_async: false, generator: false }));
        }
        // an `await` in the result: the result is an equation (RG-6a), and its flights are that equation's (07 §3)
        if !non_tail_awaits(tail, false).is_empty() {
            let mut d2 = d.clone();
            let Decl::Fn { decls, tail, span, .. } = &mut d2 else { unreachable!() };
            let t = std::mem::replace(tail, Expr::new(ExprKind::Id("result$".into()), tail.span));
            decls.push(Decl::Eq { name: "result$".into(), e: t, span: *span, nid: crate::ast::OwnId::new(), deferred: false, key: None, ty: None, exported: false });
            let d2 = std::rc::Rc::new(d2);
            self.made.push(d2.clone()); // its expressions are known by their places while the program is lowered
            // 14 DEV-2: the copy's declarations are the original's, with their keys
            if let (Decl::Fn { decls: own, .. }, Decl::Fn { decls: made, .. }) = (d, &*d2) {
                for (a, b) in own.iter().zip(made) {
                    if let Some(k) = self.dev_keys.get(&(a.id())).cloned() {
                        self.dev_keys.insert(b.id(), k);
                    }
                }
            }
            return self.fn_decl(&d2, env);
        }
        // an instantiating fn (RG-6): called once, returns the accessor of its tail
        let mut body: Vec<S> = params.iter().filter(|p| p.r#ref && self.u.prev_of.contains(&p.name)).map(|p| konst(format!("p${}", p.name), rtc("pre", vec![id(mg(&p.name))]))).collect();
        body.append(&mut self.block(decls, &[], inner, None, false)?);
        strip_return_null(&mut body);
        let tb = if let ExprKind::Id(n) = &tail.k { self.lookup(inner, n) } else { None };
        let t = match tb {
            // the tail where it is written
            Some(tb) if matches!(tb.kind, Kind::Acc | Kind::Src) => at_e(tail.span, id(tb.js)),
            _ => rtc("memo", vec![E::Null, thunk(self.expr(tail, inner, &reactive())?)]),
        };
        // MO-13i: called by JavaScript (`this`, the runtime's), its parts; by `.rx`, the accessor, with the parts beside it
        let plan = self.plans.and_then(|p| p.get(&(d.id())));
        let t = match plan {
            Some(p) => {
                let mut ids = IdSet::default();
                p.exprs(&mut ids);
                let mut at = IdMap::default();
                crate::ast::exprs_by_id(Node::D(d), &ids, &mut at);
                let parts = self.parts(p, &at, inner)?;
                rtc("result", vec![id("this"), thunk(t), thunk(parts)])
            }
            None => t,
        };
        body.push(at_s(tail.span, S::Return(Some(t))));
        // RG-6a: what it provides is for what its call instantiates, not for the caller's region: an owner of the call's own
        if decls.iter().any(|x| matches!(x, Decl::Provide { .. })) {
            body = vec![S::Return(Some(rtc("inst", vec![arrow_block(vec![], body, false)])))];
        }
        let mut whole = absent();
        whole.append(&mut body);
        let body = whole;
        Ok(S::Func(Func { name: Some(mg(name)), params: ps, directives: vec![], body, is_async: false, generator: false }))
    }
    /// E-9b: the result of a fn that names values. A name read in one place stands there as its expression; the others are
    /// read through `n$`, which evaluates each at most once for the call, or through `r$` where what is read is not what is
    /// read elsewhere (`peek`, `latest`, `pending?`), which evaluates it there.
    fn named(&mut self, decls: &[Decl], tail: &Expr, inner: Env) -> R<E> {
        let names = crate::ast::locals_of(decls, tail);
        let mut shared = vec![];
        for (n, e, once) in &names {
            let mut b = val("");
            if *once {
                b.sub = decls.iter().rev().find(|d| matches!(d, Decl::Eq { name, .. } if name == n)).map(Decl::id);
            } else {
                b.shared = Some((shared.len(), false));
                shared.push(*e);
            }
            self.set(inner, n, b);
        }
        let t = self.expr(tail, inner, &reactive())?;
        if shared.is_empty() {
            return Ok(t);
        }
        let of = shared.iter().map(|e| Ok(arrow(&["n$", "r$"], self.expr(e, inner, &reactive())?))).collect::<R<Vec<_>>>()?;
        Ok(rtc("names", vec![E::Arr(of), arrow(&["n$", "r$"], t)]))
    }
    /// E-9b: the names of a fn's body, as a `peek`, a `latest` or a `pending?` reads them.
    fn apart(&mut self, env: Env) -> Env {
        let mut out: Vec<(String, Bind)> = vec![];
        let mut e = Some(env);
        while let Some(i) = e {
            for (n, b) in &self.frames[i].vars {
                if b.shared.is_some() && self.lookup(env, n).is_some_and(|x| x.shared == b.shared) {
                    out.push((n.clone(), Bind { shared: b.shared.map(|(k, _)| (k, true)), ..b.clone() }));
                }
            }
            e = self.frames[i].parent;
        }
        if out.is_empty() {
            return env;
        }
        let inner = self.new_env(Some(env));
        for (n, b) in out {
            self.set(inner, &n, b);
        }
        inner
    }
    /// MO-13i: the parts of a fn's result, as a Solid primitive hands them.
    fn parts<'x>(&mut self, p: &crate::check::Plan, at: &IdMap<&'x Expr>, env: Env) -> R<E> {
        use crate::check::Plan;
        // a plan's expressions are its fn's
        let of = |e: &NodeId| -> &'x Expr { at[e] };
        Ok(match p {
            Plan::Io(e) => self.expr(of(e), env, &reactive())?,
            Plan::Leaf(e, r) => {
                let e = of(e);
                if !r.is_reader() {
                    return Ok(at_e(e.span, rtc("untrack", vec![thunk(self.expr(e, env, &reactive())?)])));
                }
                // each part where it is written
                at_e(e.span, match if let ExprKind::Id(n) = &e.k { self.lookup(env, n) } else { None } {
                    Some(b) if matches!(b.kind, Kind::Acc | Kind::Src) => id(b.js),
                    _ => rtc("memo", vec![E::Null, thunk(self.expr(e, env, &reactive())?)]),
                })
            }
            Plan::Rec(fs) => E::Obj(fs.iter().map(|(k, p)| Ok(Prop::Kv(Key::Str(k.clone()), self.parts(p, at, env)?))).collect::<R<Vec<_>>>()?),
            Plan::Arr(xs) => E::Arr(xs.iter().map(|p| self.parts(p, at, env)).collect::<R<Vec<_>>>()?),
            Plan::Inst(n, path, _) => {
                let Some(b) = self.lookup(env, n) else { return fail(format!("{n}: no such instance")) };
                path.iter().fold(rtc("parts", vec![id(b.js), str(n.clone())]), |o, k| E::Index(Box::new(o), Box::new(str(k.clone())), false))
            }
        })
    }
    /// MO-10: `x = f(…)` over a declared primitive — called once (RG-6), a ref argument as an accessor, a value one
    /// untracked; and `y = x[i]` / `x.k` over its result. A `ref` part is bound to the accessor itself, any other part to
    /// its value.
    fn foreign(&mut self, e: &Expr, env: Env, b: &Bind) -> R<Option<Vec<S>>> {
        fn part(r: E, p: Part) -> E {
            if p == Part::Ref {
                r
            } else {
                thunk(r)
            }
        }
        let ix = |r: &str, k: E| E::Index(Box::new(id(r)), Box::new(k), false);
        match &e.k {
            ExprKind::Call { f, args, make, .. } => {
                let ExprKind::Id(fname) = &f.k else { return Ok(None) };
                let Some(fb) = self.lookup(env, fname).filter(|x| x.kind == Kind::Jfn) else { return Ok(None) };
                // R9-1 (2026-12-04, re-check 9): `x = new C(…)` over a class's row that instantiates (`export class C(…)
                // instantiates`, SV-7a) is the constructor's call, `new`, in its owner: it was called as a function, and
                // the mount threw "Class constructor C cannot be invoked without 'new'". `ref/compile/emit.ts` the same
                // R10-2 (2026-12-05, re-check 10): …and lent what it is given at a value parameter, as the same call in a
                // handler or an effect is (W-1a, by origin: `peek(items)`, an equation, a record around a source) — the
                // library kept the store's own list, and what it pushed into it later was dropped in production.
                // `ref/compile/emit.ts` the same
                let mut kinds = String::new();
                let refs: Vec<bool> = fb.f.as_ref().unwrap().params.iter().map(|p| p.1).collect();
                let mut out = vec![];
                for (i, a) in args.iter().enumerate() {
                    if !refs.get(i).copied().unwrap_or(false) {
                        if fb.draft_args.contains(&i) {
                            self.raw.insert(a.id());
                        } else {
                            self.lent.insert(a.id(), fname.clone());
                        }
                        self.to_js(a);
                        out.push(rtc("untrack", vec![thunk(self.expr(a, env, &reactive())?)]));
                        kinds.push(self.lent_kind.get(&a.id()).copied().unwrap_or('-'));
                        continue;
                    }
                    kinds.push('-');
                    if let ExprKind::Id(n) = &a.k {
                        if let Some(ab) = self.lookup(env, n).filter(|ab| matches!(ab.kind, Kind::Acc | Kind::Src)) {
                            out.push(id(ab.js));
                            continue;
                        }
                    }
                    // RG-6b, MO-10a (2026-11-23): what is written out as a constant has nothing to follow, and is the plain
                    // accessor `() => "a.mp3"`: no node, no owner's id, and nothing reactive for a library to read where
                    // nothing tracks (Solid's STRICT_READ_UNTRACKED, of a parameter it reads once while it is made)
                    if constant(a) {
                        out.push(thunk(self.expr(a, env, &reactive())?));
                        continue;
                    }
                    out.push(rtc("memo", vec![E::Null, thunk(self.expr(a, env, &reactive())?)]));
                }
                let kinds = kinds.trim_end_matches('-').to_string();
                let made = |c: E, out: Vec<E>| match (*make, kinds.is_empty()) {
                    (true, true) => E::New(Box::new(c), out),
                    (true, false) => rtc("lentNew", [c, str(fname.clone()), str(kinds.clone())].into_iter().chain(out).collect()),
                    (false, true) => call(c, out),
                    (false, false) => rtc("lent", [c, str(fname.clone()), str(kinds.clone())].into_iter().chain(out).collect()),
                };
                // MO-11f: the component the factory hands back
                if fb.shape == Some(FShape::Comp) {
                    return Ok(Some(vec![konst(b.js.clone(), made(id(fb.js.clone()), out))]));
                }
                let r = b.inst.clone().unwrap();
                // R-f-5, MO-10f (revised 2026-11-21 after review): the result as a value whose parts are read where they are
                // read, each a getter on the result (a `ref` part called): reading `q.isFetching` does not read `q.data`,
                // which may fail or hold, as the checker counts it
                // …and a result none of whose parts is an accessor is the library's own object, read as it is (2026-11-22):
                // a field read is that field's read on it, its methods are called on it, and a field its declaration
                // leaves out is still there
                let whole = match fb.shape.as_ref().unwrap() {
                    FShape::Comp => unreachable!(),
                    FShape::Part(p) => part(id(r.clone()), *p),
                    sh if !sh.has_ref() => part(id(r.clone()), Part::Value),
                    FShape::Items(items) => rtc(
                        "lazy",
                        vec![id(r.clone()), E::Arr((0..items.len()).map(|i| E::Num(i as f64)).collect()), E::Arr(items.iter().enumerate().filter(|(_, p)| **p == Part::Ref).map(|(i, _)| E::Num(i as f64)).collect())],
                    ),
                    FShape::Fields(fields) => rtc(
                        "lazy",
                        vec![id(r.clone()), E::Arr(fields.iter().map(|(k, _)| str(k.clone())).collect()), E::Arr(fields.iter().filter(|(_, p)| *p == Part::Ref).map(|(k, _)| str(k.clone())).collect())],
                    ),
                };
                // MO-10a: called in an owner of its own (`__rt.inst`), its arguments' nodes with it
                Ok(Some(vec![konst(r.clone(), rtc("inst", vec![thunk(made(id(fb.js.clone()), out))])), konst(b.js.clone(), whole)]))
            }
            ExprKind::Index { o, .. } | ExprKind::Member { o, .. } => {
                let ExprKind::Id(on) = &o.k else { return Ok(None) };
                let Some(ob) = self.lookup(env, on) else { return Ok(None) };
                let (Some(inst), Some(sh)) = (ob.inst.clone(), ob.shape.clone()) else { return Ok(None) };
                let (key, p) = match (&e.k, &sh) {
                    (ExprKind::Index { i, .. }, FShape::Items(items)) => match &i.k {
                        ExprKind::Lit(Lit::Num(v)) if *v >= 0.0 && v.fract() == 0.0 => match items.get(*v as usize) {
                            Some(p) => (E::Num(*v), *p),
                            None => return Ok(None),
                        },
                        _ => return Ok(None),
                    },
                    (ExprKind::Member { p: k, .. }, FShape::Fields(fields)) => match fields.iter().find(|f| &f.0 == k) {
                        Some(f) => (str(k.clone()), f.1),
                        None => return Ok(None),
                    },
                    _ => return Ok(None),
                };
                Ok(Some(vec![konst(b.js.clone(), part(ix(&inst, key), p))]))
            }
            _ => Ok(None),
        }
    }
    fn instantiate(&mut self, e: &Expr, env: Env) -> R<E> {
        let ExprKind::Call { f, args, make, .. } = &e.k else { unreachable!() };
        let ExprKind::Id(fname) = &f.k else { unreachable!() };
        let b = self.lookup(env, fname).unwrap();
        // R9-1 (2026-12-04, re-check 9): a JavaScript import's call — a class's `new C(…)` (SV-7a) or a fn's — is lent what
        // it is given and handed it whole (MO-10f, MO-10i), as the same call outside RG-6 is; a class is constructed, `new`
        // (the plain call threw "cannot be invoked without 'new'" at mount); a rest parameter (`...args`) takes every
        // argument from its place on. `ref/compile/emit.ts` the same
        let js = b.js_fn || self.js_callee(f, env);
        let params = b.f.as_ref().unwrap().params.clone();
        let mut out = vec![];
        let mut lent_at = vec![];
        let mut i = 0;
        for (k, (pname, r#ref)) in params.iter().enumerate() {
            let rest = pname.starts_with("...");
            let upto = if rest { args.len().max(i) } else { i + 1 };
            if !rest && args.get(i).is_none() {
                out.push(undef());
                i += 1;
                continue;
            }
            while i < upto && i < args.len() {
                let a = &args[i];
                if *r#ref {
                    if let ExprKind::Id(n) = &a.k {
                        if let Some(ab) = self.lookup(env, n).filter(|ab| matches!(ab.kind, Kind::Acc | Kind::Src)) {
                            out.push(id(ab.js));
                            lent_at.push(None);
                            i += 1;
                            continue;
                        }
                    }
                    out.push(rtc("memo", vec![E::Null, thunk(self.expr(a, env, &reactive())?)]));
                    lent_at.push(None);
                } else {
                    if js {
                        if b.draft_args.contains(&k) {
                            self.raw.insert(a.id());
                        } else {
                            self.lent.insert(a.id(), fname.clone());
                        }
                        self.to_js(a);
                    }
                    out.push(rtc("untrack", vec![thunk(self.expr(a, env, &reactive())?)]));
                    lent_at.push(Some(a.id()));
                }
                i += 1;
            }
            if rest {
                break;
            }
        }
        let kinds: String = if js { lent_at.iter().map(|a| a.and_then(|a| self.lent_kind.get(&a).copied()).unwrap_or('-')).collect::<String>().trim_end_matches('-').to_string() } else { String::new() };
        let callee = id(b.js);
        Ok(match (*make, kinds.is_empty()) {
            (true, true) => E::New(Box::new(callee), out),
            (true, false) => rtc("lentNew", [callee, str(fname.clone()), str(kinds)].into_iter().chain(out).collect()),
            (false, true) => call(callee, out),
            (false, false) => rtc("lent", [callee, str(fname.clone()), str(kinds)].into_iter().chain(out).collect()),
        })
    }
    fn types(&self, path: &str) -> std::rc::Rc<Types> {
        self.types.borrow_mut().entry(path.to_string()).or_insert_with(|| std::rc::Rc::new(types_of(self.set, path))).clone()
    }
    fn component(&mut self, d: &Decl, env: Env) -> R<S> {
        let Decl::Component { name, props, decls, view, props_type, tparams, kids_value, .. } = d else { unreachable!() };
        let inner = self.new_env(Some(env));
        let mut pb = val(mg(props));
        let types = self.types(&self.file);
        pb.given = Some(Given::Props { less: vec![], views: views_of(props_type.as_deref(), &types, self.mod_decls, tparams.as_deref(), *kids_value).into() });
        pb.shows = shown(props, props_type.as_deref(), decls, view, &types, tparams.as_deref()).into_iter().map(|(f, v)| (f, v.mixed)).collect();
        let was = std::mem::replace(&mut self.shown, pb.shows.iter().map(|f| format!("{props}.{}", f.0)).collect());
        self.set(inner, props, pb);
        let body = self.owned(decls, view, inner, true);
        self.shown = was;
        let body = body?;
        Ok(S::Func(Func { name: Some(cm(name)), params: vec![P::Id(mg(props))], directives: vec![], body, is_async: false, generator: false }))
    }

    // ---- expressions
    /// MO-10i (2026-11-22): a closure bound to `name` that the module gives, by that name, to a call that hands the
    /// position a draft (`setTodos(up)`) is that callback: its parameters there are the draft's (the checker holds the
    /// name to that use alone, `check::updater_positions`).
    fn updater_closure(&mut self, name: &str, at: u32, e: &Expr, env: Env) {
        let ExprKind::Fn { params, .. } = &e.k else { return };
        if params.is_empty() {
            return;
        }
        let mut found: Option<Vec<usize>> = None;
        for (callee, i) in self.arg_calls.get(&format!("{name}@{at}")).cloned().unwrap_or_default() {
            // a name's drafts, or a field's of a result whose function parts take them (`thing.set(up)`)
            let drafts = match callee.split_once('.') {
                None => self.lookup(env, &callee).map(|b| b.drafts.clone()),
                Some((o, p)) => self.lookup(env, o).and_then(|b| b.part_drafts.iter().find(|(k, _)| k == p).map(|(_, d)| d.clone())),
            };
            let Some(ps) = drafts.and_then(|ds| ds.iter().find(|(j, _)| *j == i).map(|(_, ps)| ps.clone())) else { continue };
            match &found {
                None => found = Some(ps),
                Some(f) if *f == ps => {}
                Some(_) => return,
            }
        }
        if let Some(ps) = found {
            self.draft_closures.insert(e.id(), ps);
        }
    }
    /// MO-10i: the draft a read goes through: the draft's name, a path below it, or what a method called on one gives.
    fn draft_chain(&self, e: &Expr, env: Env) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|b| b.draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.draft_chain(o, env),
            ExprKind::Call { f, .. } => matches!(&f.k, ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if self.draft_chain(o, env)),
            _ => false,
        }
    }
    /// MO-10i (2026-11-29): a read of the program's state as a whole value — a source by its name or a path below it, or a
    /// path of the props — which only a write changes. `ref/compile/emit.ts` `stateRead`.
    /// MO-10i: what each argument of a call is lent (`lent_kind`'s letters, the runtime's `kinds`), up to a spread; a spread's
    /// items each as the list is (R10-3, 2026-12-05: `k*`, the letter for every argument from the spread's place on).
    /// `ref/compile/emit.ts` `callKinds`.
    fn call_kinds(&self, args: &[Expr]) -> String {
        let upto = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len());
        let head: String = args[..upto].iter().map(|a| self.lent_kind.get(&(a.id())).copied().unwrap_or('-')).collect();
        match args.get(upto).and_then(|a| self.lent_kind.get(&(a.id())).copied()) {
            Some(k) if k != '-' => format!("{head}{k}*"),
            _ => head.trim_end_matches('-').to_string(),
        }
    }
    fn state_read(&self, e: &Expr, env: Env) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|b| b.kind == Kind::Src),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => matches!(&o.k, ExprKind::Id(n) if n == "props") || self.state_read(o, env),
            _ => false,
        }
    }
    /// MO-10i: a place of a draft: its name, or a path below it (no call).
    fn draft_place(&self, e: &Expr, env: Env) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|b| b.draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.draft_place(o, env),
            _ => false,
        }
    }
    /// MO-10i: the draft callbacks of a function part read off a result, `st[1]` or `st.set`.
    fn part_drafts_of(&self, f: &Expr, env: Env) -> Option<Vec<(usize, Vec<usize>)>> {
        let (o, key) = match &f.k {
            ExprKind::Member { o, p, .. } => (o, Some(p.clone())),
            ExprKind::Index { o, i, .. } => (o, crate::check::lit_key(i)),
            _ => return None,
        };
        let (ExprKind::Id(on), Some(key)) = (&o.k, key) else { return None };
        self.lookup(env, on)?.part_drafts.iter().find(|(k, _)| *k == key).map(|(_, d)| d.clone())
    }
    /// An expression's value. MO-10i (ruled 2026-11-22): a library's draft is a place, not a value, so a read of one —
    /// its name, a path below it, what a method called on it gives — is a copy (`__rt.copy`), wherever its value could
    /// be kept: what `.rx` holds of a draft is never the library's own object. Not where it is handed straight back to
    /// the library, or consumed by an operator that makes a primitive of it (`raw`).
    fn expr(&mut self, e: &Expr, env: Env, ctx: &Ctx) -> R<E> {
        let x = self.expr1(e, env, ctx)?;
        // N6-2: a JavaScript function the language calls, lent what it is called with
        // (its own position kept on the value inside, as on any expression)
        let x = if self.wrap_fn.contains(&(e.id())) { rtc("lendFn", vec![if e.span.is_none() { x } else { E::At(e.span.start, Box::new(x)) }, str(fn_name(e))]) } else { x };
        // the position it is written at, for the source map (a spread's is its operand's: it is no expression of its own)
        Ok(match x {
            _ if e.span.is_none() => x,
            E::Spread(y) => E::Spread(Box::new(E::At(e.span.start, y))),
            x => E::At(e.span.start, Box::new(x)),
        })
    }
    fn expr1(&mut self, e: &Expr, env: Env, ctx: &Ctx) -> R<E> {
        let mut x = self.expr0(e, env, ctx)?;
        if self.kept.contains(&(e.id())) {
            x = rtc("kept", vec![x]);
        }
        // MO-10i (2026-11-29; 2026-11-30, the fourth review's N4-3): a source's value, or a prop's, given to a JS fn whose
        // parameter is not `draft` is lent as it is — the call is `__rt.lent`, which in a development build reads what it
        // holds before the call and after: the store's own object reached the helper, and Solid dropped what it changed in place
        if !self.raw.contains(&(e.id())) && self.state_read(e, env) && self.lent.contains_key(&(e.id())) {
            self.lent_kind.insert(e.id(), 's');
            return Ok(x);
        }
        if !self.raw.contains(&(e.id())) && self.draft_chain(e, env) {
            // a JS fn called with a read of a draft is lent a copy (a change to it would be lost: the call says so in a
            // development build, MO-10i); its `draft` parameters are given the draft itself (`raw`)
            if self.lent.contains_key(&(e.id())) {
                self.lent_kind.insert(e.id(), 'd');
            }
            return Ok(rtc("copy", vec![x]));
        }
        // Honest words, part A (2026-12-01): a local the handler made to be filled (`let v = [...xs]; f(v); xs := v`, what the
        // guard's own message prints) is its own: given as itself, what it holds of a store put in it as its own copy
        if !self.raw.contains(&(e.id())) && self.lent.contains_key(&(e.id())) && matches!(&e.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|b| b.kind == Kind::Val && b.let_local && b.own_init)) {
            self.lent_kind.insert(e.id(), 'o');
            return Ok(x);
        }
        // N5-1 (2026-12-01): what JavaScript is lent is decided by where the value comes from, not by its spelling — an
        // equation's, a row, `xs.map((t) => t)`, a list or a record written around a source (`{ type, items }`): Solid's
        // plain value of it, in both builds (`plainOf`)
        if !self.raw.contains(&(e.id())) && self.lent.contains_key(&(e.id())) && self.may_hold(e, env, 0) {
            self.lent_kind.insert(e.id(), if matches!(e.k, ExprKind::Arr(_) | ExprKind::Rec(_)) { 'l' } else { 'e' });
        }
        Ok(x)
    }
    /// MO-10i (2026-12-01, the fifth review's N5-1): whether a value may hold the program's state, by where it comes from
    /// (`ref/compile/emit.ts`'s `mayHold`): a source, a prop, a `.rx` equation made from one (or a keyed one: a store), a
    /// local, a parameter, a row, a context's value, what a `.rx` fn or a built-in answers of what it was given, a list,
    /// a record, a field, an arm made from one — what the emitter cannot tell apart is state (W-1a's default-deny). Not:
    /// a literal, a closure (what it answers is R5's), a template or an operator's primitive, what JavaScript answers (a
    /// JS fn's call, a method of a JavaScript object), a JS import, a library's result, a built-in, a built-in made (`new`:
    /// an instance of another class is made in a `.js` module, SV-7a).
    fn may_hold(&self, e: &Expr, env: Env, depth: usize) -> bool {
        if depth > 32 {
            return true;
        }
        let go = |x: &Expr| self.may_hold(x, env, depth + 1);
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::StyleMap { .. } | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Throw(_) | ExprKind::Pending(_) => false,
            ExprKind::Bin { op, l, r } => matches!(op.as_str(), "??" | "||" | "&&") && (go(l) || go(r)),
            ExprKind::Id(n) => match self.lookup(env, n) {
                None => false,
                Some(b) => match b.kind {
                    Kind::Src => true,
                    Kind::Acc => match b.of {
                        Some((x, at)) => self.holder(x).is_none_or(|h| match h.get(x) {
                            Decl::Eq { e, key, .. } => key.is_some() || self.may_hold(e, at, depth + 1),
                            _ => true,
                        }),
                        None => true,
                    },
                    Kind::Val => !b.js_fn && b.inst.is_none() && !(b.let_local && b.js_init), // N6-2: a local that holds what JavaScript made is JavaScript's
                    _ => false,
                },
            },
            ExprKind::Call { f, args, make, .. } => {
                if *make {
                    return false;
                }
                match &f.k {
                    // what JavaScript answers is its own; a built-in's or the language's answers of what it is given; a
                    // closure's, a `.rx` fn's, an action's — or a function made where it is called — may be anything
                    ExprKind::Id(n) => match self.lookup(env, n) {
                        Some(b) if b.js_fn => false,
                        Some(_) => true,
                        None => args.iter().any(go),
                    },
                    ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => match self.receiver(o, env) {
                        Recv::Js => false,
                        _ => go(o) || args.iter().any(go),
                    },
                    _ => true,
                }
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => go(o),
            ExprKind::If { t, f, .. } => go(t) || go(f),
            ExprKind::Catch { e, alt, .. } => go(e) || go(alt),
            ExprKind::Await { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } => go(e),
            ExprKind::Arr(items) => items.iter().any(go),
            ExprKind::Rec(fields) => fields.iter().any(|f| match f {
                Field::Kv { v, .. } => go(v),
                Field::Spread(x) => go(x),
            }),
            _ => true,
        }
    }
    /// Honest words, part A: a value made where it is written to be the handler's own — a list or a record written out
    /// (`[...xs]`, `{ ...st }`), or what a list's copying method answers of a value of the language's (`xs.slice()`,
    /// `xs.toSorted()`, …): a container no one else holds. `ref/compile/emit.ts`'s `ownContainer`.
    fn own_container(&self, e: &Expr, env: Env) -> bool {
        match &e.k {
            // (not a pattern's rest, `let { id, ...rest } = row`, which the parser writes `{ ...omit(row, "id") }`: what it
            // holds is the row's, taken apart, not a container written to be filled)
            ExprKind::Rec(fs) => !matches!(fs.as_slice(), [Field::Spread(x)] if matches!(x.k, ExprKind::Omit { .. })),
            ExprKind::Arr(_) => true,
            ExprKind::Call { f, make: false, .. } => matches!(&f.k, ExprKind::Member { o, p, .. } if COPYING.contains(&p.as_str()) && self.receiver(o, env) == Recv::Value),
            _ => false,
        }
    }
    /// N5-1: what a method is called on — JavaScript's object (a JS import, a library's result, what a JS fn answered,
    /// read along a path), a value that may be the state's (`may_hold`: a list's or a string's own method,
    /// or an object a source or a prop holds), or the language's (a literal, a closure, a built-in, a `.rx` fn).
    fn receiver(&self, o: &Expr, env: Env) -> Recv {
        let mut r = o;
        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &r.k {
            r = o;
        }
        // only a name or what a call answers can be JavaScript's: a list or a record written out, a literal, an operator's
        // value is the language's
        let js_root = match &r.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|b| !matches!(b.kind, Kind::Fn | Kind::Ifn | Kind::Act | Kind::Comp)),
            ExprKind::Call { make: false, .. } => true,
            _ => false,
        };
        if self.may_hold(o, env, 0) {
            Recv::Value
        } else if js_root {
            Recv::Js
        } else {
            Recv::Lang
        }
    }
    /// MO-10i (2026-12-01, the sixth review's N6-2): whether a callee, or a value, is JavaScript's by where it comes from —
    /// a JS import (one its declaration does not say is no function), a part of a JavaScript object, what a JavaScript
    /// function answers, a `let` local or an equation made from one. `ref/compile/emit.ts`'s `jsOrigin`.
    fn js_origin(&self, f: &Expr, env: Env, depth: usize) -> bool {
        if depth > 32 {
            return false;
        }
        match &f.k {
            ExprKind::Id(n) => match self.lookup(env, n) {
                None => false,
                Some(b) if matches!(b.kind, Kind::Val | Kind::Jfn) && b.js_fn => !b.not_fn,
                Some(b) if b.kind == Kind::Val && b.let_local => b.js_init,
                Some(b) if b.kind == Kind::Acc => match b.of {
                    Some((x, at)) => self.holder(x).is_some_and(|h| match h.get(x) {
                        Decl::Eq { e, key: None, .. } => self.js_origin(e, at, depth + 1),
                        _ => false,
                    }),
                    None => false,
                },
                Some(_) => false,
            },
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.receiver(o, env) == Recv::Js,
            ExprKind::Call { f, make, .. } => !*make && self.js_origin(f, env, depth + 1),
            _ => false,
        }
    }
    /// N6-2: a value the language may call that may be a JavaScript function: wrapped where it is used (`wrap_fn`) —
    /// through the arms of a choice.
    fn mark_wrap(&mut self, x: &Expr, env: Env) {
        match &x.k {
            ExprKind::If { t, f, .. } => {
                self.mark_wrap(t, env);
                self.mark_wrap(f, env);
            }
            ExprKind::Bin { op, l, r } if op == "??" || op == "||" => {
                self.mark_wrap(l, env);
                self.mark_wrap(r, env);
            }
            _ => {
                if !self.raw.contains(&(x.id())) && self.js_origin(x, env, 0) {
                    self.wrap_fn.insert(x.id());
                }
            }
        }
    }
    fn expr0(&mut self, e: &Expr, env: Env, ctx: &Ctx) -> R<E> {
        let sub = Ctx { tail: false, ..ctx.clone() };
        Ok(match &e.k {
            ExprKind::Lit(l) => lit(l),
            ExprKind::Id(n) => match self.lookup(env, n).filter(|b| self.whole.contains(&(e.id())) && b.shape.as_ref().is_some_and(|sh| sh.has_ref() && matches!(sh, FShape::Items(_) | FShape::Fields(_)))).and_then(|b| b.inst) {
                // MO-10f: the library's own object
                Some(inst) => id(inst),
                None => self.reference(n, env, ctx)?,
            },
            ExprKind::Pre { name, init } => {
                let i = match init {
                    Some(i) => self.expr(i, env, &sub)?,
                    None => undef(),
                };
                // the equation's own: the memo's previous value
                if ctx.self_.as_deref() == Some(name) {
                    return Ok(rtc("preOr", vec![id("__prev"), thunk(i)]));
                }
                let Some(p) = self.lookup(env, name).and_then(|b| b.prev) else { return fail(format!("pre {name}: no companion memo")) };
                rtc("preOr", vec![call(id(p), vec![]), thunk(i)])
            }
            ExprKind::Peek(x) => {
                let env = self.apart(env);
                rtc("untrack", vec![thunk(self.expr(x, env, &sub)?)])
            }
            // RG-4b: Solid's live view
            ExprKind::Omit { e: x, keys } => rtc("omit", std::iter::once(self.expr(x, env, &sub)).chain(keys.iter().map(|k| Ok(str(k.clone())))).collect::<Result<Vec<_>, _>>()?),
            ExprKind::Await { e: x, stream, .. } => {
                if let Some(v) = self.hoisted.get(&(e.id())) {
                    let read = call(id(v.clone()), vec![]);
                    return Ok(match self.settled.get(&(e.id())) {
                        Some(a) => rtc("caught", vec![read, a.clone()]),
                        None => read,
                    });
                }
                if ctx.imp {
                    let y = self.expr(x, env, &sub)?;
                    return Ok(if ctx.gen {
                        E::Yield(Box::new(rtc("awaited", vec![y])))
                    } else if ctx.is_async {
                        E::Await(Box::new(rtc("awaited", vec![y])))
                    } else {
                        y
                    });
                }
                if !ctx.tail {
                    return fail(AWAIT_NOT_LOWERED);
                }
                // the memo returns the flight (R-1): a stream for `await*`, else its one answer
                let y = self.expr(x, env, &sub)?;
                if *stream {
                    y
                } else {
                    rtc("awaited", vec![y])
                }
            }
            // R-12: Solid's latest — of a value that never had one it throws, in a handler too (S-solid-28)
            ExprKind::Latest(x) => {
                let env = self.apart(env);
                rtc("latest", vec![thunk(self.expr(x, env, &Ctx { imp: false, ..ctx.clone() })?)])
            }
            ExprKind::Pending(x) => {
                let env = self.apart(env);
                rtc("isPending", vec![thunk(self.expr(x, env, &sub)?)])
            }
            ExprKind::If { c, t, f } => {
                self.raw.insert(c.id());
                let c = match self.asks(c, env, true)? {
                    Some(a) => a,
                    None => self.expr(c, env, &sub)?,
                };
                let t = self.expr(t, env, ctx)?;
                let f = self.expr(f, env, ctx)?;
                E::Cond(Box::new(c), Box::new(t), Box::new(f))
            }
            // R-f-3
            ExprKind::Throw(x) => rtc("throw", vec![self.expr(x, env, &sub)?]),
            // R-f-4: over a sync value, or the tail await's promise/stream
            ExprKind::Catch { .. } if !ctx.imp && self.hoisted_catch.contains_key(&(e.id())) => call(id(self.hoisted_catch[&(e.id())].clone()), vec![]),
            // R-f-4a: the await is settled to what it caught, a failure of its operand too; the answer is computed here, with no boundary of its own
            ExprKind::Catch { e: x, .. } if !ctx.imp && self.settled.contains_key(&(x.id())) => self.expr(x, env, &sub)?,
            ExprKind::Catch { e: x, name, classes, alt } => {
                if ctx.imp && has_await(Node::E(x)) {
                    return fail("`await … catch` inside an expression of imperative scope (AWAIT_IN_EXPRESSION, AC-1)");
                }
                let inner = self.new_env(Some(env));
                if let Some(n) = name {
                    self.set(inner, n, val(mg(n)));
                }
                let body = self.expr(x, env, &sub)?;
                let cls = self.classes(classes.as_deref(), env)?;
                let a = self.expr(alt, inner, &sub)?;
                let p = name.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                rtc(if ctx.imp { "tryCatch" } else { "catchRead" }, vec![thunk(body), arrow(&["__e"], rtc("isA", vec![id("__e"), cls])), arrow(&[&p], a)])
            }
            ExprKind::Tpl(parts) => {
                let mut xs = vec![];
                for p in parts {
                    xs.push(match p {
                        crate::ast::TplPart::Str(s) => str(s.clone()),
                        crate::ast::TplPart::Expr(x) => {
                            self.raw.insert(x.id());
                            rtc("fmt", vec![self.expr(x, env, &sub)?])
                        }
                    });
                }
                let mut it = xs.into_iter();
                match it.next() {
                    None => str(""),
                    Some(first) => it.fold(first, |a, b| bin("+", a, b)),
                }
            }
            // 07 §3: `.` is JavaScript's — a field of nothing fails, into the nearest `errored` — and `?.` is written
            ExprKind::Member { o, p, opt } => {
                self.raw.insert(o.id());
                E::Member(Box::new(self.expr(o, env, &sub)?), p.clone(), *opt)
            }
            ExprKind::Index { o, i, opt } => {
                self.raw.insert(o.id());
                self.raw.insert(i.id()); // a key is a primitive
                let o = self.expr(o, env, &sub)?;
                E::Index(Box::new(o), Box::new(self.expr(i, env, &sub)?), *opt)
            }
            // 07 CSS-5
            ExprKind::StyleMap { css } => self.class_map(css, self.lines.of(e.span))?,
            ExprKind::Call { f, args, make: true, .. } => {
                // 10 SV-7a: `new Date(…)`. SV-7a (2026-12-03): a class a JavaScript import gives — its constructor is lent
                // what it is given, as a JS fn is, its `draft` parameters given the draft itself, and handed whole to
                // JavaScript (MO-10f). `ref/compile/emit.ts` the same
                let js = self.js_callee(f, env);
                if js {
                    let das = match &f.k {
                        ExprKind::Id(n) => self.lookup(env, n).map(|b| b.draft_args).unwrap_or_default(),
                        _ => vec![],
                    };
                    let to = match &f.k {
                        ExprKind::Id(n) => n.clone(),
                        _ => String::new(),
                    };
                    for (i, a) in args.iter().enumerate() {
                        if das.contains(&i) {
                            self.raw.insert(a.id());
                        } else {
                            self.lent.insert(a.id(), to.clone());
                        }
                        self.to_js(a);
                    }
                }
                let fx = self.expr(f, env, &sub)?;
                let mut xs = vec![];
                for a in args {
                    xs.push(self.expr(a, env, &sub)?);
                }
                let kinds: String = if js { self.call_kinds(args) } else { String::new() };
                if !kinds.is_empty() {
                    return Ok(rtc("lentNew", [fx, str(fn_name(f)), str(kinds)].into_iter().chain(xs).collect()));
                }
                E::New(Box::new(fx), xs)
            }
            ExprKind::Call { f, args, .. } => {
                // AC-6: Solid's until; the predicate is reactive scope
                if let (ExprKind::Id(n), Some(Expr { k: ExprKind::Fn { body, .. }, .. })) = (&f.k, args.first()) {
                    if self.lang(env, n) == Some(Lang::Until) {
                        return Ok(rtc("until", vec![thunk(self.expr(body, env, &Ctx { dynamic: ctx.dynamic, ..Ctx::default() })?)]));
                    }
                }
                // EF-7, EF-8: Solid's own
                if let ExprKind::Id(n) = &f.k {
                    if !ctx.dynamic && matches!(self.lang(env, n), Some(Lang::OnSettled | Lang::OnFlush)) {
                        let mut xs = vec![];
                        for a in args {
                            xs.push(self.expr(a, env, &sub)?);
                        }
                        return Ok(rtc(n, xs));
                    }
                }
                // MO-10i: the closures this call hands a library's draft
                let drafts = match &f.k {
                    ExprKind::Id(n) => self.lookup(env, n).map(|b| b.drafts).unwrap_or_default(),
                    _ => self.part_drafts_of(f, env).unwrap_or_default(),
                };
                for (i, ps) in drafts {
                    if let Some(a) = args.get(i).filter(|a| matches!(a.k, ExprKind::Fn { .. })) {
                        self.draft_closures.insert(a.id(), ps);
                    }
                }
                // N7-3 (2026-12-02): …and a callback written in a field of an options record that its fn hands a draft
                if let ExprKind::Id(n) = &f.k {
                    for (i, k, ps) in self.lookup(env, n).map(|b| b.field_drafts).unwrap_or_default() {
                        if let Some(ExprKind::Rec(fs)) = args.get(i).map(|a| &a.k) {
                            for fl in fs {
                                if let Field::Kv { key, v } = fl {
                                    if *key == k && matches!(v.k, ExprKind::Fn { .. }) {
                                        self.draft_closures.insert(v.id(), ps.clone());
                                    }
                                }
                            }
                        }
                    }
                }
                // a method of a draft is the library's own: what it is given goes straight back to it; a builtin that
                // answers a primitive keeps nothing
                let own = matches!(&f.k, ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if self.draft_chain(o, env));
                // a closure written for one of a draft's own methods (`d.items.forEach((row) => { … })`) is called by it
                // with places of the draft: its parameters are read as copies, as the draft is (closed 2026-11-22)
                if own {
                    for a in args {
                        if let ExprKind::Fn { params, .. } = &a.k {
                            self.draft_closures.entry(a.id()).or_insert_with(|| (0..params.len()).collect());
                        }
                    }
                }
                let scalar = matches!(&f.k, ExprKind::Id(n) if scalar(n, self.lookup(env, n).is_some()));
                if own || scalar {
                    for a in args {
                        self.raw.insert(a.id());
                    }
                }
                // MO-10i (2026-11-22): a JS fn's `draft` parameter is given the draft itself; its other arguments are lent
                if let ExprKind::Id(n) = &f.k {
                    if let Some(b) = self.lookup(env, n).filter(|b| b.js_fn) {
                        for (i, a) in args.iter().enumerate() {
                            if b.draft_args.contains(&i) {
                                self.raw.insert(a.id());
                            } else {
                                self.lent.insert(a.id(), n.clone());
                            }
                        }
                    }
                }
                // N6-2 (2026-12-01): a callee that is JavaScript's by where it comes from — a local or an equation that holds
                // a JS fn, what a JS fn answers (`pick()(x)`), an item of a JavaScript list (`fns[0](x)`) — is lent what it
                // is given
                let js_by = match &f.k {
                    ExprKind::Id(n) if !self.lookup(env, n).is_some_and(|b| b.js_fn) => self.js_origin(f, env, 0),
                    ExprKind::Call { .. } | ExprKind::Index { .. } => self.js_origin(f, env, 0),
                    _ => false,
                };
                if js_by {
                    for a in args {
                        if !self.raw.contains(&(a.id())) {
                            self.lent.insert(a.id(), String::new());
                        }
                    }
                }
                // N5-1 (2026-12-01): a method of a JavaScript object is lent what it is given, as a JS fn is; of a value that
                // may be the state's, where a handler runs (the runtime asks which it is: a list's own method is given its
                // arguments as they are)
                let lend_on = match &f.k {
                    ExprKind::Member { o, .. } if !own => match self.receiver(o, env) {
                        Recv::Js => Some(""),
                        Recv::Value if ctx.imp => Some("v"),
                        _ => None,
                    },
                    _ => None,
                };
                if lend_on.is_some() {
                    for a in args {
                        if !self.raw.contains(&(a.id())) {
                            self.lent.insert(a.id(), String::new());
                        }
                    }
                }
                // N6-2 (2026-12-01): a JavaScript function the language calls — given to a list's own method (`todos.map(format)`:
                // the rows it is called with are lent, `lendEach`), to a `.rx` fn, a closure or a built-in (`lendFn`), or
                // picked by `?:` as the callee — is lent what it is called with
                let rv = match &f.k {
                    ExprKind::Member { o, .. } if !own => Some(self.receiver(o, env)),
                    _ => None,
                };
                let to_js = self.js_callee(f, env) || js_by || rv == Some(Recv::Js);
                let each: String = match &f.k {
                    ExprKind::Member { p, .. } if !own && rv == Some(Recv::Value) && EACH.contains(&p.as_str()) => args
                        .iter()
                        .map(|a| if !matches!(a.k, ExprKind::Spread(_)) && !self.raw.contains(&(a.id())) && self.js_origin(a, env, 0) { 'f' } else { '-' })
                        .collect::<String>()
                        .trim_end_matches('-')
                        .to_string(),
                    _ => String::new(),
                };
                if !to_js && !own && each.is_empty() {
                    for a in args {
                        if !matches!(a.k, ExprKind::Spread(_)) {
                            self.mark_wrap(a, env);
                        }
                    }
                }
                if matches!(&f.k, ExprKind::If { .. }) || matches!(&f.k, ExprKind::Bin { op, .. } if op == "??" || op == "||") {
                    self.mark_wrap(f, env);
                }
                // MO-10f: handed whole to JavaScript; a method of a result read by its parts is called on the library's object
                if self.js_callee(f, env) {
                    for a in args {
                        self.to_js(a);
                    }
                }
                if let ExprKind::Member { o, .. } = &f.k {
                    if matches!(o.k, ExprKind::Id(_)) {
                        self.whole.insert(o.id());
                    }
                }
                self.raw.insert(f.id());
                if let (true, ExprKind::Index { o, i, opt }) = (js_by, &f.k) {
                    // N6-2: an item of a JavaScript list or object, called — on it (its `this`), lent what it is given
                    self.raw.insert(o.id());
                    self.raw.insert(i.id());
                    let ox = self.expr(o, env, &sub)?;
                    let kx = self.expr(i, env, &sub)?;
                    let mut xs = vec![];
                    for a in args {
                        xs.push(self.expr(a, env, &sub)?);
                    }
                    let kinds: String = self.call_kinds(args);
                    if !kinds.is_empty() {
                        return Ok(rtc("lentOn", [ox, kx, str(if *opt { "?" } else { "" }.to_string()), str(fn_name(f)), str(kinds)].into_iter().chain(xs).collect()));
                    }
                    let idx = E::Index(Box::new(ox), Box::new(kx), *opt);
                    return Ok(call(if f.span.is_none() { idx } else { E::At(f.span.start, Box::new(idx)) }, xs));
                }
                let mut on = None;
                let callee = if let ExprKind::Member { o, p, opt } = &f.k {
                    self.raw.insert(o.id());
                    let ox = self.expr(o, env, &sub)?;
                    if lend_on.is_some() || !each.is_empty() {
                        on = Some(ox.clone());
                    }
                    E::Member(Box::new(ox), p.clone(), *opt)
                } else {
                    self.expr(f, env, &sub)?
                };
                let mut xs = vec![];
                for a in args {
                    xs.push(self.expr(a, env, &sub)?);
                }
                // MO-10i (2026-11-30): a JS fn given what it is lent — the call is the runtime's, which checks it in a
                // development build. `ref/compile/emit.ts` the same.
                let kinds: String = self.call_kinds(args);
                if let (false, ExprKind::Member { p, opt, .. }) = (each.is_empty(), &f.k) {
                    let ox = on.clone().expect("a receiver");
                    let at = each.find('f').unwrap_or(0);
                    return Ok(rtc("lendEach", [ox, str(p.clone()), str(if *opt { "?" } else { "" }.to_string()), str(fn_name(&args[at])), str(each)].into_iter().chain(xs).collect()));
                }
                if let (false, ExprKind::Id(n)) = (kinds.is_empty(), &f.k) {
                    return Ok(rtc("lent", [callee, str(n.clone()), str(kinds)].into_iter().chain(xs).collect()));
                }
                if let (false, true) = (kinds.is_empty(), js_by) {
                    return Ok(rtc("lent", [callee, str(fn_name(f)), str(kinds)].into_iter().chain(xs).collect()));
                }
                if let (false, Some(ox), Some(how), ExprKind::Member { o, p, opt }) = (kinds.is_empty(), on, lend_on, &f.k) {
                    let how = format!("{}{how}", if *opt { "?" } else { "" });
                    let to = if let ExprKind::Id(r) = &o.k { format!("{r}.{p}") } else { p.clone() };
                    return Ok(rtc("lentOn", [ox, str(p.clone()), str(how), str(to), str(kinds)].into_iter().chain(xs).collect()));
                }
                call(callee, xs)
            }
            ExprKind::Arr(items) => {
                // N7-2 (2026-12-02, the seventh review): a JavaScript function written into a list or a record the program
                // makes is lent what it is called with, wherever it is called from — unless the literal is handed whole to
                // JavaScript (MO-10f), whose own function it then is
                let lend = !self.whole.contains(&(e.id()));
                let mut xs = vec![];
                for i in items {
                    if lend && !matches!(i.k, ExprKind::Spread(_)) {
                        self.mark_wrap(i, env);
                    }
                    xs.push(match &i.k {
                        ExprKind::Spread(x) => E::Spread(Box::new(self.expr(x, env, &sub)?)),
                        _ => self.expr(i, env, &sub)?,
                    });
                }
                E::Arr(xs)
            }
            ExprKind::Rec(fields) => {
                let lend = !self.whole.contains(&(e.id())); // N7-2, as a list's
                let mut ps = vec![];
                for f in fields {
                    if let (true, crate::ast::Field::Kv { v, .. }) = (lend, f) {
                        self.mark_wrap(v, env);
                    }
                    ps.push(match f {
                        crate::ast::Field::Spread(x) => Prop::Spread(self.expr(x, env, &sub)?),
                        crate::ast::Field::Kv { key, v } => Prop::Kv(Key::Str(key.clone()), self.expr(v, env, &sub)?),
                    });
                }
                E::Obj(ps)
            }
            ExprKind::Fn { params, body, stmts, .. } => {
                let inner = self.params(env, params);
                for p in params.iter().filter(|_| ctx.effect) { self.frames[inner].vars.get_mut(p).expect("a parameter").answer = true; }
                // MO-10i: the parameters a library hands its draft
                if let Some(ds) = self.draft_closures.get(&(e.id())).cloned() {
                    for j in ds {
                        if let Some(p) = params.get(j) {
                            let mut b = val(mg(p));
                            b.draft = true;
                            self.set(inner, p, b);
                        }
                    }
                    self.raw.insert(body.id()); // what the callback gives back is the library's
                }
                let own: Vec<P> = params.iter().map(|p| P::Id(mg(p))).collect();
                let ps = if ctx.is_ref { vec![] } else { own.clone() };
                let f = match stmts {
                    Some(ss) if crate::infer::inferred_action(ss).is_some() => {
                        // AC-1b: an inferred action lowers to Solid's action(); AC-1l: one key per closure made (`__rt.inferred`)
                        let b = self.stmts(ss, inner, &Ctx { imp: true, gen: true, dynamic: ctx.dynamic, effect: ctx.effect, ..Ctx::default() }, false)?;
                        let gen = E::Func(Box::new(Func { name: None, params: vec![], directives: vec![], body: b, is_async: false, generator: true }));
                        rtc("inferred", vec![E::Arrow { params: ps, body: Body::Expr(Box::new(gen)), is_async: false }])
                    }
                    Some(ss) => {
                        let is_async = ss.iter().any(|s| has_await(Node::S(s)));
                        let b = self.stmts(ss, inner, &Ctx { imp: true, is_async, dynamic: ctx.dynamic, effect: ctx.effect, ..Ctx::default() }, false)?;
                        arrow_block(ps, b, is_async)
                    }
                    None => {
                        let b = self.expr(body, inner, &Ctx { imp: ctx.imp, dynamic: ctx.dynamic, effect: ctx.effect, ..Ctx::default() })?;
                        E::Arrow { params: ps, body: Body::Expr(Box::new(b)), is_async: false }
                    }
                };
                // H-10: what a `ref` closure reads is a snapshot, a prop as a source is — it is called while the view is
                // made, where Solid's development build reports a read nothing tracks
                if ctx.is_ref { E::Arrow { params: own, body: Body::Expr(Box::new(rtc("untrack", vec![f]))), is_async: false } } else { f }
            }
            ExprKind::Use(n) => match self.above.iter().rev().find(|(c, _)| c == n) {
                Some((_, Some(up))) => call(id(up.clone()), vec![]),
                _ => rtc("useGet", vec![self.reference(n, env, &Ctx { dynamic: ctx.dynamic, ..Ctx::default() })?, id("__o")]),
            },
            ExprKind::Bin { op, l, r } => {
                // RG-4c: a view asked for is not made
                {
                    if let Some(a) = self.asks(e, env, false)? {
                        return Ok(a);
                    }
                    if op == "&&" {
                        if let Some(a) = self.asks(l, env, true)? {
                            // one that was not given is the nothing it is
                            let (r, l) = (self.expr(r, env, &sub)?, self.expr(l, env, &sub)?);
                            return Ok(E::Cond(Box::new(a), Box::new(r), Box::new(l)));
                        }
                    }
                }
                // MO-10i: an operator that makes a primitive keeps nothing of what it reads
                if !matches!(op.as_str(), "??" | "||" | "&&") {
                    self.raw.insert(l.id());
                    self.raw.insert(r.id());
                }
                let lit = crate::link::primitive_literal(l) || crate::link::primitive_literal(r); // CP-4b step 2: `==` beside one is `===`
                let (l, r) = (self.expr(l, env, &sub)?, self.expr(r, env, &sub)?);
                match op.as_str() {
                    "==" | "!=" if lit => bin(if op == "==" { "===" } else { "!==" }, l, r),
                    "==" => rtc("eq", vec![l, r]),
                    "!=" => not(rtc("eq", vec![l, r])),
                    op => bin(static_op(op), l, r),
                }
            }
            ExprKind::Un { op, e: x } => {
                if let Some(a) = self.asks(e, env, false)? {
                    return Ok(a);
                }
                self.raw.insert(x.id());
                E::Un(static_op(op), Box::new(self.expr(x, env, &sub)?))
            }
            ExprKind::Draft { .. } => return fail("a draft is an equation's whole expression"),
            // R10-3 (2026-12-05): an argument of a call or of `new` (an item of a list is the list's own)
            ExprKind::Spread(x) => E::Spread(Box::new(self.expr(x, env, ctx)?)),
            ExprKind::ServerFn { .. } => undef(),
        })
    }
    fn lang(&self, env: Env, name: &str) -> Option<Lang> {
        language(name, self.lookup(env, name).is_some(), self.set.conformance)
    }
    fn reference(&mut self, name: &str, env: Env, ctx: &Ctx) -> R<E> {
        if ctx.effect && name.len() > 1 && name.starts_with('$') && name[1..].bytes().all(|b| b.is_ascii_digit()) {
            return Ok(E::Index(Box::new(id("$p")), Box::new(E::Num(name[1..].parse::<f64>().unwrap())), false));
        }
        let Some(b) = self.lookup(env, name) else {
            // 10 SV-7a: a built-in is JavaScript's own, by its name
            if builtin(name, false).is_some() {
                return Ok(id(name));
            }
            let own = match language(name, false, self.set.conformance) {
                Some(Lang::Fn) => Some(crate::link::prelude_use(name)),
                Some(Lang::Log) if ctx.imp || ctx.dynamic => Some(crate::link::prelude_use(name)),
                Some(Lang::OnSettled | Lang::OnFlush) if ctx.dynamic => Some(dot(id("__rt"), name)),
                _ => None,
            };
            if ctx.dynamic {
                // a scenario's row names what the program binds, else the language's function
                let mut a = vec![str(name)];
                if let Some(f) = own {
                    a.push(E::Bool(!ctx.imp));
                    a.push(f);
                } else if !ctx.imp {
                    a.push(E::Bool(true));
                }
                return Ok(rtc("dget", a));
            }
            if let Some(f) = own {
                return Ok(f);
            }
            return fail(format!("unbound {name}"));
        };
        if let Some(x) = b.sub {
            let h = self.holder(x).expect("a name stands for an equation of its fn");
            let Decl::Eq { e, .. } = h.get(x) else { unreachable!() };
            return self.expr(e, env, &reactive());
        }
        if let Some((i, apart)) = b.shared {
            return Ok(call(id(if apart { "r$" } else { "n$" }), vec![E::Num(i as f64)]));
        }
        match b.kind {
            Kind::Acc | Kind::Src => Ok(if ctx.imp { rtc("snapshot", vec![id(b.js)]) } else { call(id(b.js), vec![]) }),
            // a component value is the compiled component (MO-11c)
            _ => Ok(id(b.js)),
        }
    }
    /// R-f-4: error class names → a JS array of their values; `undefined`: every failure.
    fn classes(&mut self, names: Option<&[String]>, env: Env) -> R<E> {
        let Some(names) = names else { return Ok(undef()) };
        let mut out = vec![];
        for n in names {
            out.push(match n.as_str() {
                "Error" => id("Error"),
                "Panic" => rt("PANIC"),
                _ => self.reference(n, env, &reactive())?,
            });
        }
        Ok(E::Arr(out))
    }

    // ---- imperative scope
    fn stmts(&mut self, ss: &[Stmt], env0: Env, ctx: &Ctx, return_last: bool) -> R<Vec<S>> {
        let env = self.new_env(Some(env0));
        let sub = Ctx { tail: false, ..ctx.clone() };
        let mut out = vec![];
        // each statement's JavaScript at the place it is written (a source map steps through a body by its statements)
        let mut placed: Option<(usize, u32)> = None;
        for (i, s) in ss.iter().enumerate() {
            if let Some((n0, p)) = placed.take() {
                at(&mut out, n0, p);
            }
            if !s.span.is_none() {
                placed = Some((out.len(), s.span.start));
            }
            // AC-1 / R-f-4: a statement-level `await … catch` is a try around the await
            let c = match &s.k {
                StmtKind::Let { e: c @ Expr { k: ExprKind::Catch { e: inner, .. }, .. }, .. } | StmtKind::Expr(c @ Expr { k: ExprKind::Catch { e: inner, .. }, .. }) if matches!(&inner.k, ExprKind::Await { .. }) => Some(c),
                _ => None,
            };
            if let Some(Expr { k: ExprKind::Catch { e: ce, name: cn, classes, alt }, .. }) = c {
                let v = if let StmtKind::Let { name, .. } = &s.k { Some(mg(name)) } else { None };
                let set = |x: E| match &v {
                    Some(v) => sexpr(E::Assign("=", Box::new(id(v.clone())), Box::new(x))),
                    None => sexpr(x),
                };
                let h = self.new_env(Some(env));
                if let Some(n) = cn {
                    self.set(h, n, val(mg(n)));
                }
                let ev = cn.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                if let Some(v) = &v {
                    out.push(S::Let(v.clone(), None));
                }
                let body = self.expr(ce, env, &sub)?;
                let cls = self.classes(classes.as_deref(), env)?;
                let a = self.expr(alt, h, &sub)?;
                out.push(S::Try {
                    block: vec![set(body)],
                    param: Some(ev.clone()),
                    handler: Some(vec![S::IfThen(not(rtc("isA", vec![id(ev.clone()), cls])), Box::new(S::Throw(id(ev)))), set(a)]),
                    fin: None,
                    // the catch's name has no place of its own: the catch's (`await f() catch (e) => …`, one line as a rule)
                    param_at: cn.as_ref().and(c).filter(|c| !c.span.is_none()).map(|c| c.span.start),
                });
                if let (Some(v), StmtKind::Let { name, .. }) = (&v, &s.k) {
                    self.set(env, name, Bind { answer: true, ..let_val(v.clone()) });
                }
                continue;
            }
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    self.updater_closure(name, s.span.start, e, env);
                    let x = if crate::hints::holds_root(e, &|n| self.lookup(env, n).map(|b| b.sub.is_none() && matches!(b.kind, Kind::Acc | Kind::Src)), ctx.dynamic) || (self.may_hold(e, env, 0) && crate::holds::read_after_change(&ss[i + 1..], name)) { rtc("hold", vec![self.expr(e, env, &sub)?]) } else { self.expr(e, env, &sub)? }; // W-1a: a local that may hold a source's store holds it (re-check 15's F-C)
                    out.push(S::Let(mg(name), Some(x)));
                    let mut b = let_val(mg(name));
                    b.answer = self.answer_of(e, env);
                    b.js_init = self.js_origin(e, env, 0);
                    b.own_init = self.own_container(e, env) && !written_again(&ss[i + 1..], name);
                    self.set(env, name, b);
                }
                StmtKind::Expr(e) => {
                    self.raw.insert(e.id()); // MO-10i: its value is dropped, or is the callback's result
                    let x = self.expr(e, env, &sub)?;
                    out.push(if return_last && i == ss.len() - 1 { S::Return(Some(x)) } else { sexpr(x) });
                }
                StmtKind::Return(e) => {
                    let x = match e {
                        Some(e) => {
                            self.raw.insert(e.id()); // MO-10i: a draft is named only in its own callback, whose result is the library's
                            Some(self.expr(e, env, &sub)?)
                        }
                        None => None,
                    };
                    out.push(S::Return(x));
                }
                StmtKind::Throw(e) => out.push(S::Throw(self.expr(e, env, &sub)?)),
                // W-1c: a local written again
                StmtKind::Write { target, e } if !target.is_ctx() && target.path.is_empty() && self.lookup(env, &target.name).is_some_and(|b| b.let_local) => {
                    self.unset_js_init(env, &target.name);
                    let x = self.expr(e, env, &sub)?;
                    let js = self.lookup(env, &target.name).expect("a local").js;
                    out.push(sexpr(E::Assign("=", Box::new(id(js)), Box::new(x))));
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    let optimistic = matches!(&s.k, StmtKind::Optimistic { .. });
                    let mut keys = vec![];
                    for p in &target.path {
                        keys.push(match p {
                            PathSeg::Name(n) => str(n.clone()),
                            PathSeg::Expr(x) => {
                                self.raw.insert(x.id()); // a key is a primitive
                                self.expr(x, env, &sub)?
                            }
                        });
                    }
                    let has_path = !keys.is_empty();
                    let keys = E::Arr(keys);
                    // MO-10i: a value written to a path of a draft goes straight back to the library
                    if !optimistic && has_path && !target.is_ctx() && self.lookup(env, &target.name).is_some_and(|b| b.draft) {
                        self.raw.insert(e.id());
                    }
                    let v = self.expr(e, env, &sub)?;
                    if ctx.dynamic && !target.is_ctx() && self.lookup(env, &target.name).is_none() {
                        out.push(sexpr(rtc("dset", vec![str(target.name.clone()), keys, v, E::Bool(optimistic)])));
                        continue;
                    }
                    // MO-10i: a library's draft, written along its path
                    if !optimistic && has_path && !target.is_ctx() {
                        if let Some(b) = self.lookup(env, &target.name).filter(|b| b.kind == Kind::Val && b.w.is_none()) {
                            let E::Arr(mut segs) = keys else { unreachable!() };
                            // W-6: `d.n := v => v + 1` applies it. The place is evaluated once, as `x[k] += 1` is: the object
                            // up to the last key, then that key, then the old value read from them and the new one written
                            // there (`d.items[next()] := v => v + 1` calls `next` once)
                            let updater = matches!(&e.k, ExprKind::Fn { params, stmts: None, .. } if params.len() == 1);
                            if updater {
                                let last = segs.pop().unwrap();
                                let obj = segs.into_iter().fold(id(b.js), |o, k| E::Index(Box::new(o), Box::new(k), false));
                                let place = E::Index(Box::new(id("__o$d")), Box::new(id("__k$d")), false);
                                out.push(S::Block(vec![
                                    S::Const(Pat::Id("__o$d".into()), obj),
                                    S::Const(Pat::Id("__k$d".into()), last),
                                    sexpr(E::Assign("=", Box::new(place.clone()), Box::new(E::Call(Box::new(v), vec![place])))),
                                ]));
                                continue;
                            }
                            let lhs = segs.into_iter().fold(id(b.js), |o, k| E::Index(Box::new(o), Box::new(k), false));
                            out.push(sexpr(E::Assign("=", Box::new(lhs), Box::new(v))));
                            continue;
                        }
                    }
                    let w = if target.is_ctx() {
                        let c = self.reference(&target.name, env, &Ctx { dynamic: ctx.dynamic, ..Ctx::default() })?;
                        dot(rtc("use", vec![c, id("__o")]), "w")
                    } else {
                        match self.lookup(env, &target.name).and_then(|b| b.w) {
                            Some(w) => id(w),
                            None => return fail(format!("W-1: {} is not a source", target.name)),
                        }
                    };
                    out.push(sexpr(if optimistic {
                        call(dot(w, "guess"), if has_path { vec![v, keys] } else { vec![v] })
                    } else if has_path {
                        let fixed = ctx.gen && target.path.iter().all(|p| matches!(p, PathSeg::Name(_))); // AC-1l: keys written out, a place every run writes
                        call(dot(w, "path"), if fixed { vec![keys, v, E::Bool(true)] } else { vec![keys, v] })
                    } else if !ctx.gen && ctx.effect && !target.is_ctx() && self.answer_of(e, env) {
                        rtc("over", vec![w, v, id("$p")]) // AC-1l: in a callback an effect's apply hands out, the later run's answer stands
                    } else {
                        call(dot(w, "set"), vec![v])
                    }));
                }
                StmtKind::Refresh(n) | StmtKind::Affects(n) => {
                    let get = match self.lookup(env, n) {
                        Some(b) => id(b.js),
                        None => dot(rtc("lookup", vec![str(n.clone())]), "get"),
                    };
                    out.push(sexpr(if matches!(&s.k, StmtKind::Refresh(_)) { rtc("refresh", vec![str(n.clone()), get]) } else { rtc("affects", vec![get]) }));
                }
                StmtKind::Action(body) => {
                    let b = self.stmts(body, env, &Ctx { imp: true, gen: true, dynamic: ctx.dynamic, ..Ctx::default() }, false)?;
                    let gen = E::Func(Box::new(Func { name: None, params: vec![], directives: vec![], body: b, is_async: false, generator: true }));
                    out.push(sexpr(call(rtc("action", vec![gen]), vec![])));
                }
                StmtKind::Sif { c, t, f } => {
                    self.raw.insert(c.id());
                    let c = self.expr(c, env, &sub)?;
                    let t = self.stmts(t, env, ctx, false)?;
                    let f = self.stmts(f, env, ctx, false)?;
                    out.push(S::If(c, t, Some(f)));
                }
                // 07 §5: a loop of imperative scope; its variable is a constant of each turn
                StmtKind::For { name, e, body } => {
                    // MO-10i: a turn of a loop over a path of a draft is a place of that draft
                    let place = self.draft_place(e, env);
                    if place {
                        self.raw.insert(e.id());
                    }
                    let x = self.expr(e, env, &sub)?;
                    let inner = self.new_env(Some(env));
                    let mut b = val(mg(name));
                    b.draft = place;
                    self.set(inner, name, b);
                    let b = self.stmts(body, inner, ctx, false)?;
                    // the loop visits what `e` holds when it starts (07 §5): a turn that adds to the list it loops over
                    // does not lengthen the loop
                    out.push(S::ForOf(mg(name), E::Arr(vec![E::Spread(Box::new(x))]), b));
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin, catch_at } => {
                    let block = self.stmts(body, env, ctx, false)?;
                    let (param, handler) = match handler {
                        Some(hs) => {
                            let h = self.new_env(Some(env));
                            if let Some(n) = catch_name {
                                self.set(h, n, val(mg(n)));
                            }
                            let v = catch_name.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                            let mut hb = vec![];
                            if let Some(cc) = catch_classes {
                                // R-f-6: a typed catch rethrows other classes
                                let cls = self.classes(Some(cc), env)?;
                                let rethrow = S::IfThen(not(rtc("isA", vec![id(v.clone()), cls])), Box::new(S::Throw(id(v.clone()))));
                                // where the catch names the classes
                                hb.push(if *catch_at > 0 { S::At(*catch_at, Box::new(rethrow)) } else { rethrow });
                            }
                            hb.append(&mut self.stmts(hs, h, ctx, false)?);
                            (Some(v), Some(hb))
                        }
                        None => (None, None),
                    };
                    let fin = match fin {
                        Some(f) => Some(self.stmts(f, env, ctx, false)?),
                        None => None,
                    };
                    out.push(S::Try { block, param, handler, fin, param_at: (*catch_at > 0).then_some(*catch_at) });
                }
            }
        }
        if let Some((n0, p)) = placed {
            at(&mut out, n0, p);
        }
        Ok(out)
    }

    // ---- views: JSX, which Solid's compiler lowers for the DOM, the server and the test renderer
    /// A view: a fragment of children. Text is a string child; `{e}` is `{__rt.show(e)}` (a value is formatted, a view is
    /// inserted); control flow is Solid's components. What is a hole, a scope or a memo is the compiler's to decide. An empty
    /// view is `<></>`, as any other (it was `null` while Solid's universal renderer lost an empty array's slot, DV-13: fixed
    /// in solidjs/solid#4276, 2026-10-26).
    fn markup(&mut self, ms: &[Markup], env: Env) -> R<E> {
        Ok(E::Jsx(Box::new(Jsx::Frag(self.kids(ms, env)?, None))))
    }
    /// MO-11k: a render prop, an arrow over the view, its parameters bound as values.
    /// RG-4c: to an .rx component (`one`), a function of one parameter: where plain content is taken as well, it is told from a
    /// thunk by it.
    fn view_fn(&mut self, params: &[String], decls: &[Decl], body: &[Markup], env: Env, one: bool) -> R<E> {
        let inner = self.new_env(Some(env));
        for p in params {
            self.set(inner, p, val(mg(p)));
        }
        let pre = self.owned(decls, body, inner, false)?;
        let ps: Vec<P> = params.iter().map(|p| P::Id(mg(p))).collect();
        Ok(arrow_block(if one && ps.is_empty() { vec![P::Id("__s".into())] } else { ps }, pre, false))
    }
    fn kids<'m>(&mut self, ms: impl IntoIterator<Item = &'m Markup>, env: Env) -> R<Vec<Child>> {
        let mut out = vec![];
        for m in ms {
            match &m.kind {
                // 07 §4: a fragment among children is its children (Solid's DOM compiler takes no fragment inside an element,
                // and an empty one is nothing — it was the text `null`, solidjs/reactivescript#98)
                MarkupKind::El { tag, children, .. } if tag.is_empty() => out.extend(self.kids(children, env)?),
                _ => out.extend(self.child(m, env)?),
            }
        }
        Ok(out)
    }
    /// A region's body as a child: its declarations, then its view (a function body, so it is owned where it is called).
    /// An equation a guess sits over (AC-3): not deferred, not a draft, not a wrapped server fn.
    fn guessed_eq(&self, name: &str, e: &Expr, deferred: bool) -> bool {
        self.u.optimistic.contains(name) && !deferred && !matches!(&e.k, ExprKind::Draft { .. }) && unwrap_server(e).is_none()
    }
    fn region_fn(&mut self, decls: &[Decl], view: &[Markup], env: Env, param: Option<String>, narrow: Option<(String, Bind)>, bind_name: Option<(String, Option<u32>)>) -> R<E> {
        let inner = self.new_env(Some(env));
        let mut pre = vec![];
        if let Some((n, b)) = narrow {
            pre.push(konst(b.js.clone(), id("__item")));
            self.set(inner, &n, b);
        }
        if let Some((n, at)) = bind_name {
            self.set(inner, &n, val(mg(&n)));
            if self.dev.is_some() {
                // DEV-8b: in a development build, a `for`'s row is marked with its item (at the `for`'s line)
                let mark = sexpr(rtc("row", vec![id(mg(&n))]));
                pre.push(match at {
                    Some(l) => S::At(l, Box::new(mark)),
                    None => mark,
                });
            }
        }
        pre.append(&mut self.owned(decls, view, inner, false)?);
        Ok(arrow_block(param.into_iter().map(P::Id).collect(), pre, false))
    }
    /// RG-7a: what a region provides is for what is in it, so it has an owner of its own: in Solid's production build a
    /// component has none, and a branch's is its condition's, made again and again under what the last one provided.
    fn owned(&mut self, decls: &[Decl], view: &[Markup], env: Env, root: bool) -> R<Vec<S>> {
        let body = self.block(decls, view, env, None, root)?;
        Ok(if decls.iter().any(|x| matches!(x, Decl::Provide { .. })) { vec![S::Return(Some(rtc("inst", vec![arrow_block(vec![], body, false)])))] } else { body })
    }
    fn region(&mut self, decls: &[Decl], view: &[Markup], env: Env) -> R<Child> {
        let f = self.region_fn(decls, view, env, None, None, None)?;
        Ok(Child::Expr(call(f, vec![])))
    }
    /// RG-4c: the view a tag shows, `<props.f … />` in a component that does: the props, the field.
    /// RG-4c: the context a tag shows the view of, `<use.item … />`.
    fn used_view(&self, tag: &str, env: Env) -> Option<String> {
        let u = crate::modules::used_in(tag)?;
        self.lookup(env, u).filter(|b| b.view_ctx).map(|_| u.to_string())
    }
    fn shown_from(&self, tag: &str, env: Env) -> Option<(E, bool)> {
        let (n, f) = shown_in(tag)?;
        let b = self.lookup(env, n)?;
        let mixed = b.shows.iter().find(|x| x.0 == f)?.1;
        Some((dot(id(b.js), f), mixed))
    }
    /// R-11a: whether a reader's expression reads ahead where it stands: a probe (`latest`, `pending?`) outside a closure and
    /// `peek`, or a read of an equation or a source with a question that does, or a call of a fn whose body does (as
    /// ref/compile/emit.ts `readsAhead`)
    /// The declaration `id` names: the set's, or in a copy the lowering made.
    fn holder(&self, id: NodeId) -> Option<Held<'p>> {
        if let Some(d) = self.decl_index.get(&id) {
            return Some(Held::Set(d));
        }
        self.made.iter().find(|m| crate::ast::decl_in(m, id).is_some()).cloned().map(Held::Made)
    }
    fn reads_ahead(&self, n: Node, env: Env, seen: &mut IdSet) -> bool {
        match n {
            Node::E(Expr { k: ExprKind::Latest(_) | ExprKind::Pending(_), .. }) => true,
            Node::E(Expr { k: ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_), .. }) => false,
            Node::E(Expr { k: ExprKind::Id(name), .. }) => {
                let Some(b) = self.lookup(env, name) else { return false };
                if let Some((x, at)) = b.of {
                    let Some(h) = self.holder(x) else { return false };
                    let (Decl::Eq { e, .. } | Decl::Source { init: e, .. }) = h.get(x) else { return false };
                    if !seen.insert(e.id()) {
                        return false;
                    }
                    return self.reads_ahead(Node::E(e), at, seen);
                }
                if b.kind == Kind::Fn {
                    if let Some(x) = b.f.as_ref().and_then(|f| f.decl) {
                        let Some(h) = self.holder(x) else { return false };
                        let d = h.get(x);
                        if !seen.insert(x) {
                            return false;
                        }
                        if let Decl::Fn { decls, tail, .. } = d {
                            return decls.iter().filter_map(|d| if let Decl::Eq { e, .. } = d { Some(e) } else { None }).chain(std::iter::once(tail)).any(|e| self.reads_ahead(Node::E(e), env, seen));
                        }
                    }
                }
                false
            }
            _ => children(n, true).into_iter().any(|c| self.reads_ahead(c, env, seen)),
        }
    }
    fn attr(&mut self, name: &str, e: &Expr, env: Env) -> R<(String, AttrValue)> {
        let x = self.expr(e, env, &Ctx { imp: is_handler(name), is_ref: name == "ref", ..Ctx::default() })?;
        Ok((name.to_string(), AttrValue::Expr(x)))
    }
    fn child(&mut self, m: &Markup, env: Env) -> R<Option<Child>> {
        let re = reactive();
        let line = self.at_of(m);
        let el = |name: JsxName, attrs, children, self_closing| Child::Jsx(Jsx::El { name, attrs, children, self_closing, at: line });
        Ok(Some(match &m.kind {
            MarkupKind::Text(s) => Child::Expr(str(s.clone())),
            // CSS-4: removed; the stylesheet is the module's
            MarkupKind::Style(_) => return Ok(None),
            // a component's children are a view whoever gave them: `{props.children}` is inserted as it is, where another
            // value is formatted (a JS library hands a component its text as an array of strings)
            MarkupKind::Read(e) => {
                // RG-4c: a view that was not given shows nothing
                let f = match self.given(e, env) {
                    Some(Given::Children { .. }) => "kids",
                    Some(g) if g.held() => "opt",
                    // a context that holds a view, shown: one that was not given shows nothing
                    _ if matches!(&e.k, ExprKind::Use(n) if self.lookup(env, n).is_some_and(|b| b.view_ctx)) => "opt",
                    _ => "show",
                };
                let shown = rtc(f, vec![self.expr(e, env, &re)?]);
                Child::Expr(match line {
                    Some(a) => E::At(a, Box::new(shown)),
                    None => shown,
                })
            }
            // `kids` takes a fragment's children in its place; alone, it is one
            MarkupKind::El { tag, children, .. } if tag.is_empty() => Child::Jsx(Jsx::Frag(self.kids(children, env)?, line)),
            // RG-4c: the view the component was given, applied (plain content, as it is)
            MarkupKind::El { tag, attrs, .. } if self.shown_from(tag, env).is_some() || self.used_view(tag, env).is_some() => {
                // `<use.item … />`: the view a context holds
                let (view, mixed) = match self.used_view(tag, env) {
                    Some(u) => (rtc("useGet", vec![self.reference(&u, env, &reactive())?, id("__o")]), false),
                    None => self.shown_from(tag, env).unwrap(),
                };
                let mut xs = vec![];
                for a in attrs {
                    xs.push(self.attr(&a.name, &a.e, env)?);
                }
                let applied = E::Jsx(Box::new(Jsx::El { name: JsxName::Ident("V$view".into()), attrs: xs, children: vec![], self_closing: true, at: line }));
                let mut args = vec![view, arrow(&["V$view"], applied)];
                if mixed {
                    args.push(E::Bool(true));
                }
                let shown = rtc("view", args);
                Child::Expr(match line {
                    Some(a) => E::At(a, Box::new(shown)),
                    None => shown,
                })
            }
            MarkupKind::El { tag, attrs, children } if tag.as_bytes()[0].is_ascii_uppercase() => {
                // MO-11q: `<Dialog.Root>`, a member of a declared JS object
                let member = match tag.split_once('.') {
                    Some((h, m)) if self.lookup(env, tag).is_none() => self.lookup(env, h).map(|hb| (hb.js.clone(), m.to_string())),
                    _ => None,
                };
                let b = match &member {
                    Some(_) => None,
                    None => Some(self.lookup(env, tag).filter(|b| b.kind == Kind::Comp)),
                };
                if let Some(None) = b {
                    return fail(format!("unknown component {tag}"));
                }
                let plain = matches!(&b, Some(Some(b)) if b.plain);
                let kids_value = matches!(&b, Some(Some(b)) if b.kids_value);
                let (name, shape) = match (&member, b.flatten()) {
                    (Some((o, m)), _) => (JsxName::Member(o.clone(), m.clone()), Some(FShape::Comp)),
                    (None, Some(b)) if b.shape == Some(FShape::Comp) => (JsxName::Ident(b.js), b.shape),
                    (None, Some(b)) => (JsxName::Ident(self.sited(m, b.js)), b.shape), // DEV-8a: an .rx component, made at its site
                    (None, None) => unreachable!(),
                };
                let mut xs = vec![];
                if shape == Some(FShape::Comp) {
                    // MO-10f: a JS component's props are handed to JavaScript
                    for a in attrs {
                        self.to_js(&a.e);
                    }
                } else {
                    // N6-2: a JavaScript function a `.rx` component is given is lent what it calls it with
                    for a in attrs {
                        if a.name != "..." {
                            self.mark_wrap(&a.e, env);
                        }
                    }
                }
                for a in attrs {
                    // MO-11t: a component given by name to a prop typed `View` is applied there, with no arguments: the
                    // element, made where the library reads the prop (JSX's `fallback={<Empty />}`, a getter)
                    if let Some(n) = self.views.given(tag, &a.name, &a.e) {
                        let applied = Markup::new(MarkupKind::El { tag: n.to_string(), attrs: vec![], children: vec![] }, m.span);
                        if let Some(Child::Jsx(j)) = self.child(&applied, env)? {
                            xs.push((a.name.clone(), AttrValue::Expr(rtc("slot", vec![thunk(E::Jsx(Box::new(j)))]))));
                        }
                        continue;
                    }
                    xs.push(self.attr(&a.name, &a.e, env)?);
                }
                // MO-11k: named render props are attributes
                for c in children {
                    if let MarkupKind::Mview { prop: Some(p), params, decls, body } = &c.kind {
                        let f = self.view_fn(params, decls, body, env, shape != Some(FShape::Comp))?;
                        xs.push((p.clone(), AttrValue::Expr(f)));
                    }
                }
                let rest: Vec<&Markup> = children.iter().filter(|c| !matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                if rest.is_empty() {
                    // MO-11: a JS component gets JSX's own `<X />`, with no children prop
                    return Ok(Some(el(name, xs, vec![], true)));
                }
                if shape != Some(FShape::Comp) {
                    // RG-4c: a view; what is given as plain content where a view is taken is one that asks nothing
                    let f = match &rest[..] {
                        [Markup { kind: MarkupKind::Mview { params, decls, body, .. }, .. }] => Some(self.view_fn(params, decls, body, env, true)?),
                        _ if plain => Some(self.view_fn(&[], &[], children, env, true)?),
                        _ => None,
                    };
                    if let Some(f) = f {
                        return Ok(Some(el(name, xs, vec![Child::Expr(f)], false)));
                    }
                }
                // RG-4c: content is a block of the caller's names, made and owned where it is shown. One `{e}` that asks
                // nothing of its place (no `use`, no `await`) is given as the value it is: a function prop is one
                let lone = matches!(&rest[..], [Markup { kind: MarkupKind::Read(e), .. }] if matches!(e.k, ExprKind::Fn { .. }) || !placed(e));
                let blank = rest.iter().all(|c| matches!(&c.kind, MarkupKind::Text(t) if t.trim().is_empty()));
                if !lone && !blank {
                    let f = self.region_fn(&[], children, env, None, None, None)?; // a named view among them is an attribute: no child
                    return Ok(Some(el(name, xs, vec![Child::Expr(rtc("slot", vec![f]))], false))); // asked whether it was given, it is not made
                }
                let mut kids = vec![];
                match &rest[..] {
                    // children that are a value: the value
                    [Markup { kind: MarkupKind::Read(e), .. }] if kids_value => kids.push(Child::Expr(self.expr(e, env, &reactive())?)),
                    _ => {
                        kids = self.kids(rest.iter().copied(), env)?;
                    }
                }
                el(name, xs, kids, false)
            }
            MarkupKind::El { tag, attrs, children } => {
                let mut xs = vec![];
                // R-11a: an attribute that reads ahead is a reader of its own — one render effect, made by the element's `ref`
                // (`__rt.own`); where it was written, the server's value (`__rt.served`). Solid's compiler computes the others
                // of the template in one effect
                let apart: Vec<bool> = attrs.iter().map(|a| a.name != "..." && !is_handler(&a.name) && self.reads_ahead(Node::E(&a.e), env, &mut IdSet::default())).collect();
                let mut own = vec![];
                let mut user_ref = None;
                for (i, a) in attrs.iter().enumerate() {
                    if apart[i] {
                        let v = match (&self.style_hash, a.name.as_str()) {
                            (Some(h), "class") => {
                                let h = h.clone();
                                rtc("scopedClass", vec![self.expr(&a.e, env, &re)?, str(h)])
                            }
                            _ => self.expr(&a.e, env, &re)?,
                        };
                        own.push(E::Arr(vec![str(a.name.clone()), thunk(v.clone())]));
                        xs.push((a.name.clone(), AttrValue::Expr(rtc("served", vec![thunk(v)]))));
                        continue;
                    }
                    if a.name == "ref" && apart.iter().any(|x| *x) {
                        user_ref = Some(self.expr(&a.e, env, &Ctx { imp: true, is_ref: true, ..Ctx::default() })?);
                        continue;
                    }
                    xs.push(match (&self.style_hash, a.name.as_str(), &a.e.k) {
                        (Some(h), "class", ExprKind::Lit(Lit::Str(v))) => ("class".to_string(), AttrValue::Expr(str(format!("{v} {h}")))),
                        (Some(h), "class", _) => {
                            let h = h.clone();
                            ("class".to_string(), AttrValue::Expr(rtc("scopedClass", vec![self.expr(&a.e, env, &re)?, str(h)])))
                        }
                        _ => self.attr(&a.name, &a.e, env)?,
                    });
                }
                if !own.is_empty() {
                    let mut args = vec![user_ref.unwrap_or_else(|| id("undefined"))];
                    args.extend(own);
                    xs.push(("ref".into(), AttrValue::Expr(rtc("own", args))));
                }
                // CSS-2: every HTML element of the view
                if let Some(h) = &self.style_hash {
                    if !attrs.iter().any(|a| a.name == "class") {
                        xs.push(("class".into(), AttrValue::Str(h.clone())));
                    }
                }
                if VOID_TAGS.contains(&tag.as_str()) {
                    el(JsxName::Ident(tag.clone()), xs, vec![], true)
                } else {
                    el(JsxName::Ident(tag.clone()), xs, self.kids(children, env)?, false)
                }
            }
            MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                let whether = self.asks(c, env, true)?; // RG-4c: a view asked for is not its answer
                let narrowed = if let (ExprKind::Id(n), None) = (&c.k, &whether) { self.lookup(env, n).filter(|b| matches!(b.kind, Kind::Acc | Kind::Src)).map(|b| (n.clone(), b)) } else { None };
                let narrow = narrowed.map(|(n, b)| {
                    let mut nb = bind(Kind::Acc, format!("n${n}"));
                    nb.w = b.w;
                    nb.given = b.given;
                    (n, nb)
                });
                let tf = self.region_fn(t_decls, t, env, Some("__item".into()), narrow, None)?;
                // RG-4c: a view left out is whatever the caller writes for nothing (`children: []`)
                let asked = match &c.k {
                    ExprKind::Member { o, p, .. } => match &o.k {
                        ExprKind::Id(n) => self.shown_from(&format!("{n}.{p}"), env),
                        _ => None,
                    },
                    _ => None,
                };
                let when = match asked {
                    Some((view, _)) => bin("===", E::Un("typeof", Box::new(view)), str("function")),
                    None => match whether {
                        Some(a) => a,
                        None => self.expr(c, env, &re)?,
                    },
                };
                let fb = self.region_fn(f_decls, f, env, None, None, None)?;
                el(JsxName::Ident("Show".into()), vec![("when".into(), AttrValue::Expr(when)), ("fallback".into(), AttrValue::Expr(call(fb, vec![])))], vec![Child::Expr(tf)], false)
            }
            MarkupKind::Mview { prop: Some(_), .. } => return Ok(None), // an attribute of the component it is given to
            MarkupKind::Mview { params, decls, body, .. } => Child::Expr(self.view_fn(params, decls, body, env, false)?),
            MarkupKind::Mfor { name, index, xs, decls, body } => {
                // RG-2b: the row's index is Solid's index accessor, read as an equation is
                let at = match index {
                    Some(i) => {
                        let e2 = self.new_env(Some(env));
                        self.set(e2, i, bind(Kind::Acc, mg(i)));
                        e2
                    }
                    None => env,
                };
                let mut b = self.region_fn(decls, body, at, Some(mg(name)), None, Some((name.clone(), line)))?;
                if let (Some(i), E::Arrow { params, .. }) = (index, &mut b) {
                    params.push(P::Id(mg(i)));
                }
                let each = self.expr(xs, env, &re)?;
                el(JsxName::Ident("For".into()), vec![("each".into(), AttrValue::Expr(each))], vec![Child::Expr(b)], false)
            }
            MarkupKind::Loading { on, fallback, decls, body } => {
                let mut xs = vec![];
                if let Some(o) = on {
                    xs.push(("on".to_string(), AttrValue::Expr(self.expr(o, env, &re)?)));
                }
                let fb = self.markup(fallback, env)?;
                xs.push(("fallback".into(), AttrValue::Expr(fb)));
                let r = self.region(decls, body, env)?;
                el(JsxName::Ident("Loading".into()), xs, vec![r], false)
            }
            // RG-8: Solid's Portal (the web's, or the test renderer's)
            MarkupKind::Portal { to, decls, body } => {
                let mut xs = vec![];
                if let Some(t) = to {
                    xs.push(("mount".to_string(), AttrValue::Expr(self.expr(t, env, &re)?)));
                }
                let r = self.region(decls, body, env)?;
                el(rt_tag("Portal"), xs, vec![r], false)
            }
            MarkupKind::Errored { fallback, decls, body, err_name, classes } => {
                let fb_env = self.new_env(Some(env));
                if let Some(n) = err_name {
                    self.set(fb_env, n, bind(Kind::Acc, mg(n)));
                }
                let fm = self.markup(fallback, fb_env)?;
                let p = err_name.as_ref().map(|n| mg(n)).unwrap_or("__err".into());
                let fallback = ("fallback".to_string(), AttrValue::Expr(arrow(&[&p], fm)));
                let b = self.region(decls, body, env)?;
                // R-f-4: a typed boundary passes other classes up
                match classes {
                    Some(cs) => {
                        let cls = self.classes(Some(cs), env)?;
                        el(rt_tag("TypedErrored"), vec![("classes".into(), AttrValue::Expr(cls)), fallback], vec![b], false)
                    }
                    None => el(JsxName::Ident("Errored".into()), vec![fallback], vec![b], false),
                }
            }
        }))
    }
}

fn static_op(op: &str) -> &'static str {
    const OPS: &[&str] = &["+", "-", "*", "/", "%", "**", "<", ">", "<=", ">=", "===", "!==", "&&", "||", "??", "!", "typeof", "in", "instanceof", "==", "!=", "&", "|", "^", "<<", ">>", ">>>", "~", "void", ","];
    OPS.iter().find(|o| **o == op).copied().unwrap_or_else(|| panic!("operator {op}"))
}

/// The reference drops every line `return null;` of an instantiating fn's body (its block's empty view).
/// `to` as an import specifier from the module at `from` (both paths as the loader keyed them)
fn relative(from: &str, to: &str) -> String {
    let (f, t): (Vec<&str>, Vec<&str>) = (from.split('/').collect(), to.split('/').collect());
    let dir = &f[..f.len() - 1];
    let common = dir.iter().zip(&t).take_while(|(a, b)| a == b).count();
    let up = dir.len() - common;
    let rest = t[common..].join("/");
    if up == 0 { format!("./{rest}") } else { format!("{}{rest}", "../".repeat(up)) }
}

/// The statements `out[from..]` lower the declaration written at `.rx` offset `at` (the program's layout keeps it, CP-1c).
fn at(out: &mut [S], from: usize, at: u32) {
    for s in &mut out[from..] {
        *s = S::At(at, Box::new(std::mem::replace(s, S::Block(vec![]))));
    }
}

/// `x`, lowered from what is written at `sp` (for the source map), when it was written.
fn at_e(sp: Span, x: E) -> E {
    if sp.is_none() { x } else { E::At(sp.start, Box::new(x)) }
}
/// `s`, lowered from what is written at `sp`, when it was written.
fn at_s(sp: Span, s: S) -> S {
    if sp.is_none() { s } else { S::At(sp.start, Box::new(s)) }
}

fn strip_return_null(ss: &mut Vec<S>) {
    fn bare(s: &S) -> &S {
        if let S::At(_, inner) = s { bare(inner) } else { s }
    }
    ss.retain(|s| !matches!(bare(s), S::Return(Some(e)) if matches!(e.bare(), E::Null)));
    for s in ss.iter_mut() {
        let mut s = s;
        while let S::At(_, inner) = s {
            s = inner;
        }
        if let S::Func(f) = s {
            strip_return_null(&mut f.body);
        }
    }
}

// ---------------------------------------------------------------- CP-1b: the views through Solid's compiler

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Target {
    Universal,
    Dom,
    Ssr,
}

pub struct Lowered {
    pub code: String,
    /// a source map from `code` onto the module's `.rx` text, when one was asked for
    pub map: Option<String>,
}

/// Each module's JSX → JavaScript for `target` (`ref/compile/jsx.ts`): dom and ssr with hydration; universal over the
/// renderer `module_name`. With `rx` (the module's `.rx` path and text), the output carries a source map onto it. CP-1c:
/// Solid's positions are the program's layout; each maps to the `.rx` place it was lowered from (`oxc::Build::places`): a
/// statement's, an expression's, an element's and its tag's, an import's — its line and its column (UTF-16 code units, as
/// a browser counts them) computed from the offset there (rsvelte P4). An error's `(line:column)` is reported as its `.rx`
/// line (`rx_lines`, the module's, `Compiled::lines`).
/// `hydratable`: dom only, false for a client-only build (08 CN-3d); a hydrating one's `main` gets `link::hydrates` (CP-4b)
pub fn lower_view(module: &[S], filename: &str, target: Target, hydratable: bool, module_name: &str, rx: Option<(&str, &str)>, rx_lines: &crate::ast::LineIndex) -> Result<Lowered, String> {
    use solidjs_compiler::{compile_program, CompileOptions, Generate};
    let alloc = oxc_allocator::Allocator::default();
    let build = crate::oxc::Build::new(&alloc);
    let program = build.program(module);
    let places = build.places();
    let src = program.source_text;
    let options = CompileOptions {
        filename: Some(filename.strip_suffix(".mjs").map(|s| format!("{s}.jsx")).unwrap_or(filename.to_string())),
        generate: match target {
            Target::Universal => Generate::Universal,
            Target::Dom => Generate::Dom,
            Target::Ssr => Generate::Ssr,
        },
        hydratable: target == Target::Ssr || (target == Target::Dom && hydratable),
        module_name: module_name.to_string(),
        source_map: rx.is_some(),
        ..CompileOptions::default()
    };
    let line_of = |pos: u32| places.get(pos as usize).copied().flatten().map(|at| rx_lines.line(at) as u32);
    let out = compile_program(&alloc, program, src, &options).map_err(|e| {
        // the blank layout is one line: a position is `(1:offset+1)`
        let re = regex::Regex::new(r"\(1:(\d+)\)").unwrap();
        re.replace_all(e.message(), |c: &regex::Captures| match c[1].parse::<u32>().ok().and_then(|n| line_of(n.saturating_sub(1))) {
            Some(l) => format!("({}:{l})", rx.map(|r| r.0).unwrap_or(filename)),
            None => c[0].to_string(),
        })
        .into_owned()
    })?;
    let map = match (rx, out.source_map) {
        (Some((path, text)), Some(json)) => {
            let layout = oxc_sourcemap::SourceMap::from_json_string(&json).map_err(|e| format!("source map: {e:?}"))?;
            let at_text = crate::spans::Lines::new(text);
            let mut b = oxc_sourcemap::SourceMapBuilder::default();
            b.set_file(filename);
            let id = b.add_source_and_content(path, text);
            let mut last = None;
            for t in layout.get_tokens() {
                let Some(at) = t.get_source_id().and_then(|_| places.get(t.get_src_col() as usize).copied().flatten()) else { continue };
                let (l, c) = at_text.line_col(at as usize);
                let here = (t.get_dst_line(), l, c);
                if last == Some(here) {
                    continue; // the same .rx place, further along the same output line
                }
                last = Some(here);
                b.add_token(t.get_dst_line(), t.get_dst_col(), l as u32 - 1, c as u32, Some(id), None);
            }
            Some(b.into_sourcemap().to_json_string())
        }
        _ => None,
    };
    Ok(Lowered { code: if target == Target::Dom && hydratable && (out.code.starts_with("export default function main(") || out.code.contains("\nexport default function main(")) { out.code + &crate::link::hydrates(module_name) } else { out.code }, map })
}

/// MO-11f, MO-11j: an equation bound from a declared factory's call is a component (`Router = createRouter(…)`).
fn made_component(p: &Program, name: &str, declarations: &indexmap::IndexMap<String, Vec<crate::parse::JsDecl>>) -> bool {
    made_component_in(&p.decls, name, declarations)
}
pub(crate) fn made_component_in(decls: &[Decl], name: &str, declarations: &indexmap::IndexMap<String, Vec<crate::parse::JsDecl>>) -> bool {
    let Some(Decl::Eq { e, .. }) = decls.iter().find(|x| matches!(x, Decl::Eq { name: n, .. } if n == name)) else { return false };
    let ExprKind::Call { f, .. } = &e.k else { return false };
    let ExprKind::Id(g) = &f.k else { return false };
    for i in decls {
        if let Decl::Import { names, declared: Some(dp), .. } = i {
            if let Some(n) = names.iter().find(|x| &x.alias == g) {
                return declarations.get(dp).is_some_and(|ds| ds.iter().any(|x| matches!(x, crate::parse::JsDecl::Fn { name, shape: crate::parse::Shape::Comp, .. } if *name == n.name)));
            }
        }
    }
    false
}

/// Whether an expression asks something of the place it is evaluated at: a `use`, an `await` (not in a closure, which is a value).
fn placed(e: &Expr) -> bool {
    any_node(Node::E(e), &|n| matches!(n, Node::E(Expr { k: ExprKind::Use(_) | ExprKind::Await { .. }, .. })))
}
