//! What a component is given, used once it may say something else: after a wait (SC-2e), and beside a draft (RG-2e).

use super::*;
use super::runs::Editor;
use crate::signature::Draft;

/// What an event's dispatch is steered with: nothing once it is over.
const EVENT_CONTROLS: [&str; 3] = ["preventDefault", "stopPropagation", "stopImmediatePropagation"];
/// AC-4b: whether what a run calls out of an argument is a function its caller wrote: no method of data, of an event or of its
/// element.
pub(super) fn calls_given(at: &At) -> bool {
    let Some(last) = at.1.last().map(String::as_str) else { return true };
    !matches!(at.1[0].as_str(), "target" | "currentTarget") && !crate::reads::DATA_METHODS.contains(&last) && !EVENT_CONTROLS.contains(&last)
}

impl<'a> Checker<'a> {
    /// SC-2e: data a component was given, read by a run after it waited: the props may describe another entity by then, or
    /// nothing. An action called after the wait is read as part of it.
    pub(super) fn props_after_await(&mut self) {
        let runs = self.runs.take_bodies();
        let of: HashMap<SId, usize> = runs.iter().enumerate().filter_map(|(i, r)| r.me.filter(|&s| self.syms[s].kind == SymKind::Action).map(|s| (s, i))).collect();
        let (mut said, mut late) = (HashSet::new(), IndexSet::new());
        let (mut found, mut expired) = (vec![], IndexMap::new());
        let mut handed = vec![];
        let mut read = |me: &Self, r: &RunBody, waited: bool, late: &mut IndexSet<usize>| {
            let k = crate::kept::kept(r.stmts, r.bound, &|n| me.lookup(r.env, n).is_some(), waited);
            // 2026-12-17: `let p = props` names the props, which a run keeps live (their parts are read through them)
            let aliases = props_aliases(me, r);
            if !waited { for (f, taken) in &k.handed { handed.push((*f, taken.clone(), r.env, aliases.clone())); } }
            for (e, bound) in k.late {
                // SAFETY: an expression of the run's statements, which live as long as the program
                let e = unsafe { &*e };
                Sub::E(e).visit(&mut |n| {
                    let Node::E(x) = n else { return false };
                    if let ExprKind::Call { f, .. } = &x.k {
                        let ExprKind::Id(n) = &f.k else { return true };
                        if !bound.contains(n) { late.extend(me.lookup(r.env, n).and_then(|s| of.get(&s))); }
                    }
                    !matches!(x.k, ExprKind::Fn { .. })
                });
                me.expired(e, r.stmts, waited, &mut expired);
                let mut reads = IndexMap::new();
                let bound: HashSet<String> = bound.into_iter().filter(|n| !aliases.contains(n)).collect();
                effect_reads(e, &bound, &mut reads, &ReadPreds { is_fn: &|x| me.fn_valued(x, r.env), is_source: &|_| false, is_replaced: &|_| false });
                for (path, span) in reads {
                    let root = read_root(&path);
                    let narrowed = me.lookup(r.env, root).is_some_and(|s| me.narrowed_here(r.env, root, s));
                    let given = narrowed || aliases.contains(root) || me.lookup(r.env, root).is_some_and(|s| me.syms.of_props(s, &mut HashSet::new()));
                    let narrowed = narrowed.then(|| root.to_string());
                    if given && said.insert((span.start, span.end)) { found.push((path, span, waited, narrowed, me.line_at(e, span))); }
                }
            }
        };
        for r in &runs { read(self, r, false, &mut late); }
        let mut i = 0;
        while let Some(&r) = late.get_index(i) { read(self, &runs[r], true, &mut late); i += 1; }
        self.runs.give_bodies(runs);
        for (x, (what, method, later)) in expired {
            // SAFETY: as above
            let x = unsafe { &*x };
            if let Some(&(_, _, l)) = self.walk.node(x) { self.line = l; }
            let (why, when) = if later { ("this runs after a caller's `await`", "before that `await`") } else { ("after an `await`", "before the `await`") };
            self.err_site(x.span, "EXPIRED_EVENT_FIELD", "SC-4a", format!("{why}, {what}.{method}() does nothing: by then the browser has sent the event on and done its own part, a form submitted, a link followed. Call it {when}; if the answer decides, prevent it first and do that part yourself afterwards"));
        }
        // a closure the run hands on, run later, that sends what the run took beside what the props say then
        let mut paired = vec![];
        for (f, taken, env, aliases) in handed {
            // SAFETY: a closure of a run's statements, which live as long as the program
            let f = unsafe { &*f };
            if self.releases.is_now(f) { continue; }
            let ExprKind::Fn { params, body, stmts, .. } = &f.k else { continue };
            let mut free = IndexSet::new();
            free_names(f, &HashSet::new(), &mut free);
            let Some(took) = free.iter().find(|n| taken.get(n.as_str()).copied().unwrap_or(false) || n.starts_with('$') && n[1..].chars().all(|c| c.is_ascii_digit()) && self.lookup(env, n).is_some()).cloned() else { continue };
            let mut bound: HashSet<String> = taken.keys().filter(|n| !aliases.contains(*n)).cloned().chain(params.iter().cloned()).collect();
            let mut exprs = vec![];
            match stmts {
                None => exprs.push(&**body),
                Some(ss) => Sub::S(ss).visit(&mut |n| match n {
                    Node::E(e) => { exprs.push(e); false }
                    Node::S(Stmt { k: StmtKind::Let { name, .. } | StmtKind::For { name, .. }, .. }) => { bound.insert(name.clone()); true }
                    _ => true,
                }),
            }
            for e in exprs {
                let mut reads = IndexMap::new();
                effect_reads(e, &bound, &mut reads, &ReadPreds { is_fn: &|x| self.fn_valued(x, env), is_source: &|_| false, is_replaced: &|_| false });
                for (path, span) in reads {
                    let root = read_root(&path);
                    let given = aliases.contains(root) || self.lookup(env, root).is_some_and(|s| self.syms.of_props(s, &mut HashSet::new()) || self.narrowed_here(env, root, s));
                    if given && said.insert((span.start, span.end)) {
                        paired.push((path, span, took.clone(), self.line_at(e, span)));
                    }
                }
            }
        }
        for (path, span, took, line) in paired {
            if let Some(l) = line { self.line = l; }
            let name = match path.rsplit_once('.') { Some((_, n)) => n.to_string(), None => format!("{path}0") };
            self.err_site(span, "PROP_AFTER_AWAIT", "SC-2e", format!("this closure runs later, after the run that made it, and reads {path} beside {took}, which the run took as it made the closure: by then {path} may be another entity's, or gone, and {took} would be sent as that one's. Take it with {took}, `let {name} = {path}` before the closure, and use {name} in it; if what it is when the closure runs is what you mean, say so: `peek({path})`"));
        }
        for (path, span, later, narrowed, line) in found {
            if let Some(l) = line { self.line = l; }
            let (why, pass) = if later { ("this runs after a caller's `await` and", " and pass it") } else { ("after an `await`, this", "") };
            let name = match path.rsplit_once('.') { Some((_, n)) => n.to_string(), None => format!("{path}0") };
            let what = match narrowed {
                // RG-1c: the branch stays open while the value changes to another that is not empty
                Some(x) => format!(", which `{{if {x} {{ … }}}}` narrows here: {x} may hold another entity by then (the branch stays open while it does), or be gone"),
                None => ": the component may have been given another entity by then, or be gone".to_string(),
            };
            self.err_site(span, "PROP_AFTER_AWAIT", "SC-2e", format!("{why} reads {path}{what}, and the work would go on with the wrong one. Take it before the `await`{pass}, `let {name} = {path}`; if what it is at that moment is what you mean, say so: `peek({path})`"));
        }
    }
    /// The line of the part of `e` at `span`.
    fn line_at(&self, e: &Expr, span: Span) -> Option<i64> {
        let at = Sub::E(e).first(|n| match n { Node::E(x) if x.span == span => Some(x), _ => None })?;
        self.walk.node(at).map(|&(_, _, l)| l)
    }
    /// RG-1c, SC-2e: whether `name`, read in `env`, is the value a `{if name { … }}` around it narrows.
    fn narrowed_here(&self, env: EId, name: &str, s: SId) -> bool {
        let mut at = Some(env);
        while let Some(e) = at {
            if self.runs.narrowed().iter().any(|(n_env, n, t)| *n_env == e && n == name && *t == s) { return true; }
            if self.syms.here(e, name).is_some() { return false; }
            at = self.syms.outer(e);
        }
        false
    }
    /// SC-4a: what steers an event's dispatch, called on a parameter in an expression that runs after a wait.
    fn expired(&self, e: &Expr, run: &[Stmt], later: bool, out: &mut IndexMap<*const Expr, (String, String, bool)>) {
        Sub::E(e).visit(&mut |n| {
            let Node::E(x) = n else { return true };
            let ExprKind::Call { f, .. } = &x.k else { return true };
            let Some((o, m)) = method_callee(f).filter(|(_, m)| EVENT_CONTROLS.contains(&m.as_str())) else { return true };
            let (Some((root, _)), Some(&(_, env, _))) = (if let ExprKind::Id(n) = &o.k { Some((n.as_str(), vec![])) } else { field_path(o) }, self.walk.node(x)) else { return true };
            // the parameter of a closure the run makes is another event's
            let mut inner = HashSet::new();
            Sub::S(run).visit(&mut |n| { if let Node::E(f @ Expr { k: ExprKind::Fn { .. }, .. }) = n { inner.insert(f as *const Expr); } true });
            let mut id = self.lookup(env, root);
            for _ in 0..32 {
                let Some(s) = id.map(|s| &self.syms[s]) else { break };
                if s.param_ix.is_some() {
                    if !s.of_fn.is_some_and(|f| inner.contains(&f)) { out.entry(x).or_insert((show(o), m.to_string(), later)); }
                    break;
                }
                id = match s.val { Some((Expr { k: ExprKind::Id(n), .. }, scope)) => self.lookup(scope, n), _ => None };
            }
            true
        });
    }
    /// RG-2e: an editor that keeps a draft while its props move on to another entity, and uses the draft beside what they say
    /// now. Advice: the program may mean to keep it. What an imported one keeps is in its signature (`drafts`).
    pub(super) fn draft_identity(&mut self) {
        let editors = self.runs.take_editors();
        let (mut given, mut drafts): (HashMap<RId, PropReads>, HashMap<RId, Vec<Draft>>) = Default::default();
        for (r, d) in self.syms.declared_components() {
            let g = given_names(d);
            drafts.insert(r, drafts_of(d, &g));
            given.insert(r, g);
        }
        // a component that hands on its own prop has the draft of the one it hands it to
        let mut more = true;
        while std::mem::take(&mut more) {
            for ed in &editors {
                let Some(owner) = self.regions[self.reg(ed.env)].component.filter(|o| drafts.contains_key(o)) else { continue };
                for Draft { name, seed, uses, inner } in self.drafts_in(ed, &drafts).to_vec() {
                    let inner = inner.unwrap_or_else(|| self.syms[ed.comp].name.clone());
                    for a in uses.iter().flat_map(|u| self.giving(ed, &u[1..])) {
                        let (reads, _) = given_reads(Sub::E(&a.e), &given[&owner]);
                        for (path, fields) in reads {
                            let root = path.split(['.', '[', '?']).next().unwrap();
                            if !self.lookup(ed.env, root).is_some_and(|s| matches!(self.syms[s].kind, SymKind::Props | SymKind::Eq)) { continue; }
                            let mine = drafts.get_mut(&owner).unwrap();
                            let i = mine.iter().position(|d| d.name == name && d.inner.as_ref() == Some(&inner)).unwrap_or_else(|| {
                                mine.push(Draft { name: name.clone(), seed: seed.clone(), uses: vec![], inner: Some(inner.clone()) });
                                mine.len() - 1
                            });
                            if mine[i].uses.iter().any(|u| u[0] == path) { continue; }
                            mine[i].uses.push(std::iter::once(path).chain(fields).collect());
                            more = true;
                        }
                    }
                }
            }
        }
        let mut said = vec![];
        for ed in &editors {
            let tag = &self.syms[ed.comp].name;
            for Draft { name, seed, uses, inner } in self.drafts_in(ed, &drafts) {
                let Some(other) = uses.iter().find(|u| self.giving(ed, &u[1..]).any(|a| self.replaceable(&a.e, ed.env, &mut HashSet::new()))) else { continue };
                let who = inner.as_ref().map_or(format!("<{tag}>"), |i| format!("the <{i}> in <{tag}>"));
                let keeps = if seed.is_empty() { format!("keeps in {name} what is typed") } else { format!("takes {name} from {seed} once") };
                let beside = if inner.is_some() { format!("<{tag}> gives it") } else { "uses it beside".into() };
                said.push((ed.span, ed.line, format!("{who} {keeps}, and {beside} {}, which can change to another entity's here: what was typed for one is then sent as the other's. Give the editor a key, `<{tag} key={{…id}} … />`, so that it starts over, or write {name} in an `effect changes (…)` to keep it on purpose", other[0])));
            }
        }
        self.runs.keep_drafts(drafts);
        for (span, line, msg) in said { self.report.advise(span, line, "DRAFT_IDENTITY", "RG-2e", msg); }
    }
    fn drafts_in<'d>(&'d self, ed: &Editor, own: &'d HashMap<RId, Vec<Draft>>) -> &'d [Draft] {
        let Some(r) = self.syms[ed.comp].comp_region else { return &[] };
        own.get(&r).or(self.regions[r].sig.as_ref().map(|s| &s.drafts)).map_or(&[], Vec::as_slice)
    }
    /// The attributes of an application that give one of `fields` (any, where it is not known which), but for what a row
    /// around it renews.
    fn giving<'s>(&'s self, ed: &Editor<'a>, fields: &'s [String]) -> impl Iterator<Item = &'a Attr> + 's {
        let env = ed.env;
        ed.attrs.iter().filter(move |a| (fields.is_empty() || fields.contains(&a.name)) && !self.row_keyed(&a.e, env))
    }
    /// RG-2e (2026-12-17): whether a row around `env` over a list of one identity of what `e` reads, `for k in [cur.id]`
    /// around `note={cur}`, ends the application whenever that changes: as `key={cur.id}` does.
    fn row_keyed(&self, e: &Expr, env: EId) -> bool {
        let mut names = IndexSet::new();
        reads_outside_peek(Node::E(e), &mut names);
        let mut keys: Vec<SId> = vec![];
        let mut at = Some(env);
        while let Some(x) = at {
            for s in self.syms.bound(x) {
                let Some((Expr { k: ExprKind::Arr(items), .. }, lenv)) = self.syms[s].row_of else { continue };
                let [item] = items.as_slice() else { continue };
                // a record source is one object however often it is replaced (ST-1): a row over it is not renewed
                let root = match &item.k { ExprKind::Id(n) if self.sort_of(item, lenv, &[], 0) == Some(false) => Some(n.as_str()), ExprKind::Id(_) => None, _ => field_root(item) };
                keys.extend(root.and_then(|r| self.lookup(lenv, r)));
            }
            at = self.syms.outer(x);
        }
        !names.is_empty() && names.iter().all(|n| self.lookup(env, n).is_some_and(|s| keys.contains(&s)))
    }
    /// Whether what `e` answers can be another value later: it reads a source that is written whole. A row is its own, but for
    /// one over the source itself, `for x in [source]`: a record source is one object however often it is replaced (ST-1).
    fn replaceable(&self, e: &Expr, env: EId, seen: &mut HashSet<SId>) -> bool {
        let mut names = IndexSet::new();
        reads_outside_peek(Node::E(e), &mut names);
        names.iter().any(|n| {
            let Some(s) = self.lookup(env, n).filter(|&s| seen.insert(s)) else { return false };
            let s0 = &self.syms[s];
            if let Some((list, env)) = s0.row_of {
                let ExprKind::Arr(items) = &list.k else { return false };
                return items.iter().any(|x| {
                    let ExprKind::Id(n) = &x.k else { return false };
                    self.lookup(env, n).is_some_and(|t| self.syms[t].kind == SymKind::Source && self.runs.replaced(t)) && self.sort_of(x, env, &[], 0) == Some(true)
                });
            }
            let from = s0.carried_expr.or(s0.expr.filter(|_| s0.kind == SymKind::Source && s0.question));
            s0.kind == SymKind::Source && self.runs.replaced(s) || from.is_some_and(|(e, at)| !matches!(e.k, ExprKind::Use(_)) && self.replaceable(e, at, seen))
        })
    }
}
/// The props' name, and the equations that read them, each with the props it reads.
type PropReads<'e> = HashMap<&'e str, Option<Vec<String>>>;
/// What `part` reads of the props, by its text with the props that comes from (none: not known which), and every name it
/// reads. What it calls is no read of data.
fn given_reads<'e>(part: Sub<'e>, given: &PropReads) -> (IndexMap<String, Vec<String>>, HashSet<&'e str>) {
    let (mut props, mut names) = (IndexMap::new(), HashSet::new());
    part.visit(&mut |n| {
        let Node::E(x) = n else { return true };
        let path = match &x.k { ExprKind::Id(n) => Some((n.as_str(), vec![])), _ => field_path(x) };
        if let Some((from, path)) = path {
            names.insert(from);
            if let Some(of) = given.get(from) { props.insert(show(x), of.clone().unwrap_or_else(|| path.into_iter().next().flatten().into_iter().collect())); }
            return false;
        }
        if let ExprKind::Call { f, args, .. } = &x.k {
            if matches!(f.k, ExprKind::Id(_)) || field_path(f).is_some() {
                for a in args {
                    let (p, ns) = given_reads(Sub::E(a), given);
                    props.extend(p);
                    names.extend(ns);
                }
                return false;
            }
        }
        true
    });
    (props, names)
}
fn given_names(d: &Decl) -> PropReads<'_> {
    let Decl::Component { props, decls, .. } = d else { return HashMap::new() };
    let mut given: PropReads = HashMap::from([(props.as_str(), None)]);
    for x in decls {
        let Decl::Eq { name, e, .. } = x else { continue };
        let mut ns = IndexSet::new();
        reads_outside_peek(Node::E(e), &mut ns);
        if !ns.iter().any(|n| given.contains_key(n.as_str())) { continue; }
        let (from, _) = given_reads(Sub::E(e), &given);
        let known = from.values().all(|f| !f.is_empty());
        given.insert(name, Some(if known { from.into_values().flatten().collect::<IndexSet<_>>().into_iter().collect() } else { vec![] }));
    }
    given
}
/// The last name of a path that says which entity it is about.
static NAMES_ENTITY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(^|\.)(id|key|slug|uuid)$|(Id|ID|Slug|Uuid)$").unwrap());
static TYPED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(currentTarget|target)\.value\b").unwrap());
/// RG-2e: the drafts a component keeps, by its text: a source it writes and no effect does, that either starts from a prop
/// (`peek`) or holds what an event brought, and that an action or a closure uses beside another read of the props. One that
/// starts from no prop counts only where what is done names an entity: `send(props.id, draft)`. So does what a call made
/// with such a prop, `form = createForm({ initial: peek(props.note) })`, that no effect touches.
fn drafts_of(d: &Decl, given: &PropReads) -> Vec<Draft> {
    let Decl::Component { decls, view, .. } = d else { return vec![] };
    let (mut runs, mut settles, mut written, mut typed, mut handlers, mut reset) = (vec![], HashSet::new(), HashSet::new(), HashSet::new(), HashSet::new(), HashSet::new());
    for part in [Sub::D(decls), Sub::M(view)] {
        part.visit(&mut |n| {
            match n {
                Node::S(Stmt { k: StmtKind::Write { target, e }, .. }) => {
                    written.insert(target.name.as_str());
                    if TYPED.is_match(&show(e)) { typed.insert(target.name.as_str()); }
                }
                Node::D(Decl::Effect { body, .. }) => {
                    reset.extend(given_reads(Sub::S(body), given).1);
                    Sub::S(body).visit(&mut |n| { if let Node::S(Stmt { k: StmtKind::Write { target, .. }, .. }) = n { settles.insert(target.name.as_str()); } true });
                }
                Node::D(Decl::Action { body, .. }) | Node::S(Stmt { k: StmtKind::Action(body), .. }) => runs.push((Sub::S(body), true)),
                Node::M(Markup { kind: MarkupKind::El { attrs, .. }, .. }) => for a in attrs.iter().filter(|a| a.name.strip_prefix("on").is_some_and(|n| n.starts_with(|c: char| c.is_ascii_uppercase()))) {
                    let ExprKind::Fn { params, .. } = &a.e.k else { continue };
                    handlers.insert(std::ptr::from_ref(&a.e));
                    Sub::E(&a.e).visit(&mut |n| {
                        if let Node::S(Stmt { k: StmtKind::Write { target, e }, .. }) = n {
                            let (_, names) = given_reads(Sub::E(e), given);
                            if params.iter().any(|p| names.contains(p.as_str())) { typed.insert(target.name.as_str()); }
                        }
                        true
                    });
                },
                Node::E(f @ Expr { k: ExprKind::Fn { body, stmts, .. }, .. }) => runs.push((stmts.as_deref().map_or(Sub::E(body), Sub::S), handlers.contains(&std::ptr::from_ref(f)))),
                _ => {}
            }
            true
        });
    }
    let used: Vec<_> = runs.iter().map(|(r, acts)| (given_reads(*r, given), *acts)).collect();
    decls.iter().filter_map(|x| {
        let (name, seed, made) = match x {
            Decl::Source { name, init, question: false, .. } if written.contains(name.as_str()) && !settles.contains(name.as_str()) => {
                let seed = if matches!(init.k, ExprKind::Peek(_)) { given_reads(Sub::E(init), given).0 } else { IndexMap::new() };
                if seed.is_empty() && !typed.contains(name.as_str()) { return None; }
                (name, seed, false)
            }
            Decl::Eq { name, e: Expr { k: ExprKind::Call { args, .. }, .. }, .. } if !reset.contains(name.as_str()) => {
                // what it takes once as it is made: not in a closure
                let mut seed = IndexMap::new();
                for a in args {
                    Sub::E(a).visit(&mut |n| match n {
                        Node::E(Expr { k: ExprKind::Peek(e), .. }) => { seed.extend(given_reads(Sub::E(e), given).0); false }
                        Node::E(Expr { k: ExprKind::Fn { .. }, .. }) => false,
                        _ => true,
                    });
                }
                if seed.is_empty() { return None; }
                (name, seed, true)
            }
            _ => return None,
        };
        let any = !made && !seed.is_empty();
        let mut uses: Vec<Vec<String>> = vec![];
        for ((props, names), acts) in &used {
            if !names.contains(name.as_str()) || seed.is_empty() && !acts { continue; }
            for (path, fields) in props {
                if seed.contains_key(path) || !any && !NAMES_ENTITY.is_match(path) || uses.iter().any(|u| u[0] == *path) { continue; }
                uses.push(std::iter::once(path).chain(fields).cloned().collect());
            }
        }
        (!uses.is_empty()).then(|| Draft { name: name.clone(), seed: seed.into_keys().next().unwrap_or_default(), uses, inner: None })
    }).collect()
}
impl Names<'_> {
    /// The props, or an equation that reads them.
    fn of_props(&self, s: SId, seen: &mut HashSet<SId>) -> bool {
        let sym = &self[s];
        if sym.kind == SymKind::Props { return true; }
        if sym.kind != SymKind::Eq || (sym.foreign.is_some() && !sym.via_field) || !seen.insert(s) { return false; }
        let Some((e, env)) = sym.carried_expr.filter(|(e, _)| !matches!(e.k, ExprKind::Use(_))) else { return false };
        let mut reads = IndexSet::new();
        reads_outside_peek(Node::E(e), &mut reads);
        reads.iter().any(|n| self.lookup(env, n).is_some_and(|t| self.of_props(t, seen)))
    }
}

/// 2026-12-17: the run's `let`s that name the props whole (`let p = props`, `let q = p`): the props hand out their parts
/// as they are when read, so a part read through one after a wait is read then.
fn props_aliases(me: &Checker, r: &RunBody) -> HashSet<String> {
    let mut out: HashSet<String> = HashSet::new();
    Sub::S(r.stmts).visit(&mut |n| {
        if let Node::S(Stmt { k: StmtKind::Let { name, e: Expr { k: ExprKind::Id(x), .. }, .. }, .. }) = n {
            if out.contains(x) || me.lookup(r.env, x).is_some_and(|s| me.syms[s].kind == SymKind::Props) { out.insert(name.clone()); }
        }
        !matches!(n, Node::E(Expr { k: ExprKind::Fn { .. }, .. }))
    });
    out
}
