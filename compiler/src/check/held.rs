//! C-3, O-4b (2026-12-18, callback follow-ups 2): what a source may hold, as far as calling it goes — its first value and
//! every value written to it, each at the path written, a function written being an updater (W-6) — and what an effect's
//! `$n` holds (its input's). A source was read as holding nothing a call could run: `f := { k: bump }` then `$1.k()` in an
//! effect that reads what `bump` writes was accepted, and so was `$1(() => n)` with a keeper there.

use super::*;
use crate::value::Callables;

/// (2026-12-21) list methods whose answer is made of the list's own items, or is a scalar: called on data, they answer data
/// (`data_expr`). `concat` and `with` add their arguments, which must be data too.
const DATA_ITEMS: &[&str] = &["filter", "slice", "find", "findLast", "at", "toReversed", "toSorted", "reverse", "sort", "concat", "with", "flat", "some", "every", "findIndex", "findLastIndex", "indexOf", "lastIndexOf", "includes", "join"];

/// One value a source may hold: its first, or one written to it, at the path written (`*` a key not read).
pub(super) struct Part<'a> {
    e: &'a Expr,
    env: EId,
    path: Vec<String>,
    /// its first value: a function there is stored as it is (E-4); a function written later is applied (W-6)
    init: bool,
    owner: std::cell::OnceCell<Option<SId>>,
}

/// An expression looked into for a function (`may_hold`).
#[derive(Clone, Copy)]
struct Look<'a> { e: &'a Expr, env: EId, updater: bool, checked: bool }

/// What the module's sources may hold and what its `$n` are, found once the walk has bound every name (`collect_held`).
#[derive(Default)]
pub(super) struct Held<'a> {
    parts: HashMap<SId, Vec<Part<'a>>>,
    /// `$n` → its effect's n-th input
    inputs: HashMap<SId, (&'a Expr, EId)>,
    /// a named callable of this module (an action, a fn, a closure bound to a name): the arguments of each call written
    /// here, and whether anything else may call it (it is exported, or named other than as what a call calls)
    calls: HashMap<SId, (Vec<(&'a [Expr], EId)>, bool)>,
    /// (2026-12-19) the calls of imported actions that keep an argument and write a source (`given_value`)
    given: Vec<(SId, &'a [Expr], EId)>,
    /// a closure bound to a name (`let set = h => …`, an equation): that name
    closures: HashMap<*const Expr, SId>,
    /// R-f-6: what another module may call
    exported: HashSet<SId>,
    collected: bool,
    /// (2026-12-18, follow-ups 2) a source of this module declared as data (`data_type`): it holds no function
    data: HashSet<SId>,
    /// (2026-12-21) of those, one that an exported callable stores its record or list in: another module may give it a value
    /// wider than the type, or an `any` (`keep_store`)
    outside: HashSet<SId>,
    /// (2026-12-21) the expressions found to hold no function (`may_hold`), each as a value or as what an
    /// updater answers, and past a declared type or not
    plain: RefCell<HashSet<(*const Expr, bool, bool)>>,
    /// the arguments found to hold one
    holding: RefCell<HashSet<*const Expr>>,
    /// the type written at a `let` or an equation, by its value
    annotated: HashMap<*const Expr, &'a str>,
    /// (2026-12-18, follow-ups 3) the names this module's declared types may use
    types: Option<super::shapes::TypeScope<'a>>,
}
impl<'a> Held<'a> {
    pub(super) fn is_exported(&self, s: SId) -> bool { self.exported.contains(&s) }
    /// Each value a source of this module that may hold a function is given, in the order declared: the source, the value,
    /// its scope, the path written and whether it is the first.
    pub(super) fn written(&self) -> Vec<(SId, &'a Expr, EId, Vec<String>, bool)> {
        let mut out: Vec<_> = self.parts.iter().filter(|(s, _)| !self.data.contains(s) || self.outside.contains(s)).flat_map(|(&s, ps)| ps.iter().map(move |p| (s, p.e, p.env, p.path.clone(), p.init))).collect();
        out.sort_by_key(|x| x.0);
        out
    }
    /// The names this module's declared types may use, read from the start (before the walk).
    pub(super) fn read_types(&mut self, types: super::shapes::TypeScope<'a>) {
        self.types = Some(types);
    }
}

pub(super) use crate::value::ANY_WRITE;

// Tarjan's active stack, local to one inference. Discover dependencies by
// running the ordinary transfer, including aliases, arguments and answers.
// An unfinished dependency contributes bottom on the discovery pass.
pub(super) type HeldMemo = Rc<RefCell<Graph>>;
#[derive(Default)]
pub(super) struct Graph {
    nodes: FxHashMap<SId, Source>,
    stack: Vec<SId>,
    current: Option<SId>,
}
#[derive(Default)]
struct Source {
    index: usize,
    low: usize,
    active: bool,
    cyclic: bool,
    users: Vec<SId>,
    seed: Value,
    value: Value,
}
impl Graph {
    fn edge(&mut self, from: SId, to: SId, low: usize) {
        let parent = self.nodes.get_mut(&from).unwrap();
        parent.low = parent.low.min(low);
        let users = &mut self.nodes.get_mut(&to).unwrap().users;
        if !users.contains(&from) { users.push(from); }
    }
}

// The ordinary value bound covers fields, not chains of returned
// closures. A cyclic write can grow both (even two answers per step).
fn fits(v: &Value, left: &mut usize, depth: usize) -> bool {
    if depth > INFER_LIMIT || *left == 0 { return false; }
    *left -= 1;
    v.fields.iter().all(|(_, f)| fits(f, left, depth + 1))
        && v.result.as_ref().is_none_or(|r| fits(r, left, depth + 1))
}

impl<'a> Checker<'a> {
    /// Whether what the sources hold is known: the walk has bound every name.
    pub(super) fn held_ready(&self) -> bool { self.held.collected }
    /// Whether a declared type is data, so that a value of it holds no function (`TypeScope::data`): the module's own
    /// types, its imports (through their signatures, re-exports and declarations) and its type parameters are read. None
    /// written, or a name it cannot read (a type parameter not constrained to data, an unresolved name), is not data — for
    /// what skips reading a value and for what a parameter given from elsewhere may be alike (2026-12-18, follow-ups 3: a
    /// name not declared here was data for the second, so `install(h: Handler)` with an imported function type was missed).
    pub(super) fn data_type(&self, t: Option<&str>) -> bool {
        self.held.types.as_ref().is_some_and(|ts| ts.data(t))
    }
    /// Whether no part of a declared type is, or may be, `any`.
    fn typed(&self, t: &str) -> bool { self.held.types.as_ref().is_some_and(|ts| ts.typed(t)) }
    /// What a type this module exports is to its importers (`TypeViews::data`).
    pub(super) fn exported_shape(&self, name: &str) -> Option<Vec<String>> { self.held.types.as_ref().and_then(|ts| ts.exported(name)) }
    /// Whether each type argument written at a call is data.
    pub(super) fn data_args(&self, args: &str) -> bool { self.held.types.as_ref().is_some_and(|ts| ts.all_data(args)) }
    /// (2026-12-18, follow-ups 3) a bare type parameter of this module (`TypeScope::type_param`)
    pub(super) fn type_param(&self, t: Option<&str>) -> bool { self.held.types.as_ref().is_some_and(|ts| ts.type_param(t)) }

    /// Once the walk has bound every name: each source's parts, each `$n`'s input, and each named callable's calls.
    pub(super) fn collect_held(&mut self, p: &'a Program, root: EId) {
        let mut parts: HashMap<SId, Vec<Part<'a>>> = HashMap::new();
        let mut inputs = HashMap::new();
        for s in 0..self.syms.len() {
            let sy = &self.syms[s];
            if sy.kind == SymKind::Value && sy.srcs.len() == 1 && is_effect_param(&sy.name) && sy.iter_of.is_none() {
                inputs.insert(s, sy.srcs[0]);
                continue;
            }
            if sy.kind != SymKind::Source || sy.from_module.is_some() || sy.imported.is_some() { continue; }
            let first = match (&sy.fails_t, sy.expr) {
                (_, Some((e, _))) if sy.question => Some(e as *const Expr),
                (Some(FailsT::Expr { e, .. }), _) => Some(*e as *const Expr),
                _ => None,
            };
            let mut ps: Vec<Part<'a>> = vec![];
            if sy.question {
                if let Some((e, env)) = sy.expr { ps.push(Part { e, env, path: vec![], init: true, owner: Default::default() }); }
            }
            for &(e, env, ref wp) in &sy.writes {
                let init = wp.is_empty() && first == Some(e as *const Expr);
                ps.push(Part { e, env, path: wp.iter().map(|k| k.clone().unwrap_or_else(|| "*".into())).collect(), init, owner: Default::default() });
            }
            parts.insert(s, ps);
        }
        // the named callables: every call of each, and whether it may be called from elsewhere
        let mut named: HashMap<SId, (usize, usize)> = HashMap::new();
        let mut calls: HashMap<SId, (Vec<(&'a [Expr], EId)>, bool)> = HashMap::new();
        let callable = |c: &Self, s: SId| {
            let sy = &c.syms[s];
            sy.from_module.is_none() && sy.imported.is_none() && (matches!(sy.kind, SymKind::Action | SymKind::Fn)
                || matches!(sy.kind, SymKind::Eq | SymKind::Value) && sy.val.is_some_and(|(v, _)| matches!(v.k, ExprKind::Fn { .. })))
        };
        let mut given = vec![];
        for &(e, env, _) in self.walk.nodes() {
            match &e.k {
                ExprKind::Id(n) => if let Some(s) = self.lookup(env, n).filter(|&s| callable(self, s)) { named.entry(s).or_default().0 += 1; },
                ExprKind::Call { f, args, .. } => if let ExprKind::Id(n) = &f.k {
                    let fenv = self.walk.own_env(f, env);
                    let Some(s) = self.lookup(fenv, n) else { continue };
                    if callable(self, s) {
                        named.entry(s).or_default().1 += 1;
                        calls.entry(s).or_insert_with(|| (vec![], false)).0.push((args.as_slice(), env));
                    }
                    if !self.syms[s].sig_keeps.is_empty() && !self.syms[s].sig_writes.is_empty() { given.push((s, args.as_slice(), env)); }
                },
                _ => {}
            }
        }
        let mut closures = HashMap::new();
        for s in 0..self.syms.len() {
            if !callable(self, s) { continue; }
            if let Some((v @ Expr { k: ExprKind::Fn { .. }, .. }, _)) = self.syms[s].val { closures.insert(v as *const Expr, s); }
        }
        for (s, (all, called)) in named {
            let entry = calls.entry(s).or_insert_with(|| (vec![], false));
            entry.1 |= all > called;
        }
        let mut exported = HashSet::new();
        for d in &p.decls {
            if !d.exported() { continue; }
            let Some(n) = d.name() else { continue };
            if let Some(s) = self.syms.here(root, n) { calls.entry(s).or_insert_with(|| (vec![], false)).1 = true; exported.insert(s); }
        }
        // the types written at `let`s and equations, read by `untyped` below (2026-12-21: before the sources, not after)
        let mut annotated = HashMap::new();
        Sub::D(p.decls.as_slice()).visit(&mut |n| {
            if let Node::S(Stmt { k: StmtKind::Let { e, ty: Some(t), .. }, .. }) | Node::D(Decl::Eq { e, ty: Some(t), .. }) = n { annotated.insert(e as *const Expr, t.as_str()); }
            true
        });
        self.held.annotated = annotated;
        // a source declared as data holds no function: what it holds is not read (todos.rx read its four sources 3,191
        // times through each other's writes and their callers, 0.28 s where it was 0.01 s) — unless a value written to
        // it is a function where it stands (2026-12-18, follow-ups 3: `d := () => bump` against `source d: string`, which
        // TypeScript refuses, was not followed: it is read as written)
        // the scope stays in place while the sources are read: `stores_callable` asks `untyped`, which reads it
        if self.held.types.is_none() { self.held.types = Some(super::shapes::TypeScope::module(&p.decls, &self.opts)); }
        // (2026-12-21) every source of this module so declared, a component's too: a component's `source draft: Draft`,
        // written by an action given `f: (d: Draft) => Draft` (an updater, W-6), was read as holding `f`, and
        // `draft.lines.filter(…)` was refused (REGION_ESCAPE) once that action was passed as a prop
        self.held = Held { parts, inputs, calls, given, closures, exported, annotated: std::mem::take(&mut self.held.annotated), types: self.held.types.take(), ..Held::default() };
        let (mut data, mut outside) = (HashSet::new(), HashSet::new());
        for s in 0..self.syms.len() {
            if self.syms[s].kind != SymKind::Source || self.syms[s].from_module.is_some() || self.syms[s].imported.is_some() { continue; }
            let Some(t) = self.runs.declared_as(s) else { continue };
            if !self.data_type(Some(t)) { continue; }
            let mut open = false;
            if self.held.parts.get(&s).is_some_and(|ps| ps.iter().any(|part| self.may_hold(part.e, part.env, !part.init, false, &mut open))) { continue; }
            data.insert(s);
            if open { outside.insert(s); }
        }
        (self.held.data, self.held.outside, self.held.collected) = (data, outside, true);
    }

    /// Whether a value may hold a function, followed to where it is written (2026-12-21): a closure or a named callable, or
    /// one in a field or an item; through names, choices, what a fn or a list method answers, the source it is read from and
    /// what each call in this module gives a parameter. For a function written whole (`updater`, W-6), what it answers.
    /// A type declared on the way ends the walk only where a value of it can hide nothing (`scalar_read`): TypeScript does
    /// not look at the extra fields of a value that is not written in place, so `source rows: Row[]` may hold a wider row
    /// with a closure, with no `any` in the program. `checked`: the value has passed a place of a declared type; one whose
    /// own type is not known is then taken as what that type says, unless a function is found in it (reading each such
    /// source in full cost an editor of 250 lines half a second). `open`: whether a parameter on the way may be given its
    /// value by another module.
    fn may_hold(&self, e: &'a Expr, env: EId, updater: bool, checked: bool, open: &mut bool) -> bool {
        // Each expression is read once, for all the sources: the work is bounded by what is written, however long
        let (mut stack, mut met) = (vec![Look { e, env, updater, checked }], HashSet::new());
        let mut outside = false;
        while let Some(at) = stack.pop() {
            let (x, env) = (at.e, at.env);
            let key = (std::ptr::from_ref(x), at.updater, at.checked);
            if self.held.plain.borrow().contains(&key) || !met.insert(key) { continue; }
            let untyped = !matches!(x.k, ExprKind::Fn { .. }) && self.untyped(x, env, 0);
            // (2026-12-21) a value TypeScript may take as `any` (an `any` parameter, a prop, an untyped call) may be a
            // function whatever the source is declared as: `action set(h: any) { f := () => h }` against
            // `source f: number` stored `bump`, and an effect calling `f()` was accepted
            if untyped && !at.checked { return true; }
            if self.scalar_read(x, env) { continue; }
            match self.looks_into(at, &mut outside) {
                Some(from) => stack.extend(from),
                None if untyped && !matches!(x.k, ExprKind::Id(_)) => {}
                None => return true,
            }
        }
        // what an outside parameter gives is asked again for each source
        if !outside { self.held.plain.borrow_mut().extend(met); }
        *open |= outside;
        false
    }
    /// What the value read there is made of (`may_hold`); none where it is a function, or cannot be followed.
    fn looks_into(&self, at: Look<'a>, open: &mut bool) -> Option<Vec<Look<'a>>> {
        let Look { e: x, env, updater, checked } = at;
        fn item(a: &Expr) -> &Expr { match &a.k { ExprKind::Spread(y) => y, _ => a } }
        let value = |e: &'a Expr| Look { e, env, updater: false, checked };
        let arm = |e: &'a Expr| Look { e, env, updater, checked };
        Some(match &x.k {
            ExprKind::Fn { .. } if !updater => return None,
            ExprKind::Fn { .. } => self.answers_of(x, env).into_iter().map(|(e, env)| Look { e, env, updater: false, checked }).collect(),
            ExprKind::Spread(y) | ExprKind::Await { e: y, .. } | ExprKind::Peek(y) | ExprKind::Latest(y) | ExprKind::Omit { e: y, .. } => vec![value(y)],
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => vec![value(o)],
            ExprKind::If { t, f, .. } => vec![arm(t), arm(f)],
            ExprKind::Catch { e: t, alt: f, .. } => vec![value(t), value(f)],
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => vec![arm(l), arm(r)],
            ExprKind::Arr(items) => items.iter().map(|i| value(item(i))).collect(),
            ExprKind::Rec(fields) => fields.iter().map(|f| match f { Field::Kv { v, .. } | Field::Spread(v) => value(v) }).collect(),
            ExprKind::Id(n) => match self.lookup(env, n) { Some(s) => return self.held_by(s, at, open), None => vec![] },
            ExprKind::Call { f, args, .. } => {
                let answers = |e: &'a Expr| Look { e, env, updater: true, checked };
                // what a JavaScript object's own function answers is what its declaration says (`table().filter("x")`)
                if !self.untyped(x, env, 0) && self.declared_js(f, env, 0) { return Some(vec![]); }
                if let Some((o, m)) = method_callee(f) {
                    // of a value that holds no function, a method is a built-in: it answers nothing but what it is given
                    let given = |a: &'a Expr| Look { updater: matches!(a.k, ExprKind::Fn { .. }), ..value(item(a)) };
                    if !collection_method(&m) { return Some(std::iter::once(value(o)).chain(args.iter().map(given)).collect()); }
                    let mut out = if self.list_expr(o, env) { vec![] } else { vec![value(o)] };
                    if super::called::holds_items(&m) { out.push(value(o)); }
                    match m.as_str() {
                        "map" | "flatMap" => out.extend(args.first().map(answers)),
                        "reduce" | "reduceRight" => { out.extend(args.first().map(answers)); out.extend(args.get(1).map(value)); }
                        "concat" | "with" | "toSpliced" | "splice" | "fill" => out.extend(args.iter().map(|a| value(item(a)))),
                        _ => {}
                    }
                    return Some(out);
                }
                let ExprKind::Id(n) = &f.k else { return None };
                let Some(s) = self.lookup(env, n) else {
                    // a prelude function: a list's items, or a scalar
                    return Some(match n.as_str() {
                        "map" => args.first().map(value).into_iter().chain(args.get(1).map(answers)).collect(),
                        "filter" => args.first().map(value).into_iter().collect(),
                        _ => vec![],
                    });
                };
                let sy = &self.syms[s];
                let checked = checked || !self.answers_untyped(s, 0);
                let tails = self.answers_of_named(s);
                if !tails.is_empty() { return Some(tails.into_iter().map(|(e, env)| Look { e, env, updater: false, checked }).collect()); }
                if let Some((e @ Expr { k: ExprKind::Fn { .. }, .. }, env)) = sy.val { return Some(vec![Look { e, env, updater: true, checked }]); }
                if sy.act_decl.is_some() { return Some(vec![]); }
                if !matches!(sy.kind, SymKind::Fn | SymKind::Action | SymKind::Import | SymKind::Server) { return None; }
                // an import: what its signature says it answers, as far as calling goes, and what it hands back
                match sy.value.as_ref().map_or(Callables::None, |v| v.callables()) {
                    Callables::Own => return None,
                    Callables::None if !self.generic(s) => vec![],
                    _ => args.iter().map(|a| Look { checked, ..value(item(a)) }).collect(),
                }
            }
            _ => vec![],
        })
    }
    /// Whether `e` is a part of what a declared JavaScript file gives, or of what calling it answers.
    fn declared_js(&self, e: &Expr, env: EId, depth: usize) -> bool {
        match &e.k {
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.declared_js(o, env, depth),
            ExprKind::Call { f, .. } => self.declared_js(f, env, depth),
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| {
                let sy = &self.syms[s];
                if sy.kind == SymKind::Import { return self.held.types.as_ref().is_some_and(|ts| ts.imported(&sy.name).is_some()); }
                depth < 16 && matches!(sy.kind, SymKind::Eq | SymKind::Value) && sy.of_fn.is_none() && sy.val.or(sy.expr).is_some_and(|(e, env)| self.declared_js(e, env, depth + 1))
            }),
            _ => false,
        }
    }
    /// What the name `s` stands for (`may_hold`); none where that is a function.
    fn held_by(&self, s: SId, at: Look<'a>, open: &mut bool) -> Option<Vec<Look<'a>>> {
        let Look { updater, checked, .. } = at;
        let sy = &self.syms[s];
        let value = |(e, env): (&'a Expr, EId)| Look { e, env, updater: false, checked };
        if let Some(o) = sy.param_of.or_else(|| sy.of_fn.and_then(|f| self.held.closures.get(&f).copied())) {
            let Some(i) = self.param_index(o, s) else { return Some(vec![]) };
            let (sites, elsewhere) = self.held.calls.get(&o).map_or((&[][..], false), |c| (&c.0[..], c.1));
            *open |= elsewhere;
            let checked = checked || self.param_types(o).get(i).copied().flatten().is_some_and(|t| self.typed(t));
            return Some(sites.iter().filter_map(|&(args, env)| {
                // after a spread, positions are unknown
                let first = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len()).min(i);
                args.get(first).map(|a| match &a.k { ExprKind::Spread(e) => Look { e, env, updater: false, checked }, _ => Look { e: a, env, updater, checked } })
            }).collect());
        }
        if let Some(f) = sy.of_fn {
            // SAFETY: an expression of the program this checker borrows
            let f = unsafe { &*f };
            // what an updater is given is what its source holds
            if self.runs.updates(f).is_some() { return Some(vec![]); }
            if let Some((o, init, env)) = self.closures.reduced_of(f) { return Some(std::iter::once(o).chain(init).map(|e| value((e, env))).collect()); }
            return Some(sy.item_of.map_or_else(|| sy.srcs.iter().copied().map(value).collect(), |x| vec![value(x)]));
        }
        if let Some(x) = sy.iter_of.or(sy.row_of).or(self.effect_input(s)) { return Some(vec![value(x)]); }
        match sy.kind {
            // a named fn written whole is applied (W-6): what it answers
            SymKind::Fn if updater && sy.fn_tail.is_some() => Some(sy.fn_tail.map(value).into_iter().collect()),
            SymKind::Action | SymKind::Fn | SymKind::Server => None,
            SymKind::Import if (sy.io || sy.call_io || sy.params.is_some()) && !sy.noncallable => None,
            SymKind::Source => Some(self.held.parts.get(&s).into_iter().flatten().map(|p| Look { e: p.e, env: p.env, updater: !p.init, checked }).collect()),
            SymKind::Eq | SymKind::Value => {
                let checked = checked || sy.val.or(sy.expr).and_then(|(v, _)| self.held.annotated.get(&std::ptr::from_ref(v))).is_some_and(|t| self.typed(t));
                Some(sy.val.or(sy.expr).map(|(e, env)| Look { e, env, updater, checked }).into_iter().collect())
            }
            _ => Some(vec![]),
        }
    }
    /// Whether what a call gives a parameter of a declared type may hold a function all the same.
    fn argument_holds(&self, a: &'a Expr, env: EId) -> bool {
        if self.held.holding.borrow().contains(&std::ptr::from_ref(a)) { return true; }
        let out = self.untyped(a, env, 0) || self.may_hold(a, env, false, true, &mut false);
        if out { self.held.holding.borrow_mut().insert(a); }
        out
    }
    /// `$n`: its input, when the name is one
    pub(super) fn effect_input(&self, s: SId) -> Option<(&'a Expr, EId)> {
        self.held.inputs.get(&s).copied()
    }

    /// A write captures what a source held at an earlier instant. Each
    /// source therefore has a fresh lexical inference, even on a back
    /// edge. Only the current source approximations cross that boundary.
    pub(super) fn held_value(&self, s: SId, busy: &mut Inference) -> Value {
        if !self.held.collected || self.held.data.contains(&s) || self.depth.cut_at().is_some()
            || self.held.parts.get(&s).is_none_or(Vec::is_empty) || self.frames.defer_source() { return Value::default(); }
        if let Some(v) = self.sharing.held(s, &self.depth) { return v; }
        let memo = busy.held_memo.get_or_insert_default().clone();
        let (parent, index) = {
            let mut graph = memo.borrow_mut();
            let parent = graph.current;
            if let Some(node) = graph.nodes.get_mut(&s) {
                let v = node.value.clone();
                if node.active {
                    let index = node.index;
                    node.cyclic = true;
                    graph.edge(parent.unwrap(), s, index);
                    busy.cycles += 1; // don't freeze a summary containing an approximation
                }
                return v;
            }
            let index = graph.nodes.len();
            graph.nodes.insert(s, Source { index, low: index, active: true, ..Source::default() });
            graph.stack.push(s);
            (parent, index)
        };
        let mark = self.depth.begin();
        let seed = self.transfer(s, &memo);
        let group = {
            let mut graph = memo.borrow_mut();
            graph.current = parent;
            let node = graph.nodes.get_mut(&s).unwrap();
            if node.low < index {
                let low = node.low;
                node.seed = seed;
                graph.edge(parent.unwrap(), s, low);
                busy.cycles += 1;
                self.depth.end(mark);
                return Value::default();
            }
            if node.cyclic { node.seed = seed; } else { node.value = seed; }
            let first = graph.stack.iter().rposition(|&x| x == s).unwrap();
            graph.stack.split_off(first)
        };
        let cyclic = memo.borrow().nodes[&s].cyclic;
        if cyclic { self.settle(&group, &memo); }
        let height = self.depth.end(mark);
        let mut graph = memo.borrow_mut();
        graph.current = parent;
        for id in group {
            let node = graph.nodes.get_mut(&id).unwrap();
            node.active = false;
            if self.depth.cut_at().is_none() { self.sharing.keep_held(id, &node.value, height, cyclic, self.depth.level()); }
        }
        graph.nodes[&s].value.clone()
    }

    // Synchronous rounds give every member the same previous generation,
    // regardless of which member was read first. Once the seeds are in,
    // revisit only users of changed facts. Keep the old facts on every
    // step, including any recursive wildcard from an earlier widening.
    fn settle(&self, group: &[SId], memo: &HeldMemo) {
        let mut work = group.to_vec();
        // A single wrapping edge can cost a full lap for each retained
        // field or result level, then another for the widened frontier.
        // Keep a separate refusal bound for other transfers (e.g. calls).
        let laps = 2 * (At::DEEPEST + 2);
        for round in 0..INFER_LIMIT + laps * group.len() {
            let mut changed = vec![];
            for &id in &work {
                if self.depth.cut_at().is_some() { return; }
                let next = if round == 0 { std::mem::take(&mut memo.borrow_mut().nodes.get_mut(&id).unwrap().seed) }
                    else { self.transfer(id, memo) };
                let graph = memo.borrow();
                let old = &graph.nodes[&id].value;
                if *old == next { continue; }
                let mut value = old.clone();
                value.widen_held(next);
                if !value.calls_fit() { self.depth.cut_calls(self.held.parts[&id][0].e); return; }
                let mut left = crate::value::CALL_LIMIT;
                if !fits(&value, &mut left, 0) { self.depth.cut_held(self.held.parts[&id][0].e); return; }
                if value != *old { changed.push((id, value)); }
            }
            if changed.is_empty() { return; }
            let mut graph = memo.borrow_mut();
            work.clear();
            let mut queued = FxHashSet::default();
            for (id, value) in changed {
                let node = graph.nodes.get_mut(&id).unwrap();
                node.value = value;
                work.extend(node.users.iter().copied().filter(|x| queued.insert(*x)));
            }
        }
        self.depth.cut_held(self.held.parts[&group[0]][0].e);
    }

    /// (2026-12-19) What this module gives an imported source through a value TypeScript does not check: an action that keeps
    /// its argument and writes the source, given a function typed `any` at a parameter declared as data, stores it there.
    /// The source's signature does not say so: it takes the declaration at its word.
    pub(super) fn given_value(&self, s: SId, busy: &mut Inference) -> Value {
        let (mut flat, mut placed) = (Value::default(), Value::default());
        let Some(key) = self.syms[s].export_key.as_ref().filter(|_| !self.held.given.is_empty()) else { return placed };
        for &(callee, args, env) in &self.held.given {
            let c = &self.syms[callee];
            self.sharing.consulted(Keeper::S(callee));
            if !c.sig_writes.iter().any(|k| k == key || k == ANY_WRITE) { continue; }
            // (2026-12-21) where its signature says where it is stored, there and nowhere else: a record's handler is not its
            // view function
            let stores: Vec<_> = c.sig_stores.iter().filter(|(_, to)| to[0] == *key).collect();
            if !stores.is_empty() {
                for (at, to) in stores {
                    for a in args.iter().enumerate().filter(|(i, a)| at.takes(*i) && self.untyped(a, env, 0)).map(|x| x.1) {
                        let v = self.infer_value(a, env, busy, &[]).select_path(At::split_all(at.picks().2).0).into_owned();
                        let (path, whole) = match to.split_last() { Some((k, p)) if k == At::ALL || k == At::ANSWER => (p, false), _ => (to.as_slice(), true) };
                        let v = if whole { v.callable_part() } else { let mut x = v.held().callable_part(); x.join(v.callable_part()); everywhere(x) };
                        if !v.opaque { placed.join(v.at(&path[1..])); }
                    }
                }
                continue;
            }
            for (_, a) in args.iter().enumerate().filter(|(i, a)| c.sig_keeps.iter().any(|at| at.takes(*i)) && self.untyped(a, env, 0)) {
                let v = self.infer_value(a, env, busy, &[]);
                for v in [v.held(), v] { if !v.opaque { flat.join(v.callable_part()); } }
            }
        }
        let mut out = everywhere(flat);
        out.join(placed);
        out
    }

    // W-6: the initializer is stored directly. A written updater sees
    // every previous value, including earlier updater answers.
    fn transfer(&self, id: SId, memo: &HeldMemo) -> Value {
        #[cfg(test)]
        super::tests::HELD.set(super::tests::HELD.get() + 1);
        memo.borrow_mut().current = Some(id);
        let mut inner = Inference { held_memo: Some(memo.clone()), ..Inference::default() };
        let parts = &self.held.parts[&id];
        let mut plain = Value::default();
        // (the function written and its path)
        let mut applied: Vec<(Value, &[String])> = vec![];
        for part in parts {
            let v = self.part_value(part, &mut inner);
            // A computed key may be new. Keep the wildcard itself so
            // writes read later in either declaration order can match it.
            if part.init { plain.join(v.at(&part.path)); continue; }
            let only = updater_syntax(self, part.e, part.env);
            if !only { plain.join_with(v.clone().at(&part.path), true); }
            if only || v.result.is_some() { applied.push((v, &part.path)); }
        }
        let mut held = plain.callable_part();
        let recursive = !applied.is_empty() && {
            let graph = memo.borrow();
            let node = &graph.nodes[&id];
            node.cyclic || node.low < node.index
        };
        let mut settled = applied.is_empty();
        for _ in 0..8 {
            if settled { break; }
            let before = held.clone();
            for (f, path) in &applied {
                let prev = held.select_path(path).into_owned();
                let (answer, _) = f.clone().invoke(vec![prev], Mode::Return);
                held.join(answer.callable_part().at(path));
                // A single round can duplicate a previous result tree.
                // Do not feed a failed answer into the next application.
                if recursive {
                    let mut left = crate::value::CALL_LIMIT;
                    if !fits(&held, &mut left, 0) {
                        self.depth.cut_held(parts[0].e);
                        return Value::default();
                    }
                }
            }
            held = std::mem::take(&mut held).bounded().callable_part();
            settled = held == before;
        }
        if !settled { held.absorb_opaque(true, false); }
        held.callable_part()
    }

    /// IO-2 (2026-12-21): what an instance's source holds of what its factory is given (`fn holder(f) { source g := f; … }`),
    /// as a function of the factory's parameters: each value written there that names no other callable's.
    pub(super) fn seeded_value(&self, s: SId, busy: &mut Inference, arrows: &[&Expr]) -> Value {
        let mut out = Value::default();
        let Some(factory) = self.calls.fn_of(self.syms[s].region).filter(|&f| !busy.held && self.syms[f].instantiating && !self.held.data.contains(&s)) else { return out };
        for part in self.held.parts.get(&s).into_iter().flatten() {
            let mut owners = BTreeSet::new();
            self.param_owners(part.e, part.env, &mut HashSet::new(), &mut owners);
            if owners.len() != 1 || !owners.contains(&factory) { continue; }
            let v = self.infer_value(part.e, part.env, busy, arrows);
            if !part.init && v.result.is_some() { out.join(v.clone().invoke(vec![], Mode::Return).0.callable_part().at(&part.path)); }
            if part.init || !updater_syntax(self, part.e, part.env) { out.join(v.callable_part().at(&part.path)); }
        }
        out
    }

    /// One part's value: its expression's, the parameters it names (of the action, fn or named closure it is written in)
    /// given what every call of that callable in this module passes there; a parameter of one that may be called from
    /// elsewhere (exported, or handed on as a value), declared as possibly a function, is opaque — what is given there is
    /// not known. A parameter of an unnamed closure gives nothing, as before (spec/02 C-3, limits).
    fn part_value(&self, part: &Part<'a>, busy: &mut Inference) -> Value {
        // The names in a write stop changing at binding. Their values,
        // which depend on the current set of callers, are still inferred.
        let owner = *part.owner.get_or_init(|| {
            let mut owners = BTreeSet::new();
            self.param_owners(part.e, part.env, &mut HashSet::new(), &mut owners);
            owners.first().copied().filter(|_| owners.len() == 1)
        });
        // the part as a function of its callable's parameters (when it names those of one only: several are each
        // numbered from their own first), then given what each call passes there; any other parameter is what it may be
        // given (`held_param`)
        let mut own = Inference { busy: busy.busy.clone(), held: true, params: owner, held_memo: busy.held_memo.clone(), ..Inference::default() };
        let raw = self.infer_value(part.e, part.env, &mut own, &[]);
        busy.cycles += own.cycles;
        let Some(owner) = owner else { return opaque_args(raw, 0) };
        let actual = self.given_args(owner, busy);
        let (v, _) = Value { result: Some(Box::new(raw)), ..Value::default() }.invoke(actual, Mode::Return);
        opaque_args(v, 0)
    }

    /// All writes in a callable see the same actual parameters. If their
    /// values are independent of this stack, read the call sites once.
    fn given_args(&self, owner: SId, busy: &mut Inference) -> Vec<Value> {
        if let Some(values) = self.sharing.given(owner, &self.depth) { return values; }
        let mark = self.depth.begin();
        let types = self.param_types(owner);
        let (sites, elsewhere) = self.held.calls.get(&owner).map_or((&[][..], false), |(xs, other)| (xs.as_slice(), *other));
        let mut actual: Vec<Value> = vec![Value::default(); types.len()];
        let mut given = Inference { busy: busy.busy.clone(), held: true, held_memo: busy.held_memo.clone(), ..Inference::default() };
        for &(args, env) in sites {
            for (i, a) in args.iter().enumerate() {
                if matches!(a.k, ExprKind::Spread(_)) {
                    for x in actual.iter_mut().skip(i) { x.absorb_opaque(true, false); }
                    break;
                }
                // a parameter declared as data gives no function where TypeScript checks what is passed there (`data_type`,
                // as below): such arguments are not read (todos.rx's `add(f.id, f.title)` read every source through
                // `live`). It does not check one of `any` (2026-12-19: `let c: any = bump; install(c)`)
                // nor at the extra fields of a value wider than a record or a list
                let asked = |t: Option<&str>| if t.is_some_and(|t| self.scalar(t)) { self.untyped(a, env, 0) } else { !self.data_type(t) || self.argument_holds(a, env) };
                if let Some(x) = actual.get_mut(i).filter(|_| asked(types[i])) { x.join(self.infer_value(a, env, &mut given, &[])); }
            }
        }
        busy.cycles += given.cycles;
        if elsewhere {
            // (follow-ups 3) one typed by a bare type parameter is checked by TypeScript where it is given on (`checked`)
            for (x, t) in actual.iter_mut().zip(types) { if !self.data_type(t) { x.absorb_opaque(true, self.type_param(t)); } }
        }
        let height = self.depth.end(mark);
        if !self.sharing.replaying() && given.cycles == 0 { self.sharing.keep_given(owner, &actual, height); }
        actual
    }

    /// What a parameter may be given, read as part of what a source holds: one of a closure bound to no name, what the
    /// call it is given to passes beside it, and what that holds (MO-10k, by mention); one of another named callable
    /// (not the one the part is written in), anything, as far as calling it goes, unless its declared type is data.
    pub(super) fn held_param(&self, p: SId, busy: &mut Inference) -> Value {
        let sy = &self.syms[p];
        if sy.of_fn.is_some_and(|f| !self.held.closures.contains_key(&f)) {
            // (2026-12-18, follow-ups 3) a list method's callback's item, from a list written here (through `let`s and
            // choices): each item, as it is (`r.k` is each item's `k`, not every function the list holds)
            if let Some((o, oenv)) = sy.item_of {
                if let Some(items) = self.list_items(o, oenv) {
                    let mut out = Value::default();
                    for (x, xenv) in items { out.join(self.infer_value(x, xenv, busy, &[]).callable_part()); }
                    return out;
                }
            }
            let mut flat = Value::default();
            for &(x, xenv) in &sy.srcs {
                let v = self.infer_value(x, xenv, busy, &[]);
                flat.join(v.held().callable_part());
                flat.join(v.callable_part());
            }
            return everywhere(flat);
        }
        let owner = sy.param_of.or_else(|| sy.of_fn.and_then(|f| self.held.closures.get(&f).copied()));
        let ty = owner.and_then(|o| self.param_index(o, p).and_then(|i| self.param_types(o).get(i).copied().flatten()));
        let opaque = !self.data_type(ty);
        Value { opaque, checked: opaque && self.type_param(ty), ..Value::default() }
    }

    /// The items of a list written here (through `let`s and choices), each with its scope; none where any of it is anything
    /// else or an item is a spread (a list's representation is not known there).
    fn list_items(&self, o: &'a Expr, env: EId) -> Option<Vec<(&'a Expr, EId)>> {
        let (mut out, mut seen, mut work) = (vec![], HashSet::new(), vec![(o, env)]);
        while let Some((e, env)) = work.pop() {
            match &e.k {
                ExprKind::If { t, f, .. } => work.extend([(&**f, env), (&**t, env)]),
                ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => work.extend([(&**r, env), (&**l, env)]),
                ExprKind::Arr(items) if !items.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) => out.extend(items.iter().map(|x| (x, env))),
                ExprKind::Id(n) => {
                    let s = self.lookup(env, n).filter(|&s| matches!(self.syms[s].kind, SymKind::Eq | SymKind::Value) && self.syms[s].param_ix.is_none() && seen.insert(s))?;
                    work.push(self.syms[s].val.or(self.syms[s].expr)?);
                }
                _ => return None,
            }
        }
        Some(out)
    }

    /// C-3, O-4b (2026-12-18, follow-ups 2): what an action of this module answers, as far as calling that goes: what each
    /// `return` gives (not one in a closure), as a function of its parameters, as a fn's summary is (`args` at depth 0).
    /// A callback it returns from part of its parameter (`return o.k`) is then followed where its caller calls it. An
    /// action that reaches itself on the way answers nothing further there (as a fn's summary). Before the walk has bound
    /// every name, nothing (as before).
    pub(super) fn action_answer(&self, a: SId, busy: &mut Inference) -> Option<Value> {
        if !self.held.collected || self.syms[a].from_module.is_some() || self.syms[a].imported.is_some() { return None; }
        let Some(Decl::Action { body, .. }) = self.syms[a].act_decl else { return None };
        if let Some((v, h)) = busy.functions.get(&a) { self.depth.observe(*h); return Some(v.clone()); }
        if busy.busy.contains(&a) { busy.cycles += 1; return None; }
        if let Some(v) = self.sharing.summary(a, &self.depth) { return Some(v); }
        // its `return`s, in the blocks of its body (not a closure's)
        let mut returned: Vec<&Expr> = vec![];
        returned_exprs(body, &mut returned);
        if returned.is_empty() && self.frames.calls(Frame::Fn(a)).is_empty() { return None; }
        let mut own = Inference { busy: busy.busy.clone(), held: true, params: Some(a), held_memo: busy.held_memo.clone(), ..Inference::default() };
        let mark = self.depth.begin();
        own.busy.insert(a);
        let mut out = Value::default();
        for e in returned {
            let Some(&(_, env, _)) = self.walk.node(e) else { continue };
            out.join(self.infer_value(e, env, &mut own, &[]).callable_part());
        }
        // Returning from an action takes a snapshot. A returned closure
        // still carries the reads it will make when called.
        out.snapshot(false);
        self.statement_runs(Frame::Fn(a), &mut own, &mut out);
        let out = opaque_args(Value { result: Some(Box::new(out)), ..Value::default() }, 0).result.map_or_else(Value::default, |r| *r);
        busy.cycles += own.cycles;
        let height = self.depth.end(mark);
        if own.cycles == 0 {
            busy.functions.insert(a, (out.clone(), height));
            self.sharing.keep_summary(a, &out, height);
        }
        Some(out)
    }

    /// For a message: the declared type of what `e` reads (through the sources, parameters, `$n` and names it names) that is
    /// not known to be data.
    pub(super) fn unread_type(&self, e: &'a Expr, env: EId) -> Option<String> {
        let (mut seen, mut work) = (HashSet::new(), std::collections::VecDeque::from([(e, env)]));
        while let Some((x, env)) = work.pop_front() {
            if seen.len() > 256 { return None; }
            for n in names_of(x) {
                let Some(s) = self.lookup(env, strip_pre(&n)).filter(|s| seen.insert(*s)) else { continue };
                let sy = &self.syms[s];
                let owner = sy.param_of.or_else(|| sy.of_fn.and_then(|f| self.held.closures.get(&f).copied()));
                let declared = owner.and_then(|o| self.param_index(o, s).and_then(|i| self.param_types(o).get(i).copied().flatten())).or_else(|| self.runs.declared_as(s));
                if let Some(t) = declared.filter(|t| !self.data_type(Some(t))) { return Some(t.split_whitespace().collect::<Vec<_>>().join(" ")); }
                work.extend(self.effect_input(s));
                work.extend(self.held.parts.get(&s).into_iter().flatten().map(|p| (p.e, p.env)));
                if matches!(sy.kind, SymKind::Eq | SymKind::Value) { work.extend(sy.val.or(sy.expr)); }
            }
        }
        None
    }

    /// Whether the type TypeScript gives `e` may be, or hold, `any`, which a type parameter inferred from it then is: a value
    /// declared with a type that is not data, or whose type is written nowhere here (a parameter, an import, what one
    /// answers).
    pub(super) fn untyped(&self, e: &Expr, env: EId, depth: usize) -> bool {
        if depth > 16 { return true; }
        let go = |x: &Expr| self.untyped(x, env, depth + 1);
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Pending(_) | ExprKind::StyleMap { .. } => false,
            ExprKind::Bin { op, l, r } => matches!(op.as_str(), "&&" | "||" | "??") && (go(l) || go(r)),
            ExprKind::If { t, f, .. } | ExprKind::Catch { e: t, alt: f, .. } => go(t) || go(f),
            ExprKind::Arr(xs) => xs.iter().any(go),
            ExprKind::Rec(fs) => fs.iter().any(|f| match f { Field::Kv { v, .. } | Field::Spread(v) => go(v) }),
            ExprKind::Peek(x) | ExprKind::Latest(x) | ExprKind::Spread(x) | ExprKind::Await { e: x, .. } | ExprKind::Member { o: x, .. } | ExprKind::Index { o: x, .. } | ExprKind::Omit { e: x, .. } => go(x),
            ExprKind::Fn { stmts: None, body, .. } => self.untyped(body, self.walk.own_env(body, env), depth + 1),
            ExprKind::Call { f, args, .. } => match &f.k {
                // a prelude function answers a scalar, or (`map`, `filter`) what its arguments say
                ExprKind::Id(n) => match self.lookup(env, n) {
                    Some(s) => self.answers_untyped(s, depth) || self.generic(s) && args.iter().any(go),
                    None => !crate::reads::SCALAR_BUILTINS.contains(&n.as_str()) && (!matches!(n.as_str(), "map" | "filter") || args.iter().any(go)),
                },
                // (2026-12-21) a list method's answer is made of what its callback answers, and of what is put in the list
                ExprKind::Member { o, p, .. } => go(o) || matches!(p.as_str(), "map" | "flatMap" | "reduce" | "reduceRight" | "concat" | "with" | "toSpliced") && args.iter().any(go),
                _ => true,
            },
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return !matches!(n.as_str(), "undefined" | "NaN" | "Infinity" | "Math" | "Array") && !crate::reads::SCALAR_BUILTINS.contains(&n.as_str()) };
                let sy = &self.syms[s];
                if let Some(o) = sy.param_of { return self.param_index(o, s).and_then(|i| self.param_types(o).get(i).copied().flatten()).is_none_or(|t| !self.typed(t)); }
                match sy.kind {
                    SymKind::Comp | SymKind::Action | SymKind::Fn | SymKind::Import | SymKind::Source | SymKind::Eq | SymKind::Value => self.name_untyped(s, depth),
                    _ => true,
                }
            }
            _ => true,
        }
    }
    /// Whether the value named `s`, or what calling it answers, is so typed.
    pub(super) fn name_untyped(&self, s: SId, depth: usize) -> bool {
        let sy = &self.syms[s];
        if sy.kind == SymKind::Comp { return false; }
        if sy.from_module.is_some() || matches!(sy.kind, SymKind::Action | SymKind::Fn | SymKind::Import) { return self.answers_untyped(s, depth); }
        let go = |x: &Expr, env: EId| self.untyped(x, env, depth + 1);
        if let Some(t) = self.runs.declared_as(s) { return !self.typed(t); }
        // a closure's parameter is what TypeScript gives it there: of the source the closure updates, or of a list's items
        if let Some(f) = sy.of_fn {
            return if let Some(w) = self.runs.updates(f) { self.name_untyped(w, depth) } else { !self.closures.is_listed(f) || sy.srcs.iter().any(|&(x, xenv)| go(x, xenv)) };
        }
        let of = match &sy.fails_t { Some(FailsT::Expr { e, env, .. }) => Some((*e, *env)), _ => None };
        match sy.val.or(sy.expr).or(of) {
            Some((x, xenv)) => self.held.annotated.get(&(x as *const Expr)).map_or_else(|| go(x, xenv), |t| !self.typed(t)),
            None => true,
        }
    }

    /// Whether what a call of the function `s` answers is so typed.
    fn answers_untyped(&self, s: SId, depth: usize) -> bool {
        let sy = &self.syms[s];
        match (sy.fn_decl, sy.act_decl) {
            (Some(Decl::Fn { ret: Some(t), .. }), _) => !self.typed(t),
            (Some(Decl::Fn { tail, .. }), _) => sy.fn_tail.is_none_or(|(_, env)| self.untyped(tail, env, depth + 1)),
            (_, Some(Decl::Action { body, .. })) => {
                let mut out = vec![];
                returned_exprs(body, &mut out);
                out.iter().any(|e| self.walk.node(*e).is_none_or(|n| self.untyped(e, n.1, depth + 1)))
            }
            // (2026-12-21) an .rx import declared, in its own module, to answer data, with no type parameter
            _ if sy.answers_data => false,
            // an import is what its declaration says, or its signature
            _ => !self.held.types.as_ref().and_then(|ts| ts.imported(&sy.name)).map_or_else(|| !sy.value.as_ref().is_some_and(|v| v.any) && sy.undeclared.is_none(), |x| x.0),
        }
    }
    /// Whether what it answers may depend on the types of its arguments.
    fn generic(&self, s: SId) -> bool {
        let sy = &self.syms[s];
        match sy.fn_decl {
            Some(Decl::Fn { tparams, .. }) => tparams.is_some(),
            _ => sy.act_decl.is_none() && !sy.answers_data && self.held.types.as_ref().and_then(|ts| ts.imported(&sy.name)).is_none_or(|x| x.1),
        }
    }

    /// The index of `p` among the parameters of the named callable `o` (an action's, a fn's, a named closure's).
    pub(super) fn param_index(&self, o: SId, p: SId) -> Option<usize> {
        let sy = &self.syms[o];
        let n = self.syms[p].name.as_str();
        if let Some(Decl::Action { params, .. }) = sy.act_decl { return (self.syms[p].param_of == Some(o)).then(|| params.iter().position(|q| q == n)).flatten(); }
        if let Some(ps) = &sy.params { return (self.syms[p].param_of == Some(o)).then(|| ps.iter().position(|q| q.name == n)).flatten(); }
        match sy.val.map(|(v, _)| v) {
            Some(f @ Expr { k: ExprKind::Fn { params, .. }, .. }) if self.syms[p].of_fn == Some(f as *const Expr) => params.iter().position(|q| q == n),
            _ => None,
        }
    }

    /// The named callables (actions, fns, closures bound to a name) whose parameters `e` names, through the names of
    /// `let`s and equations it reads.
    fn param_owners(&self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>, out: &mut BTreeSet<SId>) {
        for n in names_of(e) {
            let Some(s) = self.lookup(env, strip_pre(&n)) else { continue };
            if !seen.insert(s) { continue; }
            let sy = &self.syms[s];
            if let Some(o) = sy.param_of.or_else(|| sy.of_fn.and_then(|f| self.held.closures.get(&f).copied())) { out.insert(o); continue; }
            if matches!(sy.kind, SymKind::Eq | SymKind::Value) {
                if let Some((x, xenv)) = sy.val.or(sy.expr) { self.param_owners(x, xenv, seen, out); }
            }
        }
    }

    /// C-3, O-4b (2026-12-18, follow-ups 3): the positions of a named callable's parameters declared as data (not a rest
    /// parameter), as its value carries them (`Value::data`); an import's, as its signature says (`data(…)`).
    pub(super) fn data_positions(&self, s: SId) -> Vec<usize> {
        let sy = &self.syms[s];
        // an imported one: its signature's `data` row (its parameters' types are its module's names, not this one's)
        if let Some(d) = &sy.sig_data { return d.clone(); }
        if sy.from_module.is_some() || sy.imported.is_some() { return vec![]; }
        let rest = sy.params.as_ref().and_then(|ps| ps.iter().position(|p| p.rest));
        self.param_types(s).into_iter().enumerate().filter(|&(i, t)| Some(i) != rest && self.data_type(t)).map(|(i, _)| i).collect()
    }

    /// (2026-12-21) whether `e` is, by the types declared on the way to it, data: a value that holds no function
    /// (`data_type`), so that a method called on it is the built-in and never something it holds. A parameter or an
    /// arrow's parameter declared as data; a `let` or an equation of such a value; a field or an item of one; the item a
    /// list method's callback is given from a data list; what a list method that answers the list's own items gives
    /// (`DATA_ITEMS`); a call of a fn declared to answer data (an import's, as its module's signature says); a choice,
    /// `??`, `||` or `&&` of data; a list or a record written of data; a literal or an operator's answer; a source of this
    /// module declared as data, once what sources hold is known. Anything else is
    /// not (an untyped parameter, a callback's answer, a JS value). Bounded: past 32 steps, not data.
    pub(super) fn data_expr(&self, e: &Expr, env: EId, depth: usize) -> bool {
        if depth > 32 { return false; }
        let go = |x: &Expr, xenv: EId| self.data_expr(x, xenv, depth + 1);
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } => true,
            ExprKind::Bin { op, l, r } => !matches!(op.as_str(), "??" | "||" | "&&") || go(l, env) && go(r, env),
            ExprKind::If { t, f, .. } => go(t, env) && go(f, env),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => go(o, env),
            ExprKind::Arr(items) => items.iter().all(|x| match &x.k { ExprKind::Spread(i) => go(i, env), _ => go(x, env) }),
            ExprKind::Rec(fields) => fields.iter().all(|f| match f {
                Field::Kv { v, computed, .. } => computed.is_none() && go(v, env),
                Field::Spread(x) => go(x, env),
            }),
            ExprKind::Call { f, args, .. } => {
                if let Some((o, m)) = method_callee(f) {
                    return DATA_ITEMS.contains(&m.as_str()) && go(o, env) && (m != "concat" && m != "with" || args.iter().all(|a| match &a.k { ExprKind::Spread(i) => go(i, env), _ => go(a, env) }));
                }
                let ExprKind::Id(n) = &f.k else { return false };
                let Some(s) = self.lookup(env, n) else { return false };
                self.syms[s].kind == SymKind::Fn && self.declared_data(s)
            }
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return false };
                let sy = &self.syms[s];
                if let Some(o) = sy.param_of {
                    return self.param_index(o, s).and_then(|i| self.param_types(o).get(i).copied().flatten()).is_some_and(|t| self.data_type(Some(t)));
                }
                if let Some(f) = sy.of_fn {
                    // SAFETY: an expression of the program this checker borrows
                    let f = unsafe { &*f };
                    let ExprKind::Fn { ptypes, .. } = &f.k else { return false };
                    if let Some(t) = sy.param_ix.and_then(|i| ptypes.get(i).cloned().flatten()) { return self.data_type(Some(&t)); }
                    if let Some(owner) = self.held.closures.get(&(f as *const Expr)).copied() {
                        return sy.param_ix.and_then(|i| self.param_types(owner).get(i).copied().flatten()).is_some_and(|t| self.data_type(Some(t)));
                    }
                    // a reduction's callback, of a data list: its item, and its accumulator when the first value is data
                    // (none given: the first item). TypeScript fixes the accumulator's type from that value and checks
                    // each answer against it.
                    if let Some((o, init, oenv)) = self.closures.reduced_of(f) {
                        return match sy.param_ix {
                            Some(0) => go(o, oenv) && init.is_none_or(|i| go(i, oenv)),
                            Some(1) => go(o, oenv),
                            _ => false,
                        };
                    }
                    return sy.param_ix == Some(0) && sy.item_of.is_some_and(|(o, oenv)| go(o, oenv));
                }
                // a source of this module declared as data, no function written to it (`held.data`)
                if sy.kind == SymKind::Source { return self.held.collected && self.held.data.contains(&s); }
                if sy.kind == SymKind::Eq && !sy.param && sy.from_module.is_none() && sy.imported.is_none() {
                    if let Some((x, xenv)) = sy.val.or(sy.expr) { return go(x, xenv); }
                }
                false
            }
            _ => false,
        }
    }

    /// (2026-12-21) whether `e` is, by the types declared on the way to it, a list or a primitive, whatever a list holds
    /// (`rows: Op[]`, an `Op` with a function field; `rows: T[]`, `T extends Row`): a list method called on it is the
    /// built-in, as `data_expr` says of data. What the list holds is still read.
    pub(super) fn list_expr(&self, e: &Expr, env: EId) -> bool {
        self.held.types.as_ref().is_some_and(|ts| self.type_of(e, env, 0).is_some_and(|t| ts.listed(&t)))
    }
    fn type_of(&self, e: &Expr, env: EId, depth: usize) -> Option<super::shapes::TypeAt<'a>> {
        if depth > 32 { return None; }
        let ts = self.held.types.as_ref()?;
        let go = |x: &Expr, xenv: EId| self.type_of(x, xenv, depth + 1);
        match &e.k {
            ExprKind::Arr(_) => Some(ts.written("unknown[]")),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||") => go(l, env).filter(|t| matches!(&r.k, ExprKind::Arr(xs) if xs.is_empty()) || go(r, env).is_some_and(|x| ts.alike(t, &x))),
            ExprKind::If { t, f, .. } => go(t, env).filter(|a| go(f, env).is_some_and(|b| ts.alike(a, &b))),
            ExprKind::Member { o, p, .. } => ts.part(&go(o, env)?, p),
            ExprKind::Index { o, i, .. } => ts.part(&go(o, env)?, &lit_key(i).filter(|k| k.parse::<usize>().is_err()).unwrap_or_else(|| "*".into())),
            ExprKind::Call { f, .. } => {
                if let Some((o, m)) = method_callee(f) {
                    let t = go(o, env).filter(|t| ts.listed(t))?;
                    return match m.as_str() {
                        "filter" | "slice" | "toReversed" | "toSorted" | "reverse" | "sort" | "concat" | "with" | "toSpliced" | "splice" => Some(t),
                        "find" | "findLast" | "at" | "pop" | "shift" => ts.part(&t, "*"),
                        "map" | "flatMap" => Some(ts.written("unknown[]")),
                        _ => None,
                    };
                }
                let ExprKind::Id(n) = &f.k else { return None };
                let sy = &self.syms[self.lookup(env, n)?];
                match sy.fn_decl { Some(Decl::Fn { ret: Some(t), .. }) if sy.kind == SymKind::Fn => Some(ts.written(t)), _ => None }
            }
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                let sy = &self.syms[s];
                if let Some(o) = sy.param_of { return self.param_index(o, s).and_then(|i| self.param_types(o).get(i).copied().flatten()).map(|t| ts.written(t)); }
                if let Some(f) = sy.of_fn {
                    // SAFETY: an expression of the program this checker borrows
                    let f = unsafe { &*f };
                    let ExprKind::Fn { ptypes, .. } = &f.k else { return None };
                    if let Some(t) = sy.param_ix.and_then(|i| ptypes.get(i).cloned().flatten()) { return Some(ts.written(&t)); }
                    if let Some((o, init, oenv)) = self.closures.reduced_of(f) {
                        return match (sy.param_ix, init) {
                            (Some(0), Some(i)) => go(i, oenv),
                            (Some(0 | 1), _) => ts.part(&go(o, oenv)?, "*"),
                            _ => None,
                        };
                    }
                    return ts.part(&sy.item_of.filter(|_| sy.param_ix == Some(0)).and_then(|(o, oenv)| go(o, oenv))?, "*");
                }
                if let Some(t) = self.runs.declared_as(s) { return Some(ts.written(t)); }
                if sy.kind == SymKind::Eq && !sy.param && sy.from_module.is_none() && sy.imported.is_none() {
                    let (x, xenv) = sy.val.or(sy.expr)?;
                    return self.held.annotated.get(&(x as *const Expr)).map(|t| ts.written(t)).or_else(|| go(x, xenv));
                }
                None
            }
            _ => None,
        }
    }

    /// (2026-12-21) whether `e` is a call that answers data as TypeScript checks it: the fn is declared to, and neither what
    /// it answers nor anything it is given may be `any`, which TypeScript lets through.
    pub(super) fn answers_data(&self, e: &Expr, env: EId) -> bool {
        let ExprKind::Call { f, args, .. } = &e.k else { return false };
        let ExprKind::Id(n) = &f.k else { return false };
        self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Fn && self.answers_scalar(s)) && !args.iter().any(|a| self.untyped(a, env, 0))
    }
    /// Whether the fn `s` is declared to answer a string, a number or a boolean, and does (an import: to answer data, as its
    /// signature says). A record or a list declared as data may be of a wider type, with a closure in a field TypeScript
    /// does not look at (`fn narrow(t: Time): Time => t`, given `wide(t)`): what the fn answers is read.
    fn answers_scalar(&self, s: SId) -> bool {
        let sy = &self.syms[s];
        self.declared_data(s) && (sy.from_module.is_some() || sy.imported.is_some() || matches!(sy.fn_decl, Some(Decl::Fn { ret: Some(t), .. }) if self.scalar(t)))
    }
    fn scalar(&self, t: &str) -> bool { self.held.types.as_ref().is_some_and(|ts| ts.scalar(&ts.written(t))) }
    /// Whether the fn `s` is declared to answer data, a fixed type of its own, and what it answers is typed so.
    pub(super) fn declared_data(&self, s: SId) -> bool {
        let sy = &self.syms[s];
        if sy.from_module.is_some() || sy.imported.is_some() { return sy.answers_data; }
        matches!(sy.fn_decl, Some(Decl::Fn { ret: Some(t), tparams: None, .. }) if self.data_type(Some(t))) && sy.fn_tail.is_some_and(|(tail, env)| !self.untyped(tail, env, 0))
    }

    /// The declared type of each parameter of a named callable (`None`: not declared).
    fn param_types(&self, s: SId) -> Vec<Option<&str>> {
        let sy = &self.syms[s];
        if let Some(Decl::Action { params, ptypes, .. }) = sy.act_decl { return (0..params.len()).map(|i| ptypes.get(i).and_then(Option::as_deref)).collect(); }
        if let Some(ps) = &sy.params { return ps.iter().map(|p| p.ty.as_deref()).collect(); }
        match sy.val.map(|(v, _)| &v.k) {
            Some(ExprKind::Fn { ptypes, params, .. }) => (0..params.len()).map(|i| ptypes.get(i).and_then(Option::as_deref)).collect(),
            _ => vec![],
        }
    }

    /// Whether `e` is declared, on the way to it, as a string, a number or a boolean.
    pub(super) fn scalar_read(&self, e: &Expr, env: EId) -> bool {
        self.held.types.as_ref().is_some_and(|ts| self.type_of(e, env, 0).is_some_and(|t| ts.scalar(&t)))
    }
    /// What is written to a source that may hold a function: each value, its scope, the path, and whether it may be an
    /// updater (W-6).
    pub(super) fn written_to(&self, s: SId) -> Vec<(&'a Expr, EId, Vec<String>, bool)> {
        if self.held.data.contains(&s) { return vec![]; }
        self.held.parts.get(&s).into_iter().flatten().map(|p| (p.e, p.env, p.path.clone(), !p.init && updater_syntax(self, p.e, p.env))).collect()
    }
    /// Whether the parameter at `i` of a named callable is declared as a string, a number or a boolean.
    pub(super) fn scalar_param(&self, s: SId, i: usize) -> bool { self.param_types(s).get(i).copied().flatten().is_some_and(|t| self.scalar(t)) }

    /// Whether another module may give this source, declared as data, a value its type does not show whole.
    pub(super) fn open_source(&self, s: SId) -> bool { self.held.outside.contains(&s) }

    /// A local source with no other possible writes.
    pub(super) fn initial_only(&self, s: SId) -> Option<(&'a Expr, EId)> {
        match self.held.parts.get(&s)?.as_slice() { [p] if p.init => Some((p.e, p.env)), _ => None }
    }

    /// C-3: whether a read source may change after its first value: one of this module written here, or an import (its
    /// module may write it).
    pub(super) fn may_change(&self, s: SId) -> bool {
        match self.held.parts.get(&s) {
            Some(ps) => ps.iter().any(|p| !p.init),
            None => self.syms[s].kind == SymKind::Source,
        }
    }
}

/// The expressions a block's `return`s give, through `if`, `for`, `try` and nested blocks (not a closure's).
pub(super) fn returned_exprs<'e>(ss: &'e [Stmt], out: &mut Vec<&'e Expr>) {
    for s in ss {
        match &s.k {
            StmtKind::Return(Some(e)) => out.push(e),
            StmtKind::Sif { t, f, .. } => { returned_exprs(t, out); returned_exprs(f, out); }
            StmtKind::For { body, .. } | StmtKind::Action(body) => returned_exprs(body, out),
            StmtKind::Try { body, handler, fin, .. } => {
                returned_exprs(body, out);
                returned_exprs(handler.as_deref().unwrap_or_default(), out);
                returned_exprs(fin.as_deref().unwrap_or_default(), out);
            }
            _ => {}
        }
    }
}

/// Whether a write is of a function the runtime applies (W-6), as `written_results` reads it: a closure written there, a
/// name of one, or a named fn.
fn updater_syntax(c: &Checker, e: &Expr, env: EId) -> bool {
    let (mut f, mut scope) = (e, env);
    let mut seen = HashSet::new();
    loop {
        match &f.k {
            ExprKind::Fn { .. } => return true,
            ExprKind::Id(n) => {
                let Some(s) = c.lookup(scope, n) else { return false };
                let sym = &c.syms[s];
                if !seen.insert(s) { return false; }
                if sym.kind == SymKind::Fn && sym.fn_tail.is_some() { return true; }
                if !matches!(sym.kind, SymKind::Eq | SymKind::Value) { return false; }
                let Some(alias) = sym.expr.or(sym.val) else { return false };
                (f, scope) = alias;
            }
            _ => return false,
        }
    }
}

/// What a parameter may hold, by mention: `flat`, whole and at every path, to the depth a call's path is read (an item
/// of a list given, a field of it).
fn everywhere(flat: Value) -> Value {
    if flat.empty() { return flat; }
    let flat = Value { fields: List::default(), ..flat };
    let mut out = flat.clone();
    for _ in 0..crate::value::At::DEEPEST {
        let mut next = flat.clone();
        next.fields.push(("*".into(), out));
        out = next;
    }
    out
}

/// A value whose parameter places are not given here (a callable's that is not the part's, past the substitution): each
/// is opaque where it stands (a field, an answer), and nothing else is. `depth`: how many closures in the value stands (a
/// place `depth` or more levels out is the part's; one nearer is a closure's own, given when it is called).
pub(super) fn opaque_args(mut v: Value, depth: usize) -> Value {
    let before = v.args.len();
    v.args.retain(|a| a.0 < depth);
    if v.args.len() < before { v.absorb_opaque(true, false); }
    v.runs = std::mem::take(&mut v.runs).map(|(t, a, m)| (opaque_args(t, depth), a.map(|x| opaque_args(x, depth)), m));
    v.answers = std::mem::take(&mut v.answers).into_iter().map(|(t, a, p, w)| (opaque_args(t, depth), a.map(|x| opaque_args(x, depth)), p, w)).collect();
    v.fields = std::mem::take(&mut v.fields).into_iter().map(|(k, f)| (k, opaque_args(f, depth))).collect();
    v.result = v.result.take().map(|r| Box::new(opaque_args(*r, depth + 1)));
    v
}
