//! The code generator (spec/11 CP-1a, a port of `ref/compile/emit.ts`): a checked program → one JavaScript module per `.rx`
//! module (MO-1), the reactive lowering as `__rt` calls (CP-4b), the views as JSX, which Solid's compiler then lowers for the
//! target (`lower_views`, CP-1b). Lexical scopes become JS scopes: every region is a JS function, every declaration a
//! `const`. Names are mangled (`v$x` the value or accessor, `w$x` a source's writer, `p$x` a companion `pre` memo). The
//! module is a tree (`js.rs`), never text (CP-3).

use crate::ast::{Decl, Expr, ExprKind, Field, Lit, Markup, MarkupKind, PathSeg, Program, Side, Stmt, StmtKind};
use crate::visit::{children, first_refused, free_names, free_names_stmts, Node, Sub};
use crate::awaits::{inner_catches, is_handler, non_tail_awaits, view_readers};
use crate::reads::instantiates;
use crate::check::Checked;
use crate::ast::PROMISE_ALL;
use crate::reads::{builtin, free_names_decls, strip_pre, unwrap_server};
use crate::value::Setup;
use crate::js::*;
use crate::locals::first;
use crate::modules::ModuleSet;
use crate::declare::JsDecl;
use crate::ty::{Part, Shape as FShape};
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
#[derive(Clone)]
struct FnRef {
    refs: Vec<bool>,
    rest: bool,
    decl: Option<*const Decl>,
    /// MO-10h: the parameters that take a Solid signal of the value passed
    sigs: Vec<bool>,
}
#[derive(Clone)]
struct Bind {
    kind: Kind,
    // RG-4c: a host's children (including mixed text arrays) are JSX,
    // even when they would also be valid ordinary data.
    props: bool,
    view: bool,
    js: String,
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
    /// MO-10i (2026-11-22): a JS module's name — a draft it is called with is lent, not given; and the parameters its
    /// declaration marks `draft`, which are given the draft itself
    js_fn: bool,
    cleanup: bool,
    target: Option<(String, std::rc::Rc<std::cell::Cell<bool>>)>,
    draft_args: Vec<usize>,
    /// AC-4: a call of it says what it asks: wherever it is read, or where its answer is awaited
    asks: Option<Asks>,
}
#[derive(Clone, Copy, PartialEq)]
enum Asks { Always, Asked }
fn bind(kind: Kind, js: impl Into<String>) -> Bind {
    Bind { kind, props: false, view: false, js: js.into(), w: None, f: None, prev: None, client: false, shape: None, inst: None, draft: false, drafts: vec![], part_drafts: vec![], js_fn: false, cleanup: false, target: None, draft_args: vec![], asks: None }
}
fn val(js: impl Into<String>) -> Bind {
    bind(Kind::Val, js)
}

struct Frame {
    vars: IndexMap<String, Bind>,
    parent: Option<usize>,
    /// E-4 (2026-12-15, runtime-first): the block's names proven settled as it is set up (`note_settled`): reading one, and
    /// calling anything reachable from it, reads nothing that may still be pending
    settled: HashSet<String>,
    /// E-4: every name the block declares (its own decision, never a parent's same name)
    declared: HashSet<String>,
}
type Env = usize;

#[derive(Clone, Default)]
struct Ctx {
    imp: bool,
    untracked: bool,
    gen: bool,
    pass_through: Option<*const Expr>,
    is_async: bool,
    tail: bool,
    self_: Option<String>,
    effect: bool,
    dynamic: bool,
    /// AC-1o: the answers its body holds, once the body is entered
    held: Option<std::rc::Rc<HashSet<*const Expr>>>,
}
/// 07 §5a: `x = e` of a local; any other statement is its expression.
fn given(s: &Stmt, x: E) -> E {
    match &s.to { Some(to) => E::Assign("=", Box::new(id(mg(to))), Box::new(x)), None => x }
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
    fn walk<'a>(n: Node<'a>, me: Option<&'a str>, u: &mut Usage) {
        let mut next = me;
        match n {
            Node::S(Stmt { k: k @ (StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }), .. }) => {
                if matches!(k, StmtKind::Optimistic { .. }) { u.optimistic.insert(target.name.clone()); } else if !target.is_ctx() { u.plain.insert(target.name.clone()); }
                if !target.path.is_empty() { u.paths.insert(target.name.clone()); }
            }
            Node::E(Expr { k: ExprKind::Pending(e), .. }) => {
                let mut y = &**e;
                while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &y.k { y = o; }
                if let ExprKind::Id(n) = &y.k { if !matches!(e.k, ExprKind::Id(_)) { u.paths.insert(n.clone()); } }
            }
            Node::E(Expr { k: ExprKind::Pre { name, .. }, .. }) if Some(name.as_str()) != me => { u.prev_of.insert(name.clone()); }
            Node::D(Decl::Eq { name, .. } | Decl::Source { name, .. }) => next = Some(name),
            _ => {}
        }
        n.parts(&mut |p, _| p.nodes(&mut |n| walk(n, next, u)));
    }
    let mut u = Usage::default();
    for p in programs { for part in [Sub::D(&p.decls), Sub::M(&p.view)] { part.nodes(&mut |n| walk(n, None, &mut u)); } }
    for ss in extra { Sub::S(ss).nodes(&mut |n| walk(n, None, &mut u)); }
    u
}
/// Free names of an expression, for ordering declarations (JS consts have a temporal dead zone; memos compute eagerly).
fn deps(p: Sub, self_name: &str, out: &mut IndexSet<String>) {
    p.visit(&mut |n| {
        match n {
            Node::E(Expr { k: ExprKind::Id(n), .. }) => { out.insert(n.clone()); }
            Node::E(Expr { k: ExprKind::Pre { name, .. }, .. }) if name != self_name => { out.insert(name.clone()); }
            Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) => { out.insert(target.name.clone()); }
            _ => {}
        }
        true
    });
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
}

pub use crate::packages::RUNTIME_ABI;
/// The check each compiled module opens with, whatever runtime it finds.
fn abi_check(path: &str) -> S {
    let name = path.rsplit('/').next().unwrap_or(path);
    let add = |a: E, b: E| E::Bin("+", Box::new(a), Box::new(b));
    let has = E::Bin("??", Box::new(dot(id("__rt"), "abi")), Box::new(str("none: it is older")));
    let msg = add(
        add(str(format!("[reactivescript] {name} was compiled for runtime ABI {RUNTIME_ABI}, and the @reactivescript/runtime it loaded has ")), has),
        str(". Install one version of @reactivescript/compiler and @reactivescript/runtime, then rebuild; a package's own dist is rebuilt by its author (rxc build --lib) or updated."),
    );
    S::IfThen(E::Bin("!==", Box::new(dot(id("__rt"), "abi")), Box::new(E::Num(RUNTIME_ABI as f64))), Box::new(S::Throw(call(id("Error"), vec![msg]))))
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
    compile_linked_as(set, extra, by_source, false)
}
/// CP-4d: `library`, the entry is compiled as a dependency is (`module(__rt)`, its exports), for a JS host that imports
/// an `.rx` module for its components (`./pages.rx?rx-lib`) rather than mounting a program from it.
pub fn compile_linked_as(set: &ModuleSet, extra: &[Vec<Stmt>], by_source: bool, library: bool) -> R<Compiled> {
    let checked = crate::check::check_modules(set, false);
    compile_checked(set, extra, by_source, library, &checked)
}

/// Lower the same syntax tree whose binding modes the checker resolved.
pub fn compile_checked(set: &ModuleSet, extra: &[Vec<Stmt>], by_source: bool, library: bool, checked: &Checked) -> R<Compiled> {
    let live = set.runtime_order();
    let programs: Vec<&Program> = live.iter().map(|p| &set.programs[p]).collect();
    let mut g = Gen::new(if library { Usage::default() } else { usage(&programs, extra) }, set, checked);
    g.by_source = by_source;
    let mut files = IndexMap::new();
    let mut paths = IndexMap::new();
    let mut module_css = IndexMap::new();
    for path in live {
        let p = &set.programs[path];
        // MO-9: a library file is emitted once, irrespective of which
        // public entry reached it and which names its siblings happen to use.
        if library { g.u = usage(&[p], &[]); }
        let css0 = g.css.len();
        g.begin_module(path, &p.decls);
        let mut deps: Vec<&str> = vec![];
        for d in &p.decls {
            if let Decl::Import { type_only: false, resolved: Some(r), .. } = d {
                if !deps.contains(&r.as_str()) {
                    deps.push(r);
                }
            }
        }
        g.specs.clear();
        let mut body: Vec<S> = deps.iter().map(|d| {
            // Published packages export a factory. Leave its bare name to the target's JS resolver.
            let spec = p.decls.iter().find_map(|decl| match decl {
                Decl::Import { from, resolved: Some(r), .. } if r == d && set.signatures.contains_key(r) && !from.starts_with('.') && !from.starts_with('/') => Some(from.clone()),
                _ => None,
            });
            let spec = spec.unwrap_or_else(|| if by_source { relative(path, d) } else { format!("./{}", g.out(d)) });
            g.specs.insert(d.to_string(), spec.clone());
            S::ImportDefault(g.dep_var(d), spec)
        }).collect();
        if *path == set.entry && !library {
            let root = g.new_env(None);
            let inner = g.block(&p.decls, &p.view, root, None, true)?;
            body.append(&mut g.top);
            body.push(S::ExportDefault(Func {
                name: Some("main".into()),
                params: vec![P::Id("__rt".into())],
                directives: vec![],
                body: vec![abi_check(path), konst("__B", dot(id("__rt"), "b")), S::Return(Some(arrow_block(vec![], inner, false)))],
                is_async: false,
                generator: false,
            }));
        } else {
            let exported: Vec<&str> = p.decls.iter().filter(|d| d.exported() && !matches!(d, Decl::TypeDecl { .. })).filter_map(|d| d.name()).collect();
            let is_comp = |n: &str| p.decls.iter().any(|d| matches!(d, Decl::Component { name, .. } if name == n)) || made_component(p, n, &set.declarations); // MO-11j
            let mut fields: Vec<_> = exported.iter().map(|n| Prop::Kv(Key::Str(n.to_string()), id(if is_comp(n) { cm(n) } else { mg(n) }))).collect();
            for d in &p.decls {
                if let Decl::Import { reexport: true, type_only: false, resolved: Some(r), names, .. } = d {
                    let iv = format!("__i{}", g.mod_index(r));
                    for n in names {
                        fields.push(Prop::Kv(Key::Str(n.alias.clone()), E::Index(Box::new(id(iv.clone())), Box::new(str(n.name.clone())), false)));
                    }
                }
            }
            let tail = E::Obj(fields);
            let root = g.new_env(None);
            let mut inner = g.block(&p.decls, &[], root, Some(tail), false)?;
            g.server_part()?;
            body.append(&mut g.top);
            let mut fbody = vec![abi_check(path), konst("__B", dot(id("__rt"), "b"))];
            fbody.append(&mut inner);
            body.push(S::ExportDefault(Func { name: Some("module".into()), params: vec![P::Id("__rt".into())], directives: vec![], body: fbody, is_async: false, generator: false }));
        }
        module_css.insert(g.out(path), g.css[css0..].join("\n"));
        files.insert(g.out(path), body);
        paths.insert(g.out(path), path.clone());
    }
    Ok(Compiled { files, paths, entry: g.out(&set.entry), css: g.css.join("\n"), module_css })
}

struct Gen<'p> {
    /// MO-10i: expressions written where a read of a draft needs no copy: handed straight back to the library (a value
    /// written to a draft's path, the callback's result, an argument of a draft's own method), or consumed by an operator
    /// that makes a primitive of them
    raw: HashSet<*const Expr>,
    /// MO-10i: the arguments of a JS fn's call, with the fn's name: a draft read there is lent (`__rt.lend`)
    lent: HashMap<*const Expr, String>,
    /// MO-10i: closures written where a JS fn hands their parameters a draft, with those positions
    draft_closures: HashMap<*const Expr, Vec<usize>>,
    /// EF-7b: closures passed to a declared `() => void` callback parameter
    void_closures: std::collections::HashSet<*const Expr>,
    /// EF-7c: other arguments to a declared `() => void` callback parameter (a name, a member): handed as their void twin
    void_args: std::collections::HashSet<*const Expr>,
    cleanup: HashMap<*const Expr, bool>,
    /// SC-2d: each `let` whose value is kept, each `for` whose list is
    keeps: HashSet<*const Stmt>,
    fn_keeps: HashMap<*const Expr, HashSet<String>>,
    /// MO-10i (2026-11-22): where a name is written as a call's whole argument, in the module being emitted: name →
    /// (callee's name, argument index) — how a closure bound to a name is known to be a draft's callback
    arg_calls: HashMap<String, Vec<(String, usize)>>,
    u: Usage,
    calculations: &'p HashSet<*const Expr>,
    setups: &'p HashMap<*const Expr, Setup>,
    /// 07 §3: the calls that answer later (the checker's), lifted as awaits are
    later: &'p HashSet<*const Expr>,
    set: &'p ModuleSet,
    file: String,
    /// Modules imported by source path, for a bundler (`compile_linked`), not as sibling `.mjs` files.
    by_source: bool,
    css: Vec<String>,
    /// module-level code: hoisted server functions and the module's error classes
    top: Vec<S>,
    top_fns: HashSet<String>,
    /// a module-level server fn → its hoisted function
    server_names: IndexMap<String, String>,
    /// what each `.rx` dependency of the module is imported from
    specs: HashMap<String, String>,
    /// SF-3a: what is known of the names of each module, `server_named`'s and `declared`'s
    server_known: std::cell::RefCell<HashMap<(String, String, bool), Option<()>>>,
    declared: std::cell::RefCell<HashMap<String, std::rc::Rc<HashMap<String, usize>>>>,
    mod_decls: &'p [Decl],
    sf_seq: usize,
    /// CSS-2: the scope class of the view being emitted
    style_hash: Option<String>,
    hoisted: HashMap<*const Expr, String>,
    /// AC-4, `refresh f`: the calls whose answer is awaited, or is what a `fn` answers
    asked: HashSet<*const Expr>,
    hoisted_catch: HashMap<*const Expr, String>,
    hoist_seq: usize,
    frames: Vec<Frame>,
    style_ids: u32,
    target_ids: usize,
}

/// MO-10: the scenario prelude's `./prims`, a JS module of Solid primitives (`ref/compile/prims-solid.ts`).
fn is_prims(from: &str) -> bool {
    from == "prims" || from == "prims.js" || from.ends_with("/prims") || from.ends_with("/prims.js")
}

/// SF-3a: the names from around it that a server body, or a function, names: a value's, a class's a `catch` tests, a computed
/// key's.
fn body_names(params: &[String], body: &[Stmt], out: &mut IndexSet<String>) {
    free_names_stmts(body, &params.iter().cloned().collect(), out);
    besides(Sub::S(body), out);
}
fn fn_names(params: &[crate::ast::Param], decls: &[Decl], tail: &Expr, out: &mut IndexSet<String>) {
    free_names_decls(decls, tail, &params.iter().map(|p| p.name.clone()).collect(), out);
    besides(Sub::D(decls), out);
    besides(Sub::E(tail), out);
}
fn besides(within: Sub, out: &mut IndexSet<String>) {
    within.visit(&mut |n| {
        if let Node::E(Expr { k: ExprKind::Rec(fs), .. }) = n {
            for f in fs { if let Field::Kv { computed: Some(c), .. } = f { free_names(c, &HashSet::new(), out); } }
        }
        if let Node::E(Expr { k: ExprKind::Catch { classes: Some(cs), .. }, .. }) | Node::S(Stmt { k: StmtKind::Try { catch_classes: Some(cs), .. }, .. }) = n { out.extend(cs.iter().cloned()); }
        true
    });
}
/// SF-3a: what a module exports for the server functions of others.
const SERVER_PART: &str = "s$server";

impl<'p> Gen<'p> {
    /// A JS import that becomes a real ES import (MO-8): a package's always; a relative one too when the modules go to a
    /// bundler (`by_source`, the product), where `./util.js` and `./api` are the app's own files. `./prelude` binds the
    /// runtime's helpers, and in the scenario runners every relative import is the harness's (`./api` its test flights).
    fn js_import(&self, from: &str) -> bool {
        !from.starts_with('.') || (self.by_source && from != "./prelude")
    }
    /// SF-5a: a JS function that runs only on the server, by its import or by its declaration.
    fn server_only(&self, d: &Decl, name: &str) -> bool {
        let Decl::Import { side, declared_side, declared_errors, .. } = d else { return false };
        !declared_errors.as_ref().is_some_and(|e| e.iter().any(|x| x == name))
            && (*side == Some(Side::Server) || declared_side.as_ref().is_some_and(|ds| ds.iter().any(|(k, s)| k == name && *s == Side::Server)))
    }
    /// SF-5d: a JS module only the server has: a module of the program imports it so, or every function it declares is so.
    fn server_module(&self, d: &Decl) -> bool {
        let Decl::Import { side, declared, .. } = d else { return false };
        if *side == Some(Side::Server) { return true; }
        let Some(at) = declared else { return false };
        let mut sides = self.set.declarations.get(at).into_iter().flatten().filter_map(|y| if let JsDecl::Fn { side, .. } = y { Some(*side == Some(Side::Server)) } else { None }).peekable();
        sides.peek().is_some() && sides.all(|s| s)
            || self.set.programs.values().any(|p| p.decls.iter().any(|x| matches!(x, Decl::Import { side: Some(Side::Server), declared: Some(y), .. } if y == at)))
    }
    /// SV-5a: `class`, a JS error class `d`'s declaration declares, with its identity and the fields that are sent.
    fn js_class(&self, d: &Decl, class: E, name: &str) -> E {
        let Decl::Import { from, declared, declared_error_fields, .. } = d else { unreachable!() };
        let mut a = vec![class, str(format!("{}#{}", self.class_module(from, declared.as_deref()), name))];
        if let Some((_, fs)) = declared_error_fields.as_ref().and_then(|xs| xs.iter().find(|(k, _)| k == name)) {
            a.push(E::Arr(fs.iter().map(|f| str(f.clone())).collect()));
        }
        rtc("jsClass", a)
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
    fn new(u: Usage, set: &'p ModuleSet, checked: &'p Checked) -> Self {
        Gen {
            u,
            calculations: &checked.calculations,
            setups: &checked.setups,
            later: &checked.later,
            set,
            file: "main.rx".into(),
            by_source: false,
            css: vec![],
            top: vec![],
            top_fns: HashSet::new(),
            server_names: IndexMap::new(),
            specs: HashMap::new(),
            server_known: Default::default(),
            declared: Default::default(),
            mod_decls: &[],
            sf_seq: 0,
            style_hash: None,
            hoisted: HashMap::new(),
            asked: HashSet::new(),
            hoisted_catch: HashMap::new(),
            hoist_seq: 0,
            frames: vec![],
            style_ids: 0,
            target_ids: 0,
            raw: HashSet::new(),
            lent: HashMap::new(),
            draft_closures: HashMap::new(),
            // EF-7b/7c (2026-12-14): the checker's void callback positions (`callback_positions`): a declared fn, through an
            // alias of it or of the callback's type, a method of a JS result or an `.rx` hook's, a field of a record literal
            void_closures: checked.voids.closures.clone(),
            void_args: checked.voids.args.clone(),
            cleanup: checked.voids.cleanup.clone(),
            keeps: HashSet::new(),
            fn_keeps: HashMap::new(),
            arg_calls: HashMap::new(),
        }
    }
    // ---- environments
    fn new_env(&mut self, parent: Option<Env>) -> Env {
        self.frames.push(Frame { vars: IndexMap::new(), parent, settled: HashSet::new(), declared: HashSet::new() });
        self.frames.len() - 1
    }
    fn set(&mut self, env: Env, n: &str, b: Bind) {
        self.frames[env].vars.insert(n.to_string(), b);
    }
    /// RG-1c: whether anything in a narrowing region can read what it narrows after the region is gone — a closure (a
    /// handler, a callback), an `await`, a declaration other than an equation, a component or a render prop, or a call
    /// that is handed its accessor (an RX fn that takes one, a JS primitive that takes a signal). Without any, the region
    /// is Solid's `Show`: nothing reads late, so nothing is copied as it closes.
    fn may_read_late(&self, decls: &[Decl], body: &[Markup], env: Env) -> bool {
        if decls.iter().any(|d| !matches!(d, Decl::Eq { .. } | Decl::TypeDecl { .. })) { return true; }
        [Sub::D(decls), Sub::M(body)].into_iter().any(|p| p.any(|n| match n {
            Node::E(e) => match &e.k {
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Await { .. } => true,
                ExprKind::Call { f, .. } => match &f.k {
                    ExprKind::Id(name) => self.lookup(env, name).is_some_and(|b| match b.kind {
                        Kind::Ifn | Kind::Act | Kind::Comp => true,
                        Kind::Fn | Kind::Jfn => b.f.as_ref().is_some_and(|f| f.refs.iter().chain(&f.sigs).any(|x| *x)),
                        _ => false,
                    }),
                    _ => false,
                },
                _ => false,
            },
            Node::M(m) => match &m.kind {
                MarkupKind::El { tag, .. } => tag.starts_with(|c: char| c.is_ascii_uppercase()) || tag.contains('.'),
                MarkupKind::Mview { .. } => true,
                _ => false,
            },
            Node::D(d) => !matches!(d, Decl::Eq { .. } | Decl::TypeDecl { .. }),
            Node::S(_) => false,
        }))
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
    fn mod_index(&self, path: &str) -> usize {
        // Number bindings by their first local import, never by the order
        // in which the application happened to discover this dependency.
        self.mod_decls.iter().position(|d| matches!(d, Decl::Import { type_only: false, resolved: Some(r), .. } if r == path))
            .expect("module binding has a local import")
    }
    fn dep_var(&self, path: &str) -> String {
        format!("__m{}", self.mod_index(path))
    }
    /// Begin a module: what a hoisted server function may name at module level (SF-3: imports, error classes, server fns).
    fn begin_module(&mut self, path: &str, decls: &'p [Decl]) {
        self.target_ids = 0; // An entry and all its importers must emit identical shared modules.
        self.file = path.to_string();
        self.top = vec![];
        self.top_fns = HashSet::new();
        self.mod_decls = decls;
        self.sf_seq = 0;
        self.hoist_seq = 0;
        self.style_ids = 0;
        self.arg_calls = HashMap::new();
        Sub::D(decls).visit(&mut |n| crate::reads::arg_calls(n, &mut self.arg_calls));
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
        let mut seen = HashSet::new();
        // SF-5d: what the module's server functions reach. The pass that splits them takes away the imports they leave unused,
        // and no other
        let mut need = IndexSet::new();
        for d in decls {
            match d {
                Decl::Server { params, body, .. } => body_names(params, body, &mut need),
                Decl::Eq { e, .. } if unwrap_server(e).is_some() => Sub::E(e).visit(&mut |n| { if let Node::E(Expr { k: ExprKind::Id(n), .. }) = n { need.insert(n.clone()); } true }),
                _ => {}
            }
        }
        let need = self.server_reach(need);
        for d in decls {
            if let Decl::Import { type_only: false, resolved: None, from, names, declared, .. } = d {
                if self.server_module(d) && self.server_names.is_empty() { continue; }
                if !self.js_import(from) {
                    continue;
                }
                if names.is_empty() {
                    // 07 §1a: for its effect
                    self.top.push(S::ImportBare(from.clone()));
                    continue;
                }
                // a type its declaration file declares binds nothing: the JS module exports no such name
                let is_type = |n: &str| declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).is_some_and(|ds| ds.iter().any(|y| matches!(y, JsDecl::Type { name, .. } if name == n)));
                let ns: Vec<(String, String)> = names.iter().filter(|n| !is_type(&n.name) && (need.contains(&n.alias) || !self.server_only(d, &n.name))).map(|n| (n.name.clone(), format!("w${}", n.alias))).collect();
                if !ns.is_empty() {
                    self.top.push(S::ImportNamed(ns, from.clone()));
                }
                // SV-5a: the error classes its declaration declares that the program does not name, by the module's namespace
                // (a class the module does not export is no class there, not a link error)
                if !unnamed_errors(d).is_empty() && seen.insert(from.clone()) {
                    self.top.push(S::ImportNs(errors_ns(from), from.clone()));
                }
            }
        }
    }
    /// SF-1d: a wrapped server fn — the wrapper calls kept around it at module level, where Solid's directive pass finds it.
    fn server_wrapped(&mut self, name: &str, e: &Expr) -> R<String> {
        // a server fn below module level has no hoisted name: the reference writes `const undefined = …` (and reads it back)
        let f = self.server_names.get(name).cloned().unwrap_or("undefined".into());
        let v = self.chain(name, e)?;
        self.top.push(konst(f.clone(), v));
        Ok(f)
    }
    fn chain(&mut self, name: &str, x: &Expr) -> R<E> {
        match &x.k {
            ExprKind::ServerFn { params, body, .. } => self.server_hoist(name, params, body, true),
            ExprKind::Call { f, args, .. } if matches!(&f.k, ExprKind::Id(_)) => {
                let ExprKind::Id(fname) = &f.k else { unreachable!() };
                let found = self.mod_decls.iter().any(|d| matches!(d, Decl::Import { type_only: false, resolved: None, from, names, .. } if self.js_import(from) && names.iter().any(|n| &n.alias == fname)));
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
    /// SF-3a (2026-12-23): the module's names a server body reaches: those it names, and those the functions it calls do.
    fn server_reach(&self, names: IndexSet<String>) -> IndexSet<String> {
        let (mut need, mut i) = (names, 0);
        if need.is_empty() { return need; }
        let own = self.declared(&self.file);
        while let Some(n) = need.get_index(i).cloned() {
            i += 1;
            match own.get(&n).map(|&i| &self.mod_decls[i]) {
                Some(Decl::Fn { params, decls, tail, .. }) => fn_names(params, decls, tail, &mut need),
                Some(Decl::Eq { e, .. }) => free_names(e, &HashSet::new(), &mut need),
                _ => {}
            }
        }
        need
    }
    /// The declaration of the module `path` that binds each name.
    fn declared(&self, path: &str) -> std::rc::Rc<HashMap<String, usize>> {
        if let Some(known) = self.declared.borrow().get(path) { return known.clone(); }
        let mut at = HashMap::new();
        for (i, d) in self.set.programs[path].decls.iter().enumerate() {
            match d {
                Decl::Import { type_only: false, resolved: Some(_), names, .. } => for n in names { at.entry(n.alias.clone()).or_insert(i); },
                Decl::Import { .. } | Decl::TypeDecl { .. } => {}
                _ => if let Some(n) = d.name() { at.entry(n.to_string()).or_insert(i); },
            }
        }
        let at = std::rc::Rc::new(at);
        self.declared.borrow_mut().insert(path.to_string(), at.clone());
        at
    }
    /// SF-3a: whether a server body may name what the module `path` calls `name`: an error class, a server function, a
    /// constant (SF-3b), or a function that reaches nothing else. `constant`: whether it is a constant.
    fn server_named(&self, path: &str, name: &str, constant: bool) -> bool {
        first_refused((path.to_string(), name.to_string(), constant), &mut self.server_known.borrow_mut(), &mut |(path, name, only)| {
            let Some(p) = self.set.programs.get(path) else {
                let sig = self.set.signatures.get(path);
                return if match sig.and_then(|s| s.exports.get(name)) {
                    Some(ExportSig::Eq { fixed, page, .. }) => *fixed && page.is_empty(),
                    Some(ExportSig::Fn { params, instantiating, page, .. }) => !only && !instantiating && page.is_empty() && !params.iter().any(|p| p.r#ref) && !sig.unwrap().states.get(name).is_some_and(|s| !s.sees.is_empty()),
                    Some(ExportSig::ErrClass { .. } | ExportSig::Server { .. }) => !only,
                    _ => false,
                } { Ok(vec![]) } else { Err(()) };
            };
            let own = self.declared(path);
            let Some(&i) = own.get(name) else { return Err(()) };
            match &p.decls[i] {
                Decl::Import { resolved: Some(r), names, .. } => Ok(names.iter().filter(|n| n.alias == *name).map(|n| (r.clone(), n.name.clone(), *only)).collect()),
                Decl::Eq { e, .. } if unwrap_server(e).is_some() => if *only { Err(()) } else { Ok(vec![]) },
                Decl::Eq { e, .. } => {
                    let mut names = vec![];
                    if crate::visit::constant(e, &mut |n| { names.push((path.clone(), n.to_string(), true)); true }) { Ok(names) } else { Err(()) }
                }
                Decl::Error { .. } | Decl::Server { .. } if !only => Ok(vec![]),
                Decl::Fn { params, decls, tail, row: false, .. } if !only && !self.makes_instance(params, decls, tail) => {
                    let mut names = IndexSet::new();
                    fn_names(params, decls, tail, &mut names);
                    Ok(names.iter().map(|n| strip_pre(n)).filter(|n| own.contains_key(*n)).map(|n| (path.clone(), n.to_string(), false)).collect())
                }
                _ => Err(()),
            }
        }).is_none()
    }
    /// `name` of the part of the module `path` that needs no page, which is imported with it.
    fn server_of(&mut self, path: &str, name: &str) -> E {
        let local = format!("__s{}", self.mod_index(path));
        let spec = self.specs[path].clone();
        if !self.top.iter().any(|s| matches!(s, S::ImportNamed(ns, _) if ns[0].1 == local)) { self.top.push(S::ImportNamed(vec![(SERVER_PART.into(), local.clone())], spec)); }
        E::Index(Box::new(call(id(local), vec![id("__rt")])), Box::new(str(name)), false)
    }
    /// SF-3a: what the module exports for the server functions of others: `s$server(__rt)`, none if there is nothing.
    fn server_part(&mut self) -> R<()> {
        let p = &self.set.programs[&self.file];
        let mut names: IndexSet<String> = p.decls.iter().filter(|d| d.exported() && !matches!(d, Decl::TypeDecl { .. })).filter_map(|d| d.name()).filter(|n| self.server_named(&self.file, n, false)).map(str::to_string).collect();
        let own = names.clone();
        let mut again = vec![];
        for d in &p.decls {
            let Decl::Import { reexport: true, type_only: false, resolved: Some(r), names: ns, .. } = d else { continue };
            for n in ns {
                if !self.server_named(r, &n.name, false) { continue; }
                names.insert(n.alias.clone());
                again.push(Prop::Kv(Key::Str(n.alias.clone()), self.server_of(r, &n.name)));
            }
        }
        if names.is_empty() { return Ok(()); }
        let (env, pre) = self.server_env(own.clone(), false)?;
        let fields = own.iter().map(|n| Prop::Kv(Key::Str(n.clone()), id(self.lookup(env, n).unwrap().js))).chain(again).collect();
        let body = [vec![konst("__B", dot(id("__rt"), "b"))], pre, vec![S::Return(Some(E::Obj(fields)))]].concat();
        self.top.push(S::Func(Func { name: Some(SERVER_PART.into()), params: vec![P::Id("__rt".into())], directives: vec![], body, is_async: false, generator: false }));
        self.top.push(S::ExportName(SERVER_PART.into()));
        Ok(())
    }
    /// What a server body may name of its module, bound from the request's app. `failures`: with the error classes its server
    /// modules declare.
    fn server_env(&mut self, names: IndexSet<String>, failures: bool) -> R<(Env, Vec<S>)> {
        let env = self.new_env(None);
        let mut pre: Vec<S> = vec![];
        let decls = self.mod_decls;
        let need = self.server_reach(names);
        for x in decls {
            match x {
                Decl::Import { type_only: false, resolved: None, names, from, declared_errors, .. } => {
                    // SV-5a: the error classes a server module's declaration declares, known to the request's app: no
                    // page's setup runs there
                    if failures && self.js_import(from) && self.server_module(x) {
                        for name in declared_errors.iter().flatten() {
                            let class = match names.iter().find(|n| &n.name == name) { Some(n) => id(format!("w${}", n.alias)), None => dot(id(errors_ns(from)), name) };
                            pre.push(sexpr(self.js_class(x, class, name)));
                        }
                    }
                    for n in names.iter().filter(|n| need.contains(&n.alias) || failures && declared_errors.as_ref().is_some_and(|e| e.contains(&n.name))) {
                        if self.js_import(from) {
                            self.set(env, &n.alias, val(format!("w${}", n.alias)));
                            continue;
                        }
                        self.set(env, &n.alias, val(mg(&n.alias)));
                        if from == "./prelude" && (n.name == "log" || builtin(&n.name)) {
                            pre.push(konst(mg(&n.alias), dot(id("__B"), &n.name)));
                            continue;
                        }
                        let v = if declared_errors.as_ref().is_some_and(|e| e.contains(&n.name)) { "jsError" } else { "api" };
                        pre.push(konst(mg(&n.alias), rtc(v, vec![str(n.name.clone())])));
                    }
                }
                Decl::Import { type_only: false, reexport: false, resolved: Some(r), names, .. } => {
                    // SF-3a: what another module declares, from the part of it that needs no page
                    for n in names {
                        if !need.contains(&n.alias) || !self.server_named(r, &n.name, false) { continue; }
                        let b = self.import_bind(r, &n.name, &n.alias);
                        pre.push(konst(b.js.clone(), self.server_of(r, &n.name)));
                        self.set(env, &n.alias, b);
                    }
                }
                Decl::Error { name, .. } if failures || need.contains(name) => {
                    self.set(env, name, val(mg(name)));
                    pre.push(konst(mg(name), call(id(format!("g${name}")), vec![id("__rt")])));
                }
                Decl::Server { name, .. } => {
                    let js = self.server_names[name].clone();
                    self.set(env, name, val(js));
                }
                Decl::Eq { name, e, .. } if unwrap_server(e).is_some() => {
                    let js = self.server_names[name].clone();
                    self.set(env, name, val(js));
                }
                // SF-3b: a constant
                Decl::Eq { name, e, .. } if need.contains(name) && unwrap_server(e).is_none() && self.server_named(&self.file, name, true) => self.set(env, name, bind(Kind::Acc, mg(name))),
                // a value fn (SF-3: it reads nothing reactive)
                Decl::Fn { name, params, decls: ds, tail, row: false, .. } if need.contains(name) && !self.makes_instance(params, ds, tail) => {
                    let mut b = bind(Kind::Fn, mg(name));
                    b.f = Some(FnRef { refs: params.iter().map(|p| p.r#ref).collect(), rest: params.last().is_some_and(|p| p.rest), decl: Some(x as *const Decl), sigs: vec![] });
                    self.set(env, name, b);
                }
                _ => {}
            }
        }
        // declared again inside: the body is extracted with it (found by S-app-notes)
        for x in decls {
            if let Decl::Eq { name, e, .. } = x {
                if self.frames[env].vars.get(name).is_some_and(|b| b.kind == Kind::Acc) {
                    let v = self.expr(e, env, &reactive())?;
                    pre.push(konst(mg(name), E::Arrow { params: vec![], body: Body::Expr(Box::new(v)), is_async: false }));
                }
            }
            if let Decl::Fn { name, .. } = x {
                if self.frames[env].vars.get(name).and_then(|b| b.f.as_ref()).and_then(|f| f.decl) == Some(x as *const Decl) {
                    pre.push(self.fn_decl(x, env)?);
                }
            }
        }
        Ok((env, pre))
    }
    /// 12 SF-7a: a server fn as Solid's `"use server"` function at module level — it may name only its parameters, its locals
    /// and module-level bindings, which SF-3 makes always possible: every name a body may use is a module-level import, error
    /// class or server fn, bound here from the calling app.
    fn server_hoist(&mut self, name: &str, params: &[String], body: &[Stmt], expression: bool) -> R<E> {
        let f = match self.server_names.get(name) {
            Some(f) if !expression && !self.top_fns.contains(f) => f.clone(),
            _ => {
                let f = format!("sf${name}${}", self.sf_seq);
                self.sf_seq += 1;
                f
            }
        };
        let mut names = IndexSet::new();
        body_names(params, body, &mut names);
        let (env, pre) = self.server_env(names, true)?;
        let penv = self.params(env, params);
        let keeps = self.keep_in(body, params, env, &[]);
        let body = [keeps, self.stmts(body, penv, &Ctx { imp: true, gen: true, ..Ctx::default() }, false)?].concat();
        // SF-7c: the request's app. A bundler takes it from an entry of the runtime that a browser build does not have, so
        // a build that did not split the module (SF-7a) fails instead of sending this body to the page (SF-5f)
        let app = if self.by_source {
            const SPLIT: &str = "@reactivescript/runtime/server-function";
            if !self.top.iter().any(|s| matches!(s, S::ImportNamed(_, from) if from == SPLIT)) { self.top.push(S::ImportNamed(vec![("serverApp".into(), "s$app".into())], SPLIT.into())); }
            id("s$app")
        } else {
            dot(E::Await(Box::new(call(id("import"), vec![str("@reactivescript/runtime/server")]))), "serverApp")
        };
        let mut fbody = vec![konst("__rt", E::Bin("??", Box::new(dot(id("globalThis"), "__rx_app")), Box::new(call(app, vec![])))), abi_check(&self.file), konst("__B", dot(id("__rt"), "b"))];
        fbody.extend(pre);
        fbody.push(S::Return(Some(rtc(
            "serverCall",
            vec![
                str(name),
                E::Func(Box::new(Func { name: None, params: params.iter().map(|p| P::Id(mg(p))).collect(), directives: vec![], body, is_async: false, generator: true })),
                id("__a"),
            ],
        ))));
        let func = Func { name: Some(f.clone()), params: vec![P::Rest("__a".into())], directives: vec!["use server".into()], body: fbody, is_async: true, generator: false };
        if expression {
            return Ok(E::Func(Box::new(func)));
        }
        self.top_fns.insert(f.clone());
        self.top.push(S::Func(func));
        Ok(id(f))
    }

    // ---- blocks: a region's declarations, then its view
    fn block(&mut self, decls: &[Decl], view: &[Markup], env: Env, exports_tail: Option<E>, style_root: bool) -> R<Vec<S>> {
        let prev = self.style_hash.clone();
        if style_root {
            // a component's view (or the program's) has its own scope; a branch keeps its view's
            self.style_hash = self.style(view)?;
        }
        // A JSX component does not necessarily get a fresh Solid owner. A
        // provision belongs to this region and must never mutate its siblings.
        let scoped = exports_tail.is_none() && decls.iter().any(|d| matches!(d, Decl::Provide { .. }));
        let r = self.block0(decls, view, env, exports_tail).map(|body| {
            if scoped { vec![S::Return(Some(rtc("providerScope", vec![arrow_block(vec![], body, false)])))] } else { body }
        });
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
        let Some((css, line)) = view.iter().find_map(|m| if let MarkupKind::Style(css) = &m.kind { Some((css.clone(), m.line)) } else { None }) else { return Ok(None) };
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
                    MarkupKind::El { tag, attrs, children } => {
                        g.style_ids += 1;
                        let kind = if tag.as_bytes()[0].is_ascii_lowercase() && crate::ast::applied_by(attrs).is_none() { ElementKind::Native(tag.clone()) } else { ElementKind::Component };
                        let attributes = attrs
                            .iter()
                            .filter(|a| !is_handler(&a.name) && a.name != "..." && a.name != crate::ast::TAG)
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
        self.note_settled(decls, env);
        let mut out: Vec<S> = vec![konst("__o", rtc("owner", vec![]))];
        // MO-1: each .rx dependency instantiated (once per app), its exports bound by name
        let mut instantiated: HashSet<String> = HashSet::new();
        for d in decls {
            let Decl::Import { type_only: false, reexport, resolved: Some(r), names, .. } = d else { continue };
            let n0 = out.len();
            let iv = format!("__i{}", self.mod_index(r));
            if instantiated.insert(iv.clone()) {
                // MO-1b: once per app. A bundler's module is one factory function wherever it is imported from, so by source the
                // factory is its own key: a module shared by two programs gets the same key in both (11 CP-7).
                let key = if self.by_source || (self.set.signatures.contains_key(r) && matches!(d, Decl::Import { from, .. } if !from.starts_with('.') && !from.starts_with('/'))) { id(self.dep_var(r)) } else { str(self.out(r)) };
                out.push(konst(iv.clone(), rtc("module", vec![key, id(self.dep_var(r))])));
            }
            if *reexport { at(&mut out, n0, d.line()); continue; }
            for n in names {
                let is_type = self.set.programs.get(r).is_some_and(|p| p.decls.iter().any(|x| match x {
                    Decl::TypeDecl { exported: true, name, .. } => *name == n.name,
                    Decl::Import { type_only: true, reexport: true, names, .. } => names.iter().any(|t| t.alias == n.name),
                    _ => false,
                })) || self.set.signatures.get(r).and_then(|s| s.exports.get(&n.name)).is_some_and(|x| matches!(x, ExportSig::Type { .. }));
                if is_type {
                    continue; // a type binds nothing
                }
                let ib = self.import_bind(r, &n.name, &n.alias);
                let js = ib.js.clone();
                let register = !self.by_source && self.file == self.set.entry && ib.kind == Kind::Act;
                self.set(env, &n.alias, ib);
                out.push(konst(js.clone(), E::Index(Box::new(id(iv.clone())), Box::new(str(n.name.clone())), false)));
                // A scenario handler sees the application's local action name.
                if register { out.push(sexpr(rtc("reg", vec![str(n.alias.clone()), obj(vec![("value", id(js))])]))); }
            }
            at(&mut out, n0, d.line());
        }
        // names first: hoisted functions and components; every other declaration is a const
        for d in decls {
            match d {
                Decl::Import { resolved: Some(_), .. } | Decl::Import { type_only: true, .. } => {}
                Decl::Import { names, side, declared_side, declared, pure, .. } => {
                    for n in names {
                        // MO-10a: a declared primitive
                        let x = declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).and_then(|ds| ds.iter().find(|y| y.name() == n.name));
                        if let Some(JsDecl::Fn { params, refs, shape, instantiates: true, sigs, drafts, part_drafts, cleanup, .. }) = x {
                            let mut b = bind(Kind::Jfn, mg(&n.alias));
                            b.cleanup = *cleanup;
                            b.f = Some(FnRef { refs: (0..params.len()).map(|i| refs.get(i).copied().unwrap_or(false)).collect(), rest: false, decl: None, sigs: sigs.clone() });
                            b.shape = Some(shape.clone());
                            b.drafts = drafts.clone();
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
                        b.client = *side == Some(Side::Client)
                            || declared_side.as_ref().is_some_and(|ds| ds.iter().any(|(k, s)| *k == n.name && *s == Side::Client));
                        if let Some(JsDecl::Fn { drafts, part_drafts, draft_args, .. }) = x {
                            b.drafts = drafts.clone();
                            b.part_drafts = part_drafts.clone();
                            b.draft_args = draft_args.clone();
                        }
                        b.js_fn = true;
                        // AC-4: a JS function that only reads and answers later, by its declaration; without one, where its
                        // answer is awaited
                        b.asks = match x {
                            Some(JsDecl::Fn { pure: true, ret, .. }) => ret.as_deref().and_then(crate::contract::promise_payload).map(|_| Asks::Always),
                            None if *pure => Some(Asks::Asked),
                            _ => None,
                        };
                        self.set(env, &n.alias, b);
                    }
                }
                Decl::Fn { name, params, decls: ds, tail, row, .. } => {
                    let mut b = bind(if *row || self.makes_instance(params, ds, tail) { Kind::Ifn } else { Kind::Fn }, mg(name));
                    b.f = Some(FnRef { refs: params.iter().map(|p| p.r#ref).collect(), rest: params.last().is_some_and(|p| p.rest), decl: Some(d as *const Decl), sigs: vec![] });
                    self.set(env, name, b);
                }
                Decl::Component { name, .. } => self.set(env, name, bind(Kind::Comp, cm(name))),
                Decl::Action { name, .. } => self.set(env, name, bind(Kind::Act, mg(name))),
                Decl::Server { name, .. } => self.set(env, name, Bind { asks: Some(Asks::Always), ..val(mg(name)) }),
                Decl::Error { name, .. } | Decl::Context { name, .. } => self.set(env, name, val(mg(name))),
                Decl::Source { name, .. } => {
                    let mut b = bind(Kind::Src, mg(name));
                    b.w = Some(format!("w${name}"));
                    b.prev = self.u.prev_of.contains(name).then(|| format!("p${name}"));
                    self.set(env, name, b);
                }
                // SF-1d: a server fn, not an accessor
                Decl::Eq { name, e, .. } if unwrap_server(e).is_some() => self.set(env, name, Bind { asks: Some(Asks::Always), ..val(mg(name)) }),
                // RG-4b: the rest of a plain value is a plain value — Solid's `omit` view, spread as is
                Decl::Eq { name, e, .. } if self.stable_view(d, e, env) => self.set(env, name, val(mg(name))),
                Decl::Eq { name, e, deferred, .. } => {
                    let mut b = bind(Kind::Acc, mg(name));
                    b.view = self.view_value(e, env);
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
                                // E-4: an instance made by its first reader has no raw result to read parts from
                                b.inst = if self.waiting_instance(e, env) { None } else { Some(format!("r${name}")) };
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
        for d in decls {
            let Decl::Import { type_only: false, resolved: None, names, from, declared_errors, declared, .. } = d else { continue };
            let n0 = out.len();
            for n in names {
                let (name, alias) = (&n.name, &n.alias);
                // a type its declaration file declares binds nothing
                if declared.as_ref().and_then(|dp| self.set.declarations.get(dp)).is_some_and(|ds| ds.iter().any(|y| matches!(y, JsDecl::Type { name: tn, .. } if tn == name))) {
                    continue;
                }
                // SF-5d: a page's setup that named it would keep its module in the client bundle
                if self.server_only(d, name) { continue; }
                let v = if self.js_import(from) {
                    if declared_errors.as_ref().is_some_and(|e| e.contains(name)) {
                        // SV-5a: a declared JS error class, by its declaration's identity (the same on server and client)
                        if self.server_module(d) { rtc("sentClass", vec![str(format!("{}#{}", self.class_module(from, declared.as_deref()), name))]) }
                        else { self.js_class(d, id(format!("w${alias}")), name) }
                    } else {
                        id(format!("w${alias}"))
                    }
                } else if from == "./prelude" && (name == "log" || builtin(name)) {
                    dot(id("__B"), name)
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
                if !self.by_source { out.push(sexpr(rtc("reg", vec![str(alias.clone()), obj(vec![("value", id(js))])]))); }
            }
            // SV-5a: a class its declaration declares is sent as itself whether or not the program names it: a question the
            // program awaits rejects with it all the same (the program's own boundary is untyped, or another module's)
            if self.js_import(from) && !self.server_module(d) {
                for name in unnamed_errors(d) { out.push(sexpr(self.js_class(d, dot(id(errors_ns(from)), &name), &name))); }
            }
            at(&mut out, n0, d.line());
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
                out.push(S::At(d.line(), Box::new(konst(mg(name), make)))); // R-f-1
                continue;
            }
            let t0 = self.top.len();
            // a module's error class is the module's, created once (by whichever app asks first): a server function's body,
            // hoisted to module level (SF-7a), throws the class an action's catch tests
            self.top.push(S::Let(format!("c${name}"), None));
            self.top.push(S::Func(Func {
                name: Some(format!("g${name}")),
                params: vec![P::Id("__rt".into())],
                directives: vec![],
                body: vec![konst("__B", dot(id("__rt"), "b")), S::Return(Some(E::Assign("??=", Box::new(id(format!("c${name}"))), Box::new(make))))],
                is_async: false,
                generator: false,
            }));
            at(&mut self.top, t0, d.line());
            out.push(S::At(d.line(), Box::new(konst(mg(name), call(id(format!("g${name}")), vec![id("__rt")]))))); // R-f-1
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
            if !self.by_source { out.push(sexpr(rtc("reg", vec![str(name.clone()), obj(vec![("value", id(mg(name)))])]))); }
            at(&mut out, n0, d.line());
        }
        for d in decls {
            if let Decl::Fn { .. } = d {
                let s = self.fn_decl(d, env)?;
                out.push(S::At(d.line(), Box::new(s)));
            }
        }
        for d in decls {
            if let Decl::Component { .. } = d {
                let s = self.component(d, env)?;
                out.push(S::At(d.line(), Box::new(s)));
            }
        }
        for d in decls {
            let Decl::Action { name, params, ptypes, body, rejects, .. } = d else { continue };
            let n0 = out.len();
            let penv = self.params(env, params);
            let keeps = self.keep_in(body, params, env, ptypes);
            let body = self.handler(body, penv, params, &Ctx { imp: true, gen: true, ..Ctx::default() }, keeps)?;
            let gen = E::Func(Box::new(Func { name: None, params: params.iter().map(|p| P::Id(mg(p))).collect(), directives: vec![], body, is_async: false, generator: true }));
            // G7: an action that declares `rejects(…)` hands its failure to its caller's promise, not to the app
            let args = if rejects.is_some() { vec![gen, E::Bool(true)] } else { vec![gen] };
            out.push(konst(mg(name), rtc("action", args)));
            if !self.by_source { out.push(sexpr(rtc("reg", vec![str(name.clone()), obj(vec![("value", id(mg(name)))])]))); }
            at(&mut out, n0, d.line());
        }
        for d in decls {
            let Decl::Eq { name, e, .. } = d else { continue };
            if unwrap_server(e).is_none() {
                continue;
            }
            // 12 SF-1d: a wrapped server fn, at module level
            let f = self.server_wrapped(name, e)?;
            out.push(S::At(d.line(), Box::new(konst(mg(name), rtc("serverRef", vec![str(name.clone()), id(f)])))));
        }
        for d in decls {
            let Decl::Server { name, params, body, .. } = d else { continue };
            // 12 SF-7a: the call site's (question or request); the function is module-level
            let f = self.server_hoist(name, params, body, false)?;
            out.push(S::At(d.line(), Box::new(konst(mg(name), rtc("serverRef", vec![str(name.clone()), f])))));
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
            deps(Sub::E(e), self_name, &mut ds);
            for n in &ds {
                if local.contains(n.as_str()) && n != self_name {
                    if let Some(t) = vals.iter().find(|x| !matches!(x, Decl::Provide { .. }) && x.name() == Some(n.as_str())) {
                        visit(t, vals, local, key, done, busy, order);
                    }
                }
            }
            busy.remove(&k);
            done.insert(k);
            order.push(d);
        }
        // Establish providers before eagerly computed children. visit still
        // orders a provider's dependencies before the provider itself.
        for d in vals.iter().filter(|d| matches!(d, Decl::Provide { .. })).chain(&vals) {
            visit(d, &vals, &local, &key, &mut done, &mut busy, &mut order);
        }
        for d in order {
            let n0 = out.len();
            let mut v = self.value(d, env)?;
            out.append(&mut v);
            at(&mut out, n0, d.line());
        }
        for d in decls {
            let Decl::Effect { changes, inputs, body, .. } = d else { continue };
            let n0 = out.len();
            let inner = self.new_env(Some(env));
            let mut h = self.hoist_all(&inputs.iter().collect::<Vec<_>>(), env)?;
            out.append(&mut h);
            let mut ins = vec![];
            for i in inputs {
                ins.push(self.expr(i, env, &reactive())?);
            }
            self.keep_in(body, &[], env, &[]);
            let apply = self.stmts(body, inner, &Ctx { imp: true, effect: true, ..Ctx::default() }, true)?;
            // SC-2: the apply reads σ, untracked
            out.push(sexpr(rtc(
                if *changes { "effectChanges" } else { "effect" },
                vec![E::Num(inputs.len() as f64), thunk(E::Arr(ins)), arrow(&["$p"], rtc("untrack", vec![arrow_block(vec![], apply, false)]))],
            )));
            at(&mut out, n0, d.line());
        }
        match exports_tail {
            Some(t) => out.push(S::Return(Some(t))),
            None => {
                let mut h = self.hoist_all(&view_readers(view), env)?;
                out.append(&mut h);
                let m = self.markup(view, env)?;
                // E-4 (2026-12-14): a view below a setup call that waits for a peeked prop waits for it too, in a
                // computation of its own: a component in it (a JS one: Formisch's `<Form of={form}>`) reads the instance
                // as it is set up, where a pending read would hold its creator for good (f22)
                // …when the view reads it as it is set up (`view_readers`: a component's props among them); a setup call
                // made for its effects leaves the view as it is
                let readers = view_readers(view);
                let read = |name: &str| {
                    let mut stack: Vec<Node> = readers.iter().map(|e| Node::E(*e)).collect();
                    while let Some(n) = stack.pop() {
                        if let Node::E(x) = n {
                            match &x.k {
                                ExprKind::Id(m) if m == name => return true,
                                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                                _ => {}
                            }
                        }
                        stack.extend(children(n, false));
                    }
                    false
                };
                let waits: Vec<E> = decls
                    .iter()
                    .filter_map(|d| match d {
                        Decl::Eq { name, e, per_row: None, .. } if self.waiting_instance(e, env) && read(name) => self.lookup(env, name).map(|b| id(format!("__inst${}", b.js))),
                        _ => None,
                    })
                    .collect();
                out.push(S::Return(Some(if waits.is_empty() { m } else { rtc("after", vec![E::Arr(waits), thunk(m)]) })));
            }
        }
        Ok(out)
    }

    /// An imported name's binding, from the exporting module's declaration (MO-3: a source is read-only here, so an accessor).
    fn import_bind(&self, path: &str, name: &str, alias: &str) -> Bind {
        if let Some(p) = self.set.programs.get(path) {
            for d in &p.decls {
                if let Decl::Import { reexport: true, type_only: false, resolved: Some(r), names, .. } = d {
                    if let Some(n) = names.iter().find(|n| n.alias == name) {
                        return self.import_bind(r, &n.name, alias);
                    }
                }
            }
        }
        let js = mg(alias);
        if !self.set.programs.contains_key(path) {
            if let Some(sig) = self.set.signatures.get(path).and_then(|s| s.exports.get(name)) {
                // MO-9: the kind is the signature's
                return match sig {
                    ExportSig::Fn { params, instantiating, .. } => {
                        let mut b = bind(if *instantiating || params.iter().any(|p| p.r#ref) { Kind::Ifn } else { Kind::Fn }, js);
                        b.f = Some(FnRef { refs: params.iter().map(|p| p.r#ref).collect(), rest: params.last().is_some_and(|p| p.rest), decl: None, sigs: vec![] });
                        b
                    }
                    ExportSig::Comp { sig } => {
                        // MO-11j: a made component is a JS component
                        let mut b = bind(Kind::Comp, cm(alias));
                        if sig.made {
                            b.shape = Some(FShape::Comp);
                        }
                        b
                    }
                    ExportSig::Action { .. } => bind(Kind::Act, js),
                    ExportSig::Source { .. } | ExportSig::Eq { .. } => bind(Kind::Acc, js),
                    ExportSig::Server { .. } => Bind { asks: Some(Asks::Always), ..val(js) },
                    _ => val(js),
                };
            }
        }
        let Some(d) = self.set.programs.get(path).and_then(|p| p.decls.iter().find(|x| x.name() == Some(name))) else { return val(js) };
        match d {
            Decl::Fn { params, decls, tail, row, .. } => {
                let mut b = bind(if *row || self.makes_instance(params, decls, tail) { Kind::Ifn } else { Kind::Fn }, js);
                b.f = Some(FnRef { refs: params.iter().map(|p| p.r#ref).collect(), rest: params.last().is_some_and(|p| p.rest), decl: Some(d as *const Decl), sigs: vec![] });
                b
            }
            Decl::Component { .. } => bind(Kind::Comp, cm(alias)),
            Decl::Action { .. } => bind(Kind::Act, js),
            Decl::Eq { .. } if made_component(&self.set.programs[path], name, &self.set.declarations) => {
                // MO-11j: a JS component, applied as JSX's <X />
                let mut b = bind(Kind::Comp, cm(alias));
                b.shape = Some(FShape::Comp);
                b
            }
            Decl::Source { .. } | Decl::Eq { .. } => bind(Kind::Acc, js),
            Decl::Server { .. } => Bind { asks: Some(Asks::Always), ..val(js) },
            _ => val(js),
        }
    }

    /// RG-4b: `{a, ...rest} = p` over a plain (non-accessor) local value: the
    /// rest is Solid's live `omit` view of it, as stable as `p` itself. An
    /// exported equation keeps the accessor ABI.
    fn stable_view(&self, d: &Decl, e: &Expr, env: Env) -> bool {
        let Decl::Eq { exported: false, deferred: false, key: None, per_row: None, .. } = d else { return false };
        let ExprKind::Omit { e: x, .. } = &e.k else { return false };
        let ExprKind::Id(n) = &x.k else { return false };
        self.lookup(env, n).is_some_and(|b| b.kind == Kind::Val)
    }
    fn reg(&self, name: &str, b: &Bind, writer: bool) -> S {
        let mut kv = vec![("get", id(b.js.clone()))];
        if writer {
            kv.push(("w", id(b.w.clone().unwrap())));
        }
        sexpr(rtc("reg", vec![str(name), obj(kv)]))
    }
    fn value(&mut self, d: &Decl, env: Env) -> R<Vec<S>> {
        if let Decl::Provide { name, e, .. } = d {
            let b = if let ExprKind::Id(n) = &e.k { self.lookup(env, n) } else { None };
            let src = b.as_ref().filter(|b| b.kind == Kind::Src);
            let mut out = if src.is_some() { vec![] } else { self.hoist_all(&[e], env)? };
            let entry = match src {
                Some(b) => obj(vec![("get", id(b.js.clone())), ("w", id(b.w.clone().unwrap()))]),
                None => {
                    let x = self.expr(e, env, &reactive())?;
                    obj(vec![("get", rtc("memo", vec![E::Null, thunk(x)]))])
                }
            };
            let c = self.reference(name, env, &reactive())?;
            out.push(sexpr(rtc("provide", vec![c, entry])));
            return Ok(out);
        }
        let name = d.name().unwrap();
        let b = self.frames[env].vars.get(name).unwrap().clone();
        let before = self.hoist_seq;
        let mut out = match d {
            Decl::Source { question: true, init, .. } => self.hoist(Some(name), init, env, true)?,
            Decl::Eq { e, .. } if !matches!(&e.k, ExprKind::Draft { .. }) => {
                self.updater_closure(name, e, env);
                let mut v = self.hoist(Some(name), e, env, true)?;
                v.append(&mut self.hoist_catches(name, e, env)?);
                v
            }
            _ => vec![],
        };
        // CP-4c: registration by name is for conformance only. An app
        // still associates non-tail awaits with their accessor for refresh.
        let register = !self.by_source || self.hoist_seq != before;
        out.append(&mut self.value1(d, env, &b, register)?);
        Ok(out)
    }
    /// 07 §3 / R-1: each `await` that is not the equation's result is its own async memo, asked only while the conditions that
    /// reach it hold (E-11, awaits.rs); the equation reads it where the `await` was.
    /// AC-4, `refresh f`: whether a call says what it asks as it is made.
    fn asks(&self, e: &Expr, f: &Expr, env: Env) -> bool {
        let asked = self.asked.contains(&std::ptr::from_ref(e));
        match &f.k {
            ExprKind::Member { o, .. } => asked && matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|b| b.props)),
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|b| b.asks == Some(Asks::Always) || asked && (b.asks.is_some() || b.kind == Kind::Fn)),
            _ => false,
        }
    }
    fn hoist(&mut self, name: Option<&str>, e: &Expr, env: Env, tail: bool) -> R<Vec<S>> {
        let mut out = vec![];
        let later = self.later;
        for h in non_tail_awaits(e, tail, later) {
            let v = format!("a${}${}", name.unwrap_or(""), self.hoist_seq);
            self.hoist_seq += 1;
            let mut guards = vec![];
            for g in &h.guards {
                let x = self.expr(g.e, env, &reactive())?;
                guards.push(if g.nullish { bin("==", x, E::Null) } else if g.neg { not(x) } else { x });
            }
            // a call that answers later (07 §3): the memo returns its promise, as `u = load(id)`'s does
            let (inner, init, stream): (&Expr, &Option<Box<Expr>>, bool) = match &h.node.k {
                ExprKind::Await { e: inner, init, stream } => (inner, init, *stream),
                _ => (h.node, &None, true),
            };
            if matches!(h.node.k, ExprKind::Await { .. }) { self.asked.insert(inner); }
            let body0 = self.expr(inner, env, &Ctx { tail: true, ..Ctx::default() })?;
            let body = if stream { body0 } else { rtc("awaited", vec![body0]) };
            self.hoisted.insert(h.node as *const Expr, v.clone());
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
            }
        }
        Ok(out)
    }
    /// R-f-4: each catch inside an equation gets one boundary, made once beside it (awaits.rs `inner_catches`).
    fn hoist_catches(&mut self, name: &str, e: &Expr, env: Env) -> R<Vec<S>> {
        let mut out = vec![];
        let later = self.later;
        for h in inner_catches(e, later) {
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
            self.hoisted_catch.insert(h.node as *const Expr, v.clone());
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
    fn value1(&mut self, d: &Decl, env: Env, b: &Bind, register: bool) -> R<Vec<S>> {
        let prev = |out: &mut Vec<S>| {
            if let Some(p) = &b.prev {
                out.push(konst(p.clone(), rtc("pre", vec![id(b.js.clone())])));
            }
        };
        let pair = || Pat::Arr(vec![b.js.clone(), b.w.clone().unwrap()]);
        match d {
            Decl::Source { name, init, question: false, key, .. } => {
                let x = self.expr(init, env, &reactive())?;
                // E-4 (f22): a seed with a `peek` in it is read by a memo of its own, so a value still pending where the source is
                // declared waits there rather than in the body creating it (rt-web.ts `seeding`)
                let mut args = vec![str(name.clone()), rtc(if peeks(init) { "seed" } else { "untrack" }, vec![thunk(x)])];
                if self.u.optimistic.contains(name) {
                    args.push(E::Bool(true)); // AC-3: a guess over a writable — an optimistic layer derived from it
                } else if key.is_some() {
                    args.push(E::Bool(false));
                }
                if let Some(k) = key {
                    args.push(str(k.clone())); // ST-4a: a new value written to it is reconciled by its key
                }
                let mut out = vec![S::Const(pair(), rtc("source", args))];
                if register { out.push(self.reg(name, b, true)); }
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
                let mut out = vec![S::Const(pair(), rtc("question", args))];
                if register { out.push(self.reg(name, b, true)); }
                prev(&mut out);
                Ok(out)
            }
            // RG-2d: the row fn instantiated once per element
            Decl::Eq { name, e, per_row: Some(pr), .. } => {
                let inner = self.new_env(Some(env));
                let item = mg(&pr.elem);
                self.set(inner, &pr.elem, val(item.clone()));
                let xs = self.expr(&pr.xs, env, &reactive())?;
                let v = self.instantiate(e, inner)?;
                let mut out = vec![konst(b.js.clone(), rtc("rows", vec![str(name.clone()), thunk(xs), arrow(&[item.as_str()], v)]))];
                if register { out.push(self.reg(name, b, false)); }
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
                let mut out = vec![S::Const(pair(), rtc("question", args))];
                if register { out.push(self.reg(name, b, true)); }
                prev(&mut out);
                Ok(out)
            }
            // RG-4b: a stable rest view, bound once; a conformance read sees it through an accessor
            Decl::Eq { name, e, .. } if b.kind == Kind::Val && matches!(e.k, ExprKind::Omit { .. }) => {
                let mut out = vec![konst(b.js.clone(), self.expr(e, env, &reactive())?)];
                if register { out.push(sexpr(rtc("reg", vec![str(name.clone()), obj(vec![("get", thunk(id(b.js.clone())))])]))); }
                Ok(out)
            }
            Decl::Eq { name, e, key, deferred, .. } => {
                let fin = |mut out: Vec<S>, g: &Self| {
                    if register { out.push(g.reg(name, b, false)); }
                    prev(&mut out);
                    Ok(out)
                };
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
                // RG-6: bind a returned factory once, preserving a native
                // accessor or exposing a constant accessor for a host result.
                if let Some(setup) = self.setups.get(&(e as *const Expr)).copied() {
                    let value = rtc("untrack", vec![thunk(self.expr(e, env, &reactive())?)]);
                    if setup == Setup::Native {
                        return fin(vec![konst(b.js.clone(), bin("??", value, thunk(undef())))], self);
                    }
                    let raw = format!("__setup${}", b.js);
                    return fin(vec![konst(raw.clone(), value), konst(b.js.clone(), thunk(id(raw)))], self);
                }
                if let ExprKind::Call { f, .. } = &e.k {
                    if let ExprKind::Id(fname) = &f.k {
                        if self.lookup(env, fname).is_some_and(|x| x.kind == Kind::Ifn) {
                            // E-4 (2026-12-14, after review): given a value that may be pending as the component is set up,
                            // made by `__rt.instance` once it answers (as a JS setup call is); its result is the fn's
                            // accessor, read through it
                            if self.waiting_instance(e, env) {
                                let (callee, args) = self.instantiate_parts(e, env)?;
                                let inst = format!("__inst${}", b.js);
                                let make = arrow(&["__a"], call(callee, vec![E::Spread(Box::new(id("__a")))]));
                                let ia = vec![thunk(E::Arr(args)), make];
                                return fin(vec![konst(inst.clone(), rtc("instance", ia)), konst(b.js.clone(), rtc("made", vec![id(inst)]))], self);
                            }
                            let v = self.instantiate(e, env)?;
                            return fin(vec![konst(b.js.clone(), v)], self);
                        }
                    }
                }
                if let Some(mut fx) = self.foreign(e, env, &b)? {
                    if b.kind == Kind::Comp {
                        if !self.by_source { fx.push(sexpr(rtc("reg", vec![str(name.clone()), obj(vec![("value", id(b.js.clone()))])]))); }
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
                    // a matching rejection is an answer (R-f-4): caught where it is awaited, not by the boundary
                    let body = if matches!(ce.k, ExprKind::Await { .. }) {
                        rtc("settle", vec![x, arrow(&["__e"], rtc("isA", vec![id("__e"), cls.clone()])), arrow(&[&pn], a.clone())])
                    } else {
                        x
                    };
                    let out = vec![
                        konst(i.clone(), rtc("memo", vec![str(name.clone()), arrow(&["__prev"], body), lv])),
                        konst(
                            b.js.clone(),
                            rtc(
                                "catchMemo",
                                // its memo last: what `refresh` re-asks (AC-4)
                                vec![thunk(call(id(i.clone()), vec![])), arrow(&["__e"], rtc("isA", vec![id("__e"), cls])), arrow(&[&pn], a), id(i)],
                            ),
                        ),
                    ];
                    return fin(out, self);
                }
                let x = self.expr(e, env, &Ctx { tail: true, self_: Some(name.clone()), ..Ctx::default() })?;
                // H-9: a named probe of a path is the same read as an inline
                // one. A memo in between can stay on the held verdict, even
                // when only that path's own question is still being probed.
                if let (ExprKind::Pending(probe), false) = (&e.k, deferred) {
                    let path = if let ExprKind::Latest(x) = &probe.k { x } else { probe };
                    if matches!(path.k, ExprKind::Id(_)) || crate::reads::keyed_path(path) {
                        return fin(vec![konst(b.js.clone(), thunk(x))], self);
                    }
                }
                let lv = self.loading_value(e, env)?;
                fin(vec![konst(b.js.clone(), rtc(if *deferred { "deferred" } else { "memo" }, vec![str(name.clone()), arrow(&["__prev"], x), lv]))], self)
            }
            _ => fail("unreachable"),
        }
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
                    ExprKind::Await { e, .. } if !g.hoisted.contains_key(&(x as *const Expr)) && g.client_call(e, env) => return true,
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
        fn find<'a>(g: &Gen, n: Node<'a>) -> Option<&'a Expr> {
            if let Node::E(x) = n {
                // A lifted flight owns its first paint. Its consumer may have a different type.
                if g.hoisted.contains_key(&(x as *const Expr)) { return None; }
                match &x.k {
                    ExprKind::Fn { .. } => return None,
                    ExprKind::Await { init: Some(i), .. } => return Some(i),
                    _ => {}
                }
            }
            children(n, true).into_iter().find_map(|c| find(g, c))
        }
        Ok(match find(self, Node::E(e)) {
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
                    let x = self.expr(first(e), env, &reactive())?;
                    out.push(if std::ptr::eq(first(e), e) { konst(mg(name), x) } else { S::Let(mg(name), Some(x)) });
                }
                StmtKind::Expr(e) => { let x = self.expr(e, env, &reactive())?; out.push(sexpr(given(s, x))) }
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
    fn makes_instance(&self, params: &[crate::ast::Param], decls: &[Decl], tail: &Expr) -> bool {
        instantiates(params, decls, tail) && !self.calculations.contains(&(tail as *const Expr))
    }
    fn fn_decl(&mut self, d: &Decl, env: Env) -> R<S> {
        let Decl::Fn { name, params, decls, tail, row, .. } = d else { unreachable!() };
        self.asked.insert(tail);
        let inner = self.new_env(Some(env));
        for p in params {
            self.set(inner, &p.name, bind(if p.r#ref { Kind::Acc } else { Kind::Val }, mg(&p.name)));
        }
        let ps: Vec<P> = params.iter().map(|p| if p.rest { P::Rest(mg(&p.name)) } else { P::Id(mg(&p.name)) }).collect();
        // E-9b (2026-12-13): a `ref` parameter takes a getter or a value. An RX caller passes an accessor; a JS caller
        // of the module (packages.md, "What ships") may pass either, as Solid libraries' `MaybeGetter` does, or leave an
        // optional one out — the body reads it through `__rt.refArg`, which keeps a function and wraps anything else.
        // (A `ref` parameter makes every call an instantiation, so only the instantiating body below has one.)
        let refs: Vec<S> = params.iter().filter(|p| p.r#ref && !p.rest).map(|p| S::Expr(E::Assign("=", Box::new(id(mg(&p.name))), Box::new(rtc("refArg", vec![id(mg(&p.name))]))))).collect();
        let instance = *row || self.makes_instance(params, decls, tail);
        let fields = tail.factory_fields();
        let mut body;
        if !instance {
            body = Vec::with_capacity(decls.len() + 1);
            // E-7/8: forward references and undemanded branches work as in
            // any equation. Share each local within just this call.
            for d in decls {
                if let Decl::Eq { name, .. } = d { self.set(inner, name, bind(Kind::Acc, mg(name))); }
            }
            for d in decls {
                let Decl::Eq { name, e, .. } = d else { unreachable!() };
                let local = rtc("local", vec![thunk(self.expr(e, inner, &reactive())?)]);
                body.push(S::At(d.line(), Box::new(konst(mg(name), local))));
            }
            if decls.is_empty() || fields.is_none() {
                body.push(S::Return(Some(self.expr(tail, inner, &Ctx { tail: true, ..reactive() })?)));
                return Ok(S::Func(Func { name: Some(mg(name)), params: ps, directives: vec![], body, is_async: false, generator: false }));
            }
        } else {
            body = self.block0(decls, &[], inner, None)?;
            strip_return_null(&mut body);
            body.splice(0..0, refs);
        }
        // Reuse named accessors. An instance memoizes each other non-path
        // field (RG-6d). A calculation reads all fields in this call (E-9).
        if let Some(fields) = fields {
            // E-13: a computed key is its import's value, read once here, where the instance is made
            let mut computed: HashMap<&str, E> = HashMap::new();
            if let ExprKind::Rec(fs) = &tail.k {
                for f in fs {
                    if let crate::ast::Field::Kv { key, computed: Some(c), .. } = f { computed.insert(key.as_str(), self.expr(c, inner, &reactive())?); }
                }
            }
            let key_of = |key: &str| match computed.get(key) { Some(c) => c.clone(), None => str(key.to_string()) };
            let mut props = vec![];
            for (&key, &v) in &fields {
                let binding = if let ExprKind::Id(n) = &v.k { self.lookup(inner, n) } else { None };
                // RG-6d: a field that only reads a path (`store.errors.value`) is read where it is read, as fresh as
                // what it reads: a memo would add nothing but a value held until Solid's next flush (G-f1)
                let get = match binding {
                    Some(b) if matches!(b.kind, Kind::Acc | Kind::Src) => id(b.js),
                    _ if !instance || is_path(v) => thunk(self.expr(v, inner, &reactive())?),
                    _ => rtc("memo", vec![E::Null, thunk(self.expr(v, inner, &reactive())?)]),
                };
                props.push(Prop::Kv(match computed.get(key) { Some(c) => Key::Computed(Box::new(c.clone())), None => Key::Str(key.to_string()) }, get));
            }
            let names = || E::Arr(fields.keys().map(|key| key_of(key)).collect());
            let result = if instance { rtc("lazy", vec![E::Obj(props), names(), names()]) }
                else { rtc("localRecord", vec![E::Obj(props)]) };
            body.push(S::Return(Some(result)));
            return Ok(S::Func(Func { name: Some(mg(name)), params: ps, directives: vec![], body, is_async: false, generator: false }));
        }
        let tb = if let ExprKind::Id(n) = &tail.k { self.lookup(inner, n) } else { None };
        let t = match tb {
            Some(tb) if matches!(tb.kind, Kind::Acc | Kind::Src) => id(tb.js),
            // RG-6a: a function result is made once: making a closure reads nothing, so a memo of it could never change
            // and would only make a JS caller's one read in a component body a strict read (useNavigate's)
            None if matches!(tail.k, ExprKind::Fn { .. }) => {
                body.push(konst("__result", self.expr(tail, inner, &reactive())?));
                thunk(id("__result"))
            }
            _ => rtc("memo", vec![E::Null, thunk(self.expr(tail, inner, &reactive())?)]),
        };
        body.push(S::Return(Some(t)));
        Ok(S::Func(Func { name: Some(mg(name)), params: ps, directives: vec![], body, is_async: false, generator: false }))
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
            ExprKind::Call { f, args, .. } => {
                let ExprKind::Id(fname) = &f.k else { return Ok(None) };
                let Some(fb) = self.lookup(env, fname).filter(|x| x.kind == Kind::Jfn) else { return Ok(None) };
                let refs: Vec<bool> = fb.f.as_ref().unwrap().refs.clone();
                let sigs: Vec<bool> = fb.f.as_ref().unwrap().sigs.clone();
                let mut out = vec![];
                for (i, a) in args.iter().enumerate() {
                    if sigs.get(i).copied().unwrap_or(false) {
                        // MO-10h: a signal of the value, read once
                        out.push(rtc("signal", vec![rtc("untrack", vec![thunk(self.expr(a, env, &reactive())?)])]));
                        continue;
                    }
                    if !refs.get(i).copied().unwrap_or(false) {
                        out.push(rtc("untrack", vec![thunk(self.expr(a, env, &reactive())?)]));
                        continue;
                    }
                    if let ExprKind::Id(n) = &a.k {
                        if let Some(ab) = self.lookup(env, n).filter(|ab| matches!(ab.kind, Kind::Acc | Kind::Src)) {
                            out.push(id(ab.js));
                            continue;
                        }
                    }
                    out.push(rtc("memo", vec![E::Null, thunk(self.expr(a, env, &reactive())?)]));
                }
                // E-4 (2026-12-14): a value argument that peeks may peek a value still pending in an ancestor's
                // `await`; the arguments are then read by a memo of their own and the instance made by its first
                // reader, under its component, as a peeking seed is (`__rt.instance`, f22)
                // …and (2026-12-14, after review) a result with `ref` parts too: each part read through the instance
                // once it is made (`__inst$x`, which the view waits on)
                if self.waiting_instance(e, env) {
                    let inst = format!("__inst${}", b.js);
                    let invoke = call(id(fb.js.clone()), vec![E::Spread(Box::new(id("__a")))]);
                    let make = arrow(&["__a"], if fb.cleanup { rtc("acquire", vec![thunk(invoke), str("setup")]) } else { invoke });
                    // (2026-12-15, third review) the arguments as written, evaluated once by the instance's memo, which
                    // tracks what they read (ref/compile/setup-first.ts): no second, syntactic list of pending reads
                    let ia = vec![thunk(E::Arr(out)), make];
                    let made = konst(inst.clone(), rtc("instance", ia));
                    let through = |k: E, p: Part| {
                        let v = E::Index(Box::new(call(id(inst.clone()), vec![])), Box::new(k), false);
                        thunk(if p == Part::Ref { call(v, vec![]) } else { v })
                    };
                    let whole = match fb.shape.as_ref().unwrap() {
                        FShape::Part(Part::Ref) => rtc("made", vec![id(inst.clone())]),
                        sh if !sh.has_ref() => id(inst.clone()),
                        FShape::Items(items) => {
                            let keys: Vec<E> = (0..items.len()).map(|i| E::Num(i as f64)).collect();
                            rtc("lazy", vec![E::Obj(items.iter().enumerate().map(|(i, p)| Prop::Kv(Key::Str(i.to_string()), through(E::Num(i as f64), *p))).collect()), E::Arr(keys.clone()), E::Arr(keys)])
                        }
                        FShape::Fields(fields) => {
                            let keys: Vec<E> = fields.iter().map(|(k, _)| str(k.clone())).collect();
                            rtc("lazy", vec![E::Obj(fields.iter().map(|(k, p)| Prop::Kv(Key::Str(k.clone()), through(str(k.clone()), *p))).collect()), E::Arr(keys.clone()), E::Arr(keys)])
                        }
                        FShape::Part(_) | FShape::Comp => id(inst.clone()),
                    };
                    return Ok(Some(vec![made, konst(b.js.clone(), whole)]));
                }
                // R-f (2026-12-14): at module setup the call runs as at a JS module's top level, outside hydration's
                // snapshot capture (rt-web.ts `moduleHost`); its arguments are made before it
                let made = if self.frames[env].parent.is_none() { rtc("moduleHost", vec![id(fb.js.clone()), E::Arr(out)]) } else { call(id(fb.js.clone()), out) };
                let made = if fb.cleanup { rtc("acquire", vec![thunk(made), str("setup")]) } else { made };
                // MO-11f: the component the factory hands back
                if fb.shape == Some(FShape::Comp) {
                    return Ok(Some(vec![konst(b.js.clone(), made)]));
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
                Ok(Some(vec![konst(r.clone(), made), konst(b.js.clone(), whole)]))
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
    /// E-4 (2026-12-14): `x = f(…)` over a declared primitive, in a component or fn, with a value argument that may be
    /// pending as the component is set up (`note_pends`): made once its arguments have answered (`__rt.instance`, f22),
    /// a result with `ref` parts as one without (2026-12-14, after review: its parts are read through the instance).
    fn waiting_instance(&self, e: &Expr, env: Env) -> bool {
        let ExprKind::Call { f, args, .. } = &e.k else { return false };
        let ExprKind::Id(fname) = &f.k else { return false };
        // (2026-12-14, after review) an RX fn that instantiates is a setup call too: its value parameters are read as it is made
        if let Some(ib) = self.lookup(env, fname).filter(|x| x.kind == Kind::Ifn) {
            let Some(fun) = ib.f.as_ref() else { return false };
            let fixed = fun.refs.len() - usize::from(fun.rest);
            return self.frames[env].parent.is_some() && args.iter().enumerate().any(|(i, a)| !(i < fixed && fun.refs[i]) && !self.proven_settled(a, env));
        }
        let Some(fb) = self.lookup(env, fname).filter(|x| x.kind == Kind::Jfn) else { return false };
        let plain = matches!(fb.shape.as_ref(), Some(FShape::Part(_) | FShape::Items(_) | FShape::Fields(_)));
        // (2026-12-14, after review) any value argument that reads a value that may be pending as the component is set up
        // (`note_pends`): an alias of a prop, an instance made from one, an `await` — not only a `peek` of a prop itself.
        // A `ref` argument is a memo the library reads, not a read here.
        let refs = fb.f.as_ref().map(|f| f.refs.clone()).unwrap_or_default();
        plain && self.frames[env].parent.is_some() && args.iter().enumerate().any(|(i, a)| !refs.get(i).copied().unwrap_or(false) && !self.proven_settled(a, env))
    }
    /// E-4 (2026-12-15, runtime-first): a setup call is made by `__rt.instance` (its arguments evaluated once, as written, by a
    /// memo that waits for what they read: ref/compile/setup-first.ts) unless every value argument is *proven settled*. That
    /// is a closure property, not a list of shapes: an expression is settled when it holds no `await` and no context read
    /// (`use`) anywhere — closures' bodies included — and every name it mentions freely is settled. A block's settled names
    /// are found here, as a least fixpoint: an equation, a source's seed or a local `fn` (its tail and its own declarations,
    /// its parameters and locals shadowing) all of whose mentions are settled, a JS import declared `pure` (a declared
    /// fact: a pure function answers from its arguments alone, so it cannot call back into what it was handed before) and an
    /// action (its reads are snapshots, which answer a pending value rather than wait for it). A prop, a parameter, an `.rx`
    /// import, a component, a context, an instance and any other JS name are never
    /// settled: what they read, or what calling them reads, is not known here. Being wrong in that direction costs a memo,
    /// never a call; the old analysis listed the shapes through which a pending read may be reached (aliases, record fields,
    /// choices, local callers) and missed the rest (`factory()()`, `factory().get()`, `o.get.call(null)`), which hung.
    fn note_settled(&mut self, decls: &[Decl], env: Env) {
        for d in decls {
            if let Some(n) = d.name() {
                self.frames[env].declared.insert(n.to_string());
            }
            // an action: calling it reads by snapshots (σ, H-10), which answer a pending value rather than wait for it
            if let Decl::Action { name, .. } = d {
                self.frames[env].settled.insert(name.clone());
            }
            if let Decl::Import { type_only: false, names, resolved, pure, declared_pure, .. } = d {
                for n in names {
                    self.frames[env].declared.insert(n.alias.clone());
                    if resolved.is_none() && (*pure || declared_pure.as_ref().is_some_and(|p| p.contains(&n.name))) {
                        self.frames[env].settled.insert(n.alias.clone());
                    }
                }
            }
        }
        loop {
            let mut grew = false;
            for d in decls {
                let (name, ok) = match d {
                    Decl::Eq { name, e, .. } => (name, self.frames[env].settled.contains(name) || self.proven_settled(e, env)),
                    Decl::Source { name, init, .. } => (name, self.frames[env].settled.contains(name) || self.proven_settled(init, env)),
                    Decl::Fn { name, params, decls: inner, tail, .. } => {
                        if self.frames[env].settled.contains(name) {
                            continue;
                        }
                        let mut bound: HashSet<String> = params.iter().map(|p| p.name.clone()).collect();
                        bound.extend(inner.iter().filter_map(|x| x.name().map(str::to_string)));
                        let ok = std::iter::once(tail)
                            .chain(inner.iter().filter_map(|x| match x {
                                Decl::Eq { e, .. } => Some(e),
                                Decl::Source { init, .. } => Some(init),
                                _ => None,
                            }))
                            .all(|x| self.settled_under(x, env, &bound))
                            && inner.iter().all(|x| matches!(x, Decl::Eq { .. } | Decl::Source { .. }));
                        (name, ok)
                    }
                    _ => continue,
                };
                if ok && self.frames[env].settled.insert(name.clone()) {
                    grew = true;
                }
            }
            if !grew {
                break;
            }
        }
    }
    /// E-4 (2026-12-15, runtime-first): whether evaluating `e` where it stands, and calling anything reachable from what it
    /// answers, reads nothing that may still be pending (`note_settled`)
    fn proven_settled(&self, e: &Expr, env: Env) -> bool {
        self.settled_under(e, env, &HashSet::new())
    }
    fn settled_under(&self, e: &Expr, env: Env, bound: &HashSet<String>) -> bool {
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                if matches!(x.k, ExprKind::Await { .. } | ExprKind::Use(_)) {
                    return false;
                }
            }
            stack.extend(children(n, true));
        }
        let mut names = IndexSet::new();
        free_names(e, bound, &mut names);
        names.iter().all(|n| self.settled_name(env, n.strip_prefix("pre:").unwrap_or(n)))
    }
    /// E-4: a name, as bound where it is read, proven settled (`note_settled`); an unbound name is a builtin of the prelude
    /// (settled) or a JS global (not known)
    fn settled_name(&self, env: Env, n: &str) -> bool {
        let mut at = Some(env);
        while let Some(i) = at {
            let f = &self.frames[i];
            if f.settled.contains(n) {
                return true;
            }
            if f.declared.contains(n) || f.vars.contains_key(n) {
                return false;
            }
            at = f.parent;
        }
        builtin(n)
    }
    fn instantiate(&mut self, e: &Expr, env: Env) -> R<E> {
        let (callee, args) = self.instantiate_parts(e, env)?;
        Ok(call(callee, args))
    }
    fn instantiate_parts(&mut self, e: &Expr, env: Env) -> R<(E, Vec<E>)> {
        let ExprKind::Call { f, args, .. } = &e.k else { unreachable!() };
        let ExprKind::Id(fname) = &f.k else { unreachable!() };
        let b = self.lookup(env, fname).unwrap();
        let mut out = vec![];
        let fun = b.f.as_ref().unwrap();
        let fixed = fun.refs.len() - usize::from(fun.rest);
        for (i, r#ref) in fun.refs[..fixed].iter().enumerate() {
            let Some(a) = args.get(i) else {
                // E-9: even an omitted ref is an equation in the callee.
                out.push(if *r#ref { thunk(undef()) } else { undef() });
                continue;
            };
            if *r#ref {
                if let ExprKind::Id(n) = &a.k {
                    if let Some(ab) = self.lookup(env, n).filter(|ab| matches!(ab.kind, Kind::Acc | Kind::Src)) {
                        out.push(id(ab.js));
                        continue;
                    }
                }
                out.push(rtc("memo", vec![E::Null, thunk(self.expr(a, env, &reactive())?)]));
            } else {
                out.push(rtc("untrack", vec![thunk(self.expr(a, env, &reactive())?)]));
            }
        }
        if fun.rest {
            for a in args.iter().skip(fixed) {
                let value = match &a.k { ExprKind::Spread(x) => x.as_ref(), _ => a };
                let snapshot = rtc("untrack", vec![thunk(self.expr(value, env, &reactive())?)]);
                out.push(if matches!(a.k, ExprKind::Spread(_)) { E::Spread(Box::new(snapshot)) } else { snapshot });
            }
        }
        Ok((id(b.js), out))
    }
    fn component(&mut self, d: &Decl, env: Env) -> R<S> {
        let Decl::Component { name, props, decls, view, .. } = d else { unreachable!() };
        let inner = self.new_env(Some(env));
        self.set(inner, props, Bind { props: true, ..val(mg(props)) });
        let body = self.block(decls, view, inner, None, true)?;
        Ok(S::Func(Func { name: Some(cm(name)), params: vec![P::Id(mg(props))], directives: vec![], body, is_async: false, generator: false }))
    }

    // ---- expressions
    /// MO-10i (2026-11-22): a closure bound to `name` that the module gives, by that name, to a call that hands the
    /// position a draft (`setTodos(up)`) is that callback: its parameters there are the draft's (the checker holds the
    /// name to that use alone, `check::updater_positions`).
    fn updater_closure(&mut self, name: &str, e: &Expr, env: Env) {
        let ExprKind::Fn { params, .. } = &e.k else { return };
        if params.is_empty() {
            return;
        }
        let mut found: Option<Vec<usize>> = None;
        for (callee, i) in self.arg_calls.get(name).cloned().unwrap_or_default() {
            let Some(ps) = self.lookup(env, &callee).and_then(|b| b.drafts.iter().find(|(j, _)| *j == i).map(|(_, ps)| ps.clone())) else { continue };
            match &found {
                None => found = Some(ps),
                Some(f) if *f == ps => {}
                Some(_) => return,
            }
        }
        if let Some(ps) = found {
            self.draft_closures.insert(e as *const Expr, ps);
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
            ExprKind::Index { o, i, .. } => (o, crate::reads::lit_key(i)),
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
        // 07 §3: a lifted call that answers later
        if !ctx.imp && matches!(e.k, ExprKind::Call { .. }) {
            if let Some(v) = self.hoisted.get(&(e as *const Expr)) {
                return Ok(call(id(v.clone()), vec![]));
            }
        }
        // EF-7c: a function handed by name to a declared `() => void` callback parameter goes as its void twin
        if self.void_args.remove(&(e as *const Expr)) {
            let x = self.expr(e, env, ctx);
            self.void_args.insert(e as *const Expr);
            return Ok(rtc("voided", vec![x?]));
        }
        if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) {
            if let Some((o, field)) = crate::reads::method_callee(e) {
                if let ExprKind::Id(n) = &o.k {
                    if field == "currentTarget" {
                        if let Some((name, used)) = self.lookup(env, n).and_then(|b| b.target) {
                            used.set(true);
                            return Ok(rtc("untrack", vec![id(name)]));
                        }
                    }
                }
            }
        }
        // SC-2: snapshot the getter as well as the object. A method needs
        // its receiver, so keep the complete call inside the same scope.
        // Never lift a yield/await into the synchronous closure.
        if ctx.imp && !ctx.untracked && (matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Use(_))
            || matches!(&e.k, ExprKind::Call { f, .. } if matches!(f.k, ExprKind::Member { .. } | ExprKind::Index { .. })))
            && !Sub::E(e).awaits()
        {
            let read = self.expr(e, env, &Ctx { untracked: true, ..ctx.clone() })?;
            return Ok(rtc("untrack", vec![thunk(read)]));
        }
        let x = self.expr0(e, env, ctx)?;
        if !self.raw.contains(&(e as *const Expr)) && self.draft_chain(e, env) {
            // a JS fn called with a read of a draft is lent a copy (in a development build one that refuses to be
            // changed: a change to it would be lost, MO-10i); its `draft` parameters are given the draft itself (`raw`)
            if let Some(to) = self.lent.get(&(e as *const Expr)) {
                return Ok(rtc("lend", vec![x, str(to.clone())]));
            }
            return Ok(rtc("copy", vec![x]));
        }
        Ok(x)
    }
    fn expr0(&mut self, e: &Expr, env: Env, ctx: &Ctx) -> R<E> {
        let sub = Ctx { tail: false, ..ctx.clone() };
        Ok(match &e.k {
            ExprKind::Lit(l) => lit(l),
            ExprKind::Id(n) => self.reference(n, env, ctx)?,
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
            ExprKind::Peek(x) => rtc("untrack", vec![thunk(self.expr(x, env, &sub)?)]),
            // RG-4b: Solid's live view
            ExprKind::Omit { e: x, keys } => rtc("omit", std::iter::once(self.expr(x, env, &sub)).chain(keys.iter().map(|k| Ok(str(k.clone())))).collect::<Result<Vec<_>, _>>()?),
            ExprKind::Await { e: x, stream, .. } => {
                if let Some(v) = self.hoisted.get(&(e as *const Expr)) {
                    return Ok(call(id(v.clone()), vec![]));
                }
                if ctx.imp {
                    let mut y = self.expr(x, env, &sub)?;
                    if ctx.gen && ctx.pass_through != Some(e) && ctx.held.as_ref().is_some_and(|h| h.contains(&std::ptr::from_ref(x.as_ref()))) { y = call(dot(id("__h"), "take"), vec![y]); }
                    return Ok(if ctx.pass_through == Some(e) {
                        rtc("awaited", vec![y])
                    } else if ctx.gen {
                        E::Yield(Box::new(rtc("awaited", vec![y])))
                    } else if ctx.is_async {
                        E::Await(Box::new(rtc("awaited", vec![y])))
                    } else {
                        y
                    });
                }
                if !ctx.tail {
                    return fail("`await` outside an equation's result position is not lowered yet");
                }
                self.asked.insert(&**x);
                // the memo returns the flight (R-1): a stream for `await*`, else its one answer
                let y = self.expr(x, env, &sub)?;
                if *stream {
                    y
                } else {
                    rtc("awaited", vec![y])
                }
            }
            // R-12: Solid's latest — of a value that never had one it throws, in a handler too (S-solid-28)
            ExprKind::Latest(x) => rtc("latest", vec![thunk(self.expr(x, env, &Ctx { imp: false, ..ctx.clone() })?)]),
            ExprKind::Pending(x) => rtc("isPending", vec![thunk(self.expr(x, env, &sub)?)]),
            ExprKind::If { c, t, f } => {
                self.raw.insert(&**c as *const Expr);
                let c = self.expr(c, env, &sub)?;
                let t = self.expr(t, env, ctx)?;
                let f = self.expr(f, env, ctx)?;
                E::Cond(Box::new(c), Box::new(t), Box::new(f))
            }
            // R-f-3
            ExprKind::Throw(x) => rtc("throw", vec![self.expr(x, env, &sub)?]),
            // R-f-4: over a sync value, or the tail await's promise/stream
            ExprKind::Catch { .. } if !ctx.imp && self.hoisted_catch.contains_key(&(e as *const Expr)) => call(id(self.hoisted_catch[&(e as *const Expr)].clone()), vec![]),
            ExprKind::Catch { e: x, name, classes, alt } => {
                if ctx.imp && Sub::E(x).awaits() {
                    return fail("`await … catch` inside an expression of imperative scope (AWAIT_IN_EXPRESSION, AC-1)");
                }
                let inner = self.new_env(Some(env));
                if let Some(n) = name {
                    self.set(inner, n, val(mg(n)));
                }
                let settle = !ctx.imp && ctx.tail && matches!(x.k, ExprKind::Await { .. });
                let body = self.expr(x, env, if settle { ctx } else { &sub })?;
                let cls = self.classes(classes.as_deref(), env)?;
                let a = self.expr(alt, inner, &sub)?;
                let p = name.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                let test = arrow(&["__e"], rtc("isA", vec![id("__e"), cls]));
                let fallback = arrow(&[&p], a);
                let body = if settle { rtc("settle", vec![body, test.clone(), fallback.clone()]) } else { body };
                rtc(if ctx.imp || settle { "tryCatch" } else { "catchRead" }, vec![thunk(body), test, fallback])
            }
            ExprKind::Tpl(parts) => {
                let mut xs = vec![];
                for p in parts {
                    xs.push(match p {
                        crate::ast::TplPart::Str(s) => str(s.clone()),
                        crate::ast::TplPart::Expr(x) => {
                            self.raw.insert(x as *const Expr);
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
            ExprKind::Member { o, p, .. } => {
                self.raw.insert(&**o as *const Expr);
                E::Member(Box::new(self.expr(o, env, &sub)?), p.clone(), true)
            }
            ExprKind::Index { o, i, .. } => {
                self.raw.insert(&**o as *const Expr);
                self.raw.insert(&**i as *const Expr); // a key is a primitive
                let o = self.expr(o, env, &sub)?;
                E::Index(Box::new(o), Box::new(self.expr(i, env, &sub)?), true)
            }
            // 07 CSS-5
            ExprKind::StyleMap { css, line } => self.class_map(css, *line)?,
            ExprKind::Call { f, args, opt, .. } => {
                // AC-6: Solid's until; the predicate is reactive scope
                if let (ExprKind::Id(n), Some(Expr { k: ExprKind::Fn { body, .. }, .. })) = (&f.k, args.first()) {
                    if n == "until" && self.lookup(env, "until").is_none() {
                        return Ok(rtc("until", vec![thunk(self.expr(body, env, &Ctx { dynamic: ctx.dynamic, ..Ctx::default() })?)]));
                    }
                }
                // EF-7, EF-8: Solid's own
                if let ExprKind::Id(n) = &f.k {
                    if (n == "onSettled" || n == "onFlush") && self.lookup(env, n).is_none() {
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
                        self.draft_closures.insert(a as *const Expr, ps);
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
                            self.draft_closures.entry(a as *const Expr).or_insert_with(|| (0..params.len()).collect());
                        }
                    }
                }
                let scalar = matches!(&f.k, ExprKind::Id(n) if crate::reads::SCALAR_BUILTINS.contains(&n.as_str()) && self.lookup(env, n).is_none());
                if own || scalar {
                    for a in args {
                        self.raw.insert(a as *const Expr);
                    }
                }
                // MO-10i (2026-11-22): a JS fn's `draft` parameter is given the draft itself; its other arguments are lent
                if let ExprKind::Id(n) = &f.k {
                    if let Some(b) = self.lookup(env, n).filter(|b| b.js_fn) {
                        for (i, a) in args.iter().enumerate() {
                            if b.draft_args.contains(&i) {
                                self.raw.insert(a as *const Expr);
                            } else {
                                self.lent.insert(a as *const Expr, n.clone());
                            }
                        }
                    }
                }
                self.raw.insert(&**f as *const Expr);
                let callee = if let ExprKind::Member { o, p, .. } = &f.k {
                    self.raw.insert(&**o as *const Expr);
                    E::Member(Box::new(self.expr(o, env, &sub)?), p.clone(), true)
                } else {
                    self.expr(f, env, &Ctx { untracked: true, ..sub.clone() })?
                };
                let mut xs = vec![];
                for a in args {
                    xs.push(self.expr(a, env, &sub)?);
                }
                let callee = if !ctx.imp && self.asks(e, f, env) { rtc("asks", vec![callee]) } else { callee };
                let called = E::Call(Box::new(callee), xs, *opt);
                // EF-5a: the only direct imperative Ifn call admitted by E-9
                // is a manual launch. Read its accessor once to get the cleanup.
                let result = if ctx.imp && matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|b| b.kind == Kind::Ifn)) {
                    rtc("detached", vec![thunk(call(called, vec![]))])
                } else { called };
                match self.cleanup.get(&(e as *const Expr)) {
                    // in an apply block, the effect's run it happens in takes it; anywhere else it is the program's
                    Some(apply) => rtc("acquire", if *apply { vec![thunk(result)] } else { vec![thunk(result), str("manual")] }),
                    None => result,
                }
            }
            ExprKind::Arr(items) => {
                let mut xs = vec![];
                for i in items {
                    xs.push(match &i.k {
                        ExprKind::Spread(x) => E::Spread(Box::new(self.expr(x, env, &sub)?)),
                        _ => self.expr(i, env, &sub)?,
                    });
                }
                E::Arr(xs)
            }
            ExprKind::Rec(fields) => {
                let mut ps = vec![];
                for f in fields {
                    ps.push(match f {
                        crate::ast::Field::Spread(x) => Prop::Spread(self.expr(x, env, &sub)?),
                        crate::ast::Field::Kv { key, v, computed: None } => Prop::Kv(Key::Str(key.clone()), self.expr(v, env, &sub)?),
                        // E-13: a computed key
                        crate::ast::Field::Kv { v, computed: Some(c), .. } => Prop::Kv(Key::Computed(Box::new(self.expr(c, env, &sub)?)), self.expr(v, env, &sub)?),
                    });
                }
                E::Obj(ps)
            }
            ExprKind::Fn { params, body, stmts, rest, ptypes, .. } => {
                let inner = self.params(env, params);
                // MO-10i: the parameters a library hands its draft
                if let Some(ds) = self.draft_closures.get(&(e as *const Expr)).cloned() {
                    for j in ds {
                        if let Some(p) = params.get(j) {
                            let mut b = val(mg(p));
                            b.draft = true;
                            self.set(inner, p, b);
                        }
                    }
                    self.raw.insert(&**body as *const Expr); // what the callback gives back is the library's
                }
                let ps: Vec<P> = params.iter().enumerate().map(|(i, p)| {
                    if *rest && i + 1 == params.len() { P::Rest(mg(p)) } else { P::Id(mg(p)) }
                }).collect();
                match stmts {
                    Some(ss) => {
                        // An ordinary async handler must not acquire an action hold.
                        let action = crate::infer::inferred_action(ss).is_some();
                        let gen = action || Sub::S(ss).awaits();
                        let keeps = self.keep_in(ss, params, env, ptypes);
                        // A terminal await whose only continuation returns
                        // its answer can hand the promise to the caller now.
                        let pass_through = match ss.as_slice() {
                            [.., stmt @ Stmt { k: StmtKind::Let { name, e, .. }, .. },
                              Stmt { k: StmtKind::Return(Some(Expr { k: ExprKind::Id(n), .. })), .. }]
                                if !action && name == n && !self.keeps.contains(&(stmt as *const Stmt)) => Some(e as *const Expr),
                            _ => None,
                        };
                        let body = self.handler(ss, inner, params, &Ctx { imp: true, gen, pass_through, dynamic: ctx.dynamic, effect: ctx.effect, ..Ctx::default() }, keeps)?;
                        if gen {
                            let f = E::Func(Box::new(Func { name: None, params: ps, directives: vec![], body, is_async: false, generator: true }));
                            rtc(if action { "action" } else { "task" }, vec![f])
                        } else { arrow_block(ps, body, false) }
                    }
                    None => {
                        let setup = matches!(&body.k, ExprKind::Call { f, .. } if matches!(&f.k, ExprKind::Id(n) if self.lookup(inner, n).is_some_and(|b| b.kind == Kind::Ifn)));
                        if !setup { self.target_params(inner, params); }
                        let b = if setup { self.instantiate(body, inner)? } else {
                            self.expr(body, inner, &Ctx { imp: ctx.imp, dynamic: ctx.dynamic, effect: ctx.effect, ..Ctx::default() })?
                        };
                        // SC-2d: a parameter a closure in the body reads later
                        let mut held: Vec<S> = self.fn_keeps.get(&(e as *const Expr)).map(|of| params.iter().enumerate()
                            .filter(|(i, p)| of.contains(*p) && !ptypes.get(*i).and_then(Option::as_deref).is_some_and(crate::infer::scalar_type))
                            .map(|(_, p)| sexpr(E::Assign("=", Box::new(id(mg(p))), Box::new(rtc("keep", vec![id(mg(p))]))))).collect()).unwrap_or_default();
                        if !setup { held.splice(..0, self.target_captures(inner, params)); }
                        if self.void_closures.contains(&(e as *const Expr)) {
                            // EF-7b: the declared callback answers void: the value is discarded here, not by the host
                            held.push(S::Expr(b));
                            arrow_block(ps, held, false)
                        } else if !setup && !held.is_empty() {
                            held.push(S::Return(Some(b)));
                            arrow_block(ps, held, false)
                        } else {
                            E::Arrow { params: ps, body: Body::Expr(Box::new(b)), is_async: false }
                        }
                    }
                }
            }
            ExprKind::Use(n) => rtc("useGet", vec![self.reference(n, env, &Ctx { dynamic: ctx.dynamic, ..Ctx::default() })?, id("__o")]),
            ExprKind::Bin { op, l, r } => {
                // MO-10i: an operator that makes a primitive keeps nothing of what it reads
                if !matches!(op.as_str(), "??" | "||" | "&&") {
                    self.raw.insert(&**l as *const Expr);
                    self.raw.insert(&**r as *const Expr);
                }
                let l = self.expr(l, env, &sub)?;
                let r = self.expr(r, env, &sub)?;
                match op.as_str() {
                    // 02 E-6a: against a written `null` or `undefined`, a loose test is JavaScript's own
                    "==" | "!=" if nothing(&l) || nothing(&r) => bin(if op == "==" { "==" } else { "!=" }, l, r),
                    "==" | "===" => rtc("eq", vec![l, r]),
                    "!=" | "!==" => not(rtc("eq", vec![l, r])),
                    op => bin(static_op(op), l, r),
                }
            }
            ExprKind::Un { op, e: x } => {
                self.raw.insert(&**x as *const Expr);
                E::Un(static_op(op), Box::new(self.expr(x, env, &sub)?))
            }
            ExprKind::Draft { .. } => return fail("a draft is an equation's whole expression"),
            ExprKind::Spread(x) => E::Spread(Box::new(self.expr(x, env, &sub)?)),
            ExprKind::ServerFn { .. } => undef(),
        })
    }
    fn reference(&mut self, name: &str, env: Env, ctx: &Ctx) -> R<E> {
        if ctx.effect && name.len() > 1 && name.starts_with('$') && name[1..].bytes().all(|b| b.is_ascii_digit()) {
            return Ok(E::Index(Box::new(id("$p")), Box::new(E::Num(name[1..].parse::<f64>().unwrap())), false));
        }
        let Some(b) = self.lookup(env, name) else {
            if name == PROMISE_ALL { return Ok(dot(id("Promise"), "all")); }
            if builtin(name) {
                return Ok(dot(id("__B"), name));
            }
            if ctx.dynamic {
                return Ok(if name == "log" {
                    dot(id("__B"), "log")
                } else if ctx.imp {
                    rtc("dget", vec![str(name)])
                } else {
                    rtc("dget", vec![str(name), E::Bool(true)])
                });
            }
            if name == "log" && ctx.imp {
                return Ok(dot(id("__B"), "log"));
            }
            return fail(format!("unbound {name}"));
        };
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
    /// SC-2d: the values this body keeps past an `await` or in a closure that runs later (`crate::kept`). Its parameters are
    /// copied as it starts; `stmts` copies each `let` and each loop's list.
    fn keep_in(&mut self, ss: &[Stmt], params: &[String], env: Env, types: &[Option<String>]) -> Vec<S> {
        let k = crate::kept::kept(ss, params, &|n| self.lookup(env, n).is_some(), false);
        // SAFETY: the statements of the program being emitted
        self.keeps.extend(k.sites.iter().filter(|s| !matches!(&unsafe { &***s }.k, StmtKind::Let { e, .. } | StmtKind::Expr(e) if crate::kept::flat(e))));
        self.fn_keeps.extend(k.fns);
        params.iter().enumerate().filter(|(i, p)| k.params.contains(*p) && !types.get(*i).and_then(Option::as_deref).is_some_and(crate::infer::scalar_type))
            .map(|(_, p)| sexpr(E::Assign("=", Box::new(id(mg(p))), Box::new(rtc("keep", vec![id(mg(p))]))))).collect()
    }
    fn kept(&self, s: &Stmt, x: E) -> E { if self.keeps.contains(&(s as *const Stmt)) { rtc("keep", vec![x]) } else { x } }
    // SC-4a. Allocate the capture only if a field read resolves to this
    // parameter, including reads in nested closures and through let aliases.
    fn target_params(&mut self, env: Env, params: &[String]) {
        for p in params {
            self.frames[env].vars.get_mut(p).unwrap().target = Some((format!("__target{}", self.target_ids), Default::default()));
            self.target_ids += 1;
        }
    }
    fn target_captures(&self, env: Env, params: &[String]) -> Vec<S> {
        let mut out = vec![];
        for p in params {
            if let Some((name, used)) = &self.frames[env].vars[p].target {
                if used.get() { out.push(konst(name.clone(), rtc("eventTarget", vec![id(mg(p))]))); }
            }
        }
        out
    }
    fn handler(&mut self, ss: &[Stmt], env: Env, params: &[String], ctx: &Ctx, keeps: Vec<S>) -> R<Vec<S>> {
        self.target_params(env, params);
        let body = self.stmts(ss, env, ctx, false)?;
        let mut out = self.target_captures(env, params);
        out.extend(keeps);
        out.extend(body);
        Ok(out)
    }
    fn stmts(&mut self, ss: &[Stmt], env0: Env, ctx: &Ctx, return_last: bool) -> R<Vec<S>> {
        if ctx.gen && ctx.held.is_none() {
            // AC-1o: a body that awaits owns the answers it holds
            let held = crate::awaits::held_answers(ss);
            let none = held.is_empty();
            let block = self.stmts(ss, env0, &Ctx { held: Some(held.into()), ..ctx.clone() }, return_last)?;
            return Ok(if none { block } else { vec![konst("__h", rtc("holds", vec![])), S::Try { block, param: None, handler: None, fin: Some(vec![sexpr(call(dot(id("__h"), "end"), vec![]))]) }] });
        }
        let own = |e: &Expr, x: E| if ctx.held.as_ref().is_some_and(|h| h.contains(&std::ptr::from_ref(e))) { call(dot(id("__h"), "own"), vec![x]) } else { x };
        let env = self.new_env(Some(env0));
        let sub = Ctx { tail: false, ..ctx.clone() };
        let mut out = vec![];
        for (i, s) in ss.iter().enumerate() {
            // AC-1 / R-f-4: a statement-level `await … catch` is a try around the await
            let c = match &s.k {
                StmtKind::Let { e: c @ Expr { k: ExprKind::Catch { e: inner, .. }, .. }, .. } | StmtKind::Expr(c @ Expr { k: ExprKind::Catch { e: inner, .. }, .. }) if matches!(&inner.k, ExprKind::Await { .. }) => Some(c),
                _ => None,
            };
            if let Some(Expr { k: ExprKind::Catch { e: ce, name: cn, classes, alt }, .. }) = c {
                let v = if let StmtKind::Let { name, .. } = &s.k { Some(mg(name)) } else { s.to.as_deref().map(mg) };
                let set = |x: E| match &v {
                    Some(v) => sexpr(E::Assign("=", Box::new(id(v.clone())), Box::new(x))),
                    None => sexpr(x),
                };
                let h = self.new_env(Some(env));
                if let Some(n) = cn {
                    self.set(h, n, val(mg(n)));
                }
                let ev = cn.as_ref().map(|n| mg(n)).unwrap_or("__e".into());
                if let (Some(v), None) = (&v, &s.to) {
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
                });
                if let Some(v) = &v {
                    if self.keeps.contains(&(s as *const Stmt)) { out.push(sexpr(E::Assign("=", Box::new(id(v.clone())), Box::new(rtc("keep", vec![id(v.clone())]))))); }
                    if let StmtKind::Let { name, .. } = &s.k { self.set(env, name, val(v.clone())); }
                }
                continue;
            }
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    let start = first(e); // 07 §5a: a local that changes is declared with the value it starts with
                    self.updater_closure(name, start, env);
                    let x = self.expr(start, env, &sub)?;
                    out.push(S::Let(mg(name), Some(own(e, self.kept(s, x)))));
                    let mut b = val(mg(name));
                    if let ExprKind::Id(n) = &e.k { b.target = self.lookup(env, n).and_then(|t| t.target); }
                    self.set(env, name, b);
                }
                StmtKind::Expr(e) => {
                    if s.to.is_none() { self.raw.insert(e as *const Expr); } // MO-10i: its value is dropped, or is the callback's result
                    let x = self.expr(e, env, &sub)?;
                    let x = if s.to.is_some() { given(s, own(e, self.kept(s, x))) } else { x };
                    out.push(if return_last && i == ss.len() - 1 { S::Return(Some(x)) } else { sexpr(x) });
                }
                StmtKind::Return(e) => {
                    let x = match e {
                        Some(e) => {
                            self.raw.insert(e as *const Expr); // MO-10i: a draft is named only in its own callback, whose result is the library's
                            Some(self.expr(e, env, &sub)?)
                        }
                        None => None,
                    };
                    out.push(S::Return(x));
                }
                StmtKind::Throw(e) => out.push(S::Throw(self.expr(e, env, &sub)?)),
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    let optimistic = matches!(&s.k, StmtKind::Optimistic { .. });
                    let mut keys = vec![];
                    for p in &target.path {
                        keys.push(match p {
                            PathSeg::Name(n) => str(n.clone()),
                            PathSeg::Expr(x) => {
                                self.raw.insert(x as *const Expr); // a key is a primitive
                                self.expr(x, env, &sub)?
                            }
                        });
                    }
                    let has_path = !keys.is_empty();
                    let keys = E::Arr(keys);
                    // MO-10i: a value written to a path of a draft goes straight back to the library
                    if !optimistic && has_path && !target.is_ctx() && self.lookup(env, &target.name).is_some_and(|b| b.draft) {
                        self.raw.insert(e as *const Expr);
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
                                    sexpr(E::Assign("=", Box::new(place.clone()), Box::new(E::Call(Box::new(v), vec![place], false)))),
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
                        call(dot(w, "path"), vec![keys, v])
                    } else {
                        call(dot(w, "set"), vec![v])
                    }));
                }
                StmtKind::Refresh(n) | StmtKind::Affects(n) => {
                    let get = match self.lookup(env, n) {
                        Some(b) if matches!(b.kind, Kind::Val | Kind::Fn) && matches!(s.k, StmtKind::Refresh(_)) => {
                            out.push(sexpr(rtc("reask", vec![id(b.js)])));
                            continue;
                        }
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
                    self.raw.insert(c as *const Expr);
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
                        self.raw.insert(e as *const Expr);
                    }
                    let x = self.expr(e, env, &sub)?;
                    let inner = self.new_env(Some(env));
                    let mut b = val(mg(name));
                    b.draft = place;
                    self.set(inner, name, b);
                    let b = self.stmts(body, inner, ctx, false)?;
                    // the loop visits what `e` holds when it starts (07 §5): a turn that adds to the list it loops over
                    // does not lengthen the loop
                    out.push(S::ForOf(mg(name), E::Arr(vec![E::Spread(Box::new(self.kept(s, x)))]), b));
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin } => {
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
                                hb.push(S::IfThen(not(rtc("isA", vec![id(v.clone()), cls])), Box::new(S::Throw(id(v.clone())))));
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
                    out.push(S::Try { block, param, handler, fin });
                }
            }
        }
        Ok(out)
    }

    // ---- views: JSX, which Solid's compiler lowers for the DOM, the server and the test renderer
    /// A view: a fragment of children. Text is a string child; `{e}` is `{__rt.show(e)}` (a value is formatted, a view is
    /// inserted); control flow is Solid's components. What is a hole, a scope or a memo is the compiler's to decide. An empty
    /// view is null, not `<></>` (an empty array loses its slot in the universal renderer: DV-13).
    fn markup(&mut self, ms: &[Markup], env: Env) -> R<E> {
        if ms.is_empty() {
            return Ok(E::Null);
        }
        Ok(E::Jsx(Box::new(Jsx::Frag(self.kids(ms, env)?, None))))
    }
    /// MO-11k: a render prop, an arrow over the view, its parameters bound as values.
    fn view_fn(&mut self, params: &[String], decls: &[Decl], body: &[Markup], env: Env) -> R<E> {
        let inner = self.new_env(Some(env));
        for p in params {
            self.set(inner, p, val(mg(p)));
        }
        let pre = self.block(decls, body, inner, None, false)?;
        Ok(arrow_block(params.iter().map(|p| P::Id(mg(p))).collect(), pre, false))
    }
    fn kids(&mut self, ms: &[Markup], env: Env) -> R<Vec<Child>> {
        let mut out = vec![];
        for m in ms {
            if let Some(c) = self.child(m, env)? {
                out.push(c);
            }
        }
        Ok(out)
    }
    /// A region's body as a child: its declarations, then its view (a function body, so it is owned where it is called).
    /// An equation a guess sits over (AC-3): not deferred, not a draft, not a wrapped server fn.
    fn guessed_eq(&self, name: &str, e: &Expr, deferred: bool) -> bool {
        self.u.optimistic.contains(name) && !deferred && !matches!(&e.k, ExprKind::Draft { .. }) && unwrap_server(e).is_none()
    }
    fn region_fn(&mut self, decls: &[Decl], view: &[Markup], env: Env, param: Option<String>, narrow: Option<(String, Bind)>, bind_name: Option<String>) -> R<E> {
        let inner = self.new_env(Some(env));
        let mut pre = vec![];
        if let Some((n, b)) = narrow {
            pre.push(konst(b.js.clone(), id("__item")));
            self.set(inner, &n, b);
        }
        if let Some(n) = bind_name {
            self.set(inner, &n, val(mg(&n)));
        }
        pre.append(&mut self.block(decls, view, inner, None, false)?);
        Ok(arrow_block(param.into_iter().map(P::Id).collect(), pre, false))
    }
    fn region(&mut self, decls: &[Decl], view: &[Markup], env: Env) -> R<Child> {
        let f = self.region_fn(decls, view, env, None, None, None)?;
        Ok(Child::Expr(call(f, vec![])))
    }
    fn attr(&mut self, name: &str, e: &Expr, env: Env) -> R<(String, AttrValue)> {
        let x = self.expr(e, env, &Ctx { imp: is_handler(name), untracked: name == "ref", ..Ctx::default() })?;
        // RX refs are callbacks. A bare optional member is dropped by
        // Solid's component-ref transform. Pass a value it can call, never
        // a potential assignment target on the caller's object.
        let x = if name == "ref" && !matches!(e.k, ExprKind::Fn { .. }) {
            rtc("untrack", vec![thunk(x)])
        } else { x };
        Ok((name.to_string(), AttrValue::Expr(x)))
    }
    fn view_value(&self, e: &Expr, env: Env) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|b| b.view),
            ExprKind::Member { o, p, .. } if p == "children" => matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|b| b.props)),
            _ => false,
        }
    }
    fn child(&mut self, m: &Markup, env: Env) -> R<Option<Child>> {
        let re = reactive();
        let line = m.line;
        let el = |name: JsxName, attrs, children, self_closing| Child::Jsx(Jsx::El { name, attrs, children, self_closing, line });
        Ok(Some(match &m.kind {
            MarkupKind::Text(s) => Child::Expr(str(s.clone())),
            // CSS-4: removed; the stylesheet is the module's
            MarkupKind::Style(_) => return Ok(None),
            MarkupKind::Read(e) if self.view_value(e, env) => Child::Expr(self.expr(e, env, &re)?),
            MarkupKind::Read(e) => Child::Expr(rtc("show", vec![self.expr(e, env, &re)?])),
            MarkupKind::El { tag, children, .. } if tag.is_empty() => {
                if children.is_empty() {
                    Child::Text("null".into())
                } else {
                    Child::Jsx(Jsx::Frag(self.kids(children, env)?, line))
                }
            }
            MarkupKind::El { tag, attrs, children } if tag.as_bytes()[0].is_ascii_uppercase() || crate::ast::applied_by(attrs).is_some() => {
                let by = crate::ast::applied_by(attrs);
                // MO-11q: `<Dialog.Root>`, a member of a declared JS object
                let member = match tag.split_once('.') {
                    // RG-4e: `Dyn` applies the component the value is at the time
                    _ if by.is_some() => Some(("__rt".to_string(), "Dyn".to_string())),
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
                let name = match (&member, b.flatten()) {
                    (Some((o, m)), _) => JsxName::Member(o.clone(), m.clone()),
                    (None, Some(b)) => JsxName::Ident(b.js),
                    (None, None) => unreachable!(),
                };
                let mut xs = vec![];
                for a in attrs {
                    xs.push(if by.is_some_and(|b| std::ptr::eq(b, &a.e)) { ("$c".to_string(), AttrValue::Expr(thunk(self.expr(&a.e, env, &re)?))) } else { self.attr(&a.name, &a.e, env)? });
                }
                // MO-11k: named render props are attributes
                for c in children {
                    if let MarkupKind::Mview { prop: Some(p), params, decls, body } = &c.kind {
                        let f = self.view_fn(params, decls, body, env)?;
                        xs.push((p.clone(), AttrValue::Expr(f)));
                    }
                }
                let rest: Vec<Markup> = children.iter().filter(|c| !matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).cloned().collect();
                if rest.is_empty() {
                    // RG-4c: missing children stay absent. A default or a
                    // forwarded spread must see the same props as a JSX host.
                    el(name, xs, vec![], true)
                } else {
                    el(name, xs, self.kids(&rest, env)?, false)
                }
            }
            MarkupKind::El { tag, attrs, children } => {
                let mut xs = vec![];
                for a in attrs {
                    xs.push(match (&self.style_hash, a.name.as_str(), &a.e.k) {
                        (Some(h), "class", ExprKind::Lit(Lit::Str(v))) => ("class".to_string(), AttrValue::Expr(str(format!("{v} {h}")))),
                        (Some(h), "class", _) => {
                            let h = h.clone();
                            ("class".to_string(), AttrValue::Expr(rtc("scopedClass", vec![self.expr(&a.e, env, &re)?, str(h)])))
                        }
                        _ => self.attr(&a.name, &a.e, env)?,
                    });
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
                let test = crate::ast::narrows(c);
                let narrowed = test.as_ref().and_then(|t| self.lookup(env, t.name).filter(|b| matches!(b.kind, Kind::Acc | Kind::Src)).map(|b| (t.name.to_string(), b)));
                // RG-1c: a test against nothing: the branch where the name is something is the one the region opens
                if let (Some((n, b)), Some(crate::ast::Narrows { nothing: Some((op, lit)), then, .. })) = (&narrowed, &test) {
                    let (some, some_decls, none, none_decls) = if *then { (t, t_decls, f, f_decls) } else { (f, f_decls, t, t_decls) };
                    if self.may_read_late(some_decls, some, env) {
                        let mut nb = bind(Kind::Acc, format!("n${n}"));
                        nb.w = b.w.clone();
                        let of = self.reference(n, env, &re)?;
                        let is = arrow(&["v"], bin(op, id("v"), crate::js::lit(lit)));
                        let on = self.region_fn(some_decls, some, env, Some("__item".into()), Some((n.clone(), nb)), None)?;
                        let off = self.region_fn(none_decls, none, env, None, None, None)?;
                        return Ok(Some(el(JsxName::Member("__rt".into(), "Shown".into()), vec![("when".into(), AttrValue::Expr(of)), ("is".into(), AttrValue::Expr(is)), ("fallback".into(), AttrValue::Expr(call(off, vec![])))], vec![Child::Expr(on)], false)));
                    }
                }
                let narrowed = narrowed.filter(|_| matches!(c.k, ExprKind::Id(_)));
                let narrow = narrowed.map(|(n, b)| {
                    let mut nb = bind(Kind::Acc, format!("n${n}"));
                    nb.w = b.w;
                    (n, nb)
                });
                // RG-1c: what it narrows is read as it last was once the region is gone
                let late = narrow.is_some() && self.may_read_late(t_decls, t, env);
                let show = if late { JsxName::Member("__rt".into(), "Shown".into()) } else { JsxName::Ident("Show".into()) };
                let tf = self.region_fn(t_decls, t, env, Some("__item".into()), narrow, None)?;
                let when = self.expr(c, env, &re)?;
                let fb = self.region_fn(f_decls, f, env, None, None, None)?;
                el(show, vec![("when".into(), AttrValue::Expr(when)), ("fallback".into(), AttrValue::Expr(call(fb, vec![])))], vec![Child::Expr(tf)], false)
            }
            MarkupKind::Mview { params, decls, body, .. } => Child::Expr(self.view_fn(params, decls, body, env)?),
            MarkupKind::Mfor { name, xs, decls, body } => {
                let b = self.region_fn(decls, body, env, Some(mg(name)), None, Some(name.clone()))?;
                let each = match crate::ast::component_key(name, xs, body) {
                    // RG-2e
                    Some((key, tag)) => E::Arr(vec![rtc("key", vec![self.expr(key, env, &re)?, str(tag.to_string())])]),
                    None => self.expr(xs, env, &re)?,
                };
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
                el(JsxName::Member("__rt".into(), "Portal".into()), xs, vec![r], false)
            }
            MarkupKind::Errored { fallback, decls, body, err_name, classes } => {
                let fb_env = self.new_env(Some(env));
                if let Some(n) = err_name {
                    self.set(fb_env, n, bind(Kind::Acc, mg(n)));
                }
                let fm = self.markup(fallback, fb_env)?;
                let p = err_name.as_ref().map(|n| mg(n)).unwrap_or("__err".into());
                // 10 SV-7c: `__rt.fallback` marks the fallback's owner, so a development build's hydration check leaves
                // its texts alone (a failure crosses redacted, SV-5b: its message may differ by design)
                let fallback = ("fallback".to_string(), AttrValue::Expr(rtc("fallback", vec![arrow(&[&p], fm)])));
                let b = self.region(decls, body, env)?;
                // R-f-4: a typed boundary passes other classes up
                match classes {
                    Some(cs) => {
                        let cls = self.classes(Some(cs), env)?;
                        el(JsxName::Member("__rt".into(), "TypedErrored".into()), vec![("classes".into(), AttrValue::Expr(cls)), fallback], vec![b], false)
                    }
                    None => el(JsxName::Ident("Errored".into()), vec![fallback], vec![b], false),
                }
            }
        }))
    }
}

fn static_op(op: &str) -> &'static str {
    const OPS: &[&str] = &["+", "-", "*", "/", "%", "**", "<", ">", "<=", ">=", "===", "!==", "&&", "||", "??", "!", "typeof", "in", "instanceof", "==", "!="];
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

/// The statements `out[from..]` lower the declaration on `.rx` line `line` (the program's layout keeps it, CP-1c).
fn at(out: &mut [S], from: usize, line: usize) {
    for s in &mut out[from..] {
        *s = S::At(line, Box::new(std::mem::replace(s, S::Block(vec![]))));
    }
}

fn strip_return_null(ss: &mut Vec<S>) {
    ss.retain(|s| !matches!(s, S::Return(Some(E::Null))));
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
/// Solid's positions are the program's layout; each maps to the `.rx` line it was lowered from (`oxc::Build::lines`), at
/// that line's first non-blank column. An error's `(line:column)` is reported as its `.rx` line.
pub fn lower_view(module: &[S], filename: &str, target: Target, module_name: &str, rx: Option<(&str, &str)>) -> Result<Lowered, String> {
    use solidjs_compiler::{compile_program, CompileOptions, Generate};
    let alloc = oxc_allocator::Allocator::default();
    let build = crate::oxc::Build::new(&alloc);
    let program = build.program(module);
    let lines = build.lines();
    let src = program.source_text;
    let options = CompileOptions {
        filename: Some(filename.strip_suffix(".mjs").map(|s| format!("{s}.jsx")).unwrap_or(filename.to_string())),
        generate: match target {
            Target::Universal => Generate::Universal,
            Target::Dom => Generate::Dom,
            Target::Ssr => Generate::Ssr,
        },
        hydratable: target != Target::Universal,
        module_name: module_name.to_string(),
        source_map: rx.is_some(),
        ..CompileOptions::default()
    };
    let line_of = |pos: u32| lines.get(pos as usize).copied().filter(|l| *l > 0);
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
            let indent: Vec<u32> = text.lines().map(|l| l.chars().take_while(|c| c.is_whitespace()).map(|c| c.len_utf16() as u32).sum()).collect();
            let mut b = oxc_sourcemap::SourceMapBuilder::default();
            b.set_file(filename);
            let id = b.add_source_and_content(path, text);
            let mut last = None;
            for t in layout.get_tokens() {
                let Some(l) = t.get_source_id().and_then(|_| line_of(t.get_src_col())) else { continue };
                let at = (t.get_dst_line(), t.get_dst_col(), l);
                if last.is_some_and(|(dl, _, ll)| dl == at.0 && ll == l) {
                    continue; // the same .rx line, further along the same output line
                }
                last = Some(at);
                b.add_token(at.0, at.1, l - 1, indent.get(l as usize - 1).copied().unwrap_or(0), Some(id), None);
            }
            Some(b.into_sourcemap().to_json_string())
        }
        _ => None,
    };
    let code = if target == Target::Dom { checked_holes(&out.code, module_name) } else { out.code };
    Ok(Lowered { code, map })
}

/// 10 SV-7c (2026-12-13): DOM output takes its `insert` from the runtime as the module starts (`__rt.hole(insert)`), so a
/// development build compares each text hole with the server's text while the page hydrates (`ref/compile/rt-web.ts`
/// `hole`). Every view runs inside the module's `main(__rt)` or `module(__rt)`; until it is called the binding is
/// Solid's own. The same rewrite as `ref/compile/jsx.ts` `checkedHoles`; both keep the line count, so a source map holds.
pub fn checked_holes(code: &str, module_name: &str) -> String {
    let quoted = serde_json::to_string(module_name).unwrap_or_default();
    let imp = format!("import {{ insert as _$insert }} from {quoted};");
    if !code.contains(&imp) {
        return code.to_string();
    }
    let code = code.replacen(&imp, &format!("import {{ insert as _$insert$ }} from {quoted}; let _$insert = _$insert$;"), 1);
    let mut out = String::with_capacity(code.len() + 64);
    let mut done = false;
    for (i, line) in code.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        out.push_str(line);
        if !done && (line == "export default function main(__rt) {" || line == "export default function module(__rt) {") {
            out.push_str(" _$insert = __rt.hole?.(_$insert$) ?? _$insert$;");
            done = true;
        }
    }
    out
}

/// MO-11f, MO-11j: an equation bound from a declared factory's call is a component (`Router = createRouter(…)`).
fn made_component(p: &Program, name: &str, declarations: &indexmap::IndexMap<String, Vec<crate::declare::JsDecl>>) -> bool {
    let Some(Decl::Eq { e, .. }) = p.decls.iter().find(|x| matches!(x, Decl::Eq { name: n, .. } if n == name)) else { return false };
    let ExprKind::Call { f, .. } = &e.k else { return false };
    let ExprKind::Id(g) = &f.k else { return false };
    for i in &p.decls {
        if let Decl::Import { names, declared: Some(dp), .. } = i {
            if let Some(n) = names.iter().find(|x| &x.alias == g) {
                return declarations.get(dp).is_some_and(|ds| ds.iter().any(|x| matches!(x, crate::declare::JsDecl::Fn { name, shape: crate::ty::Shape::Comp, .. } if *name == n.name)));
            }
        }
    }
    false
}

/// RG-6d: a member path from a name (`a.b?.c`), which reads and computes nothing else.
fn is_path(e: &Expr) -> bool {
    match &e.k { ExprKind::Id(_) => true, ExprKind::Member { o, .. } => is_path(o), _ => false }
}

/// SV-5a: the error classes an import's declaration declares that the import does not name.
fn unnamed_errors(d: &Decl) -> Vec<String> {
    let Decl::Import { names, declared_errors: Some(errs), .. } = d else { return vec![] };
    errs.iter().filter(|e| !names.iter().any(|n| &n.name == *e)).cloned().collect()
}
/// SV-5a: the namespace a declared JS module's unnamed error classes are read from, one per module specifier.
fn errors_ns(from: &str) -> String {
    let mut out = String::from("w$$errors$");
    for c in from.chars() {
        if c.is_ascii_alphanumeric() { out.push(c) } else { out.push_str(&format!("${:x}$", c as u32)) }
    }
    out
}

/// E-4 (f22): a seed with a `peek` in it, outside a closure (ref/compile/emit.ts `peeks`).
fn peeks(e: &Expr) -> bool {
    let mut stack = vec![Node::E(e)];
    while let Some(n) = stack.pop() {
        if let Node::E(x) = n {
            match &x.k {
                ExprKind::Peek(_) => return true,
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                _ => {}
            }
        }
        stack.extend(children(n, false));
    }
    false
}
