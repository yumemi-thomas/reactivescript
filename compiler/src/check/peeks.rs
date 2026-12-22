//! A `peek` kept where it is read, of a value that changes (E-5a).

use super::*;

/// E-5a: what is asked of a `peek` that is kept, until every write is known.
#[derive(Default)]
pub(super) struct Peeks<'a> {
    /// E-5a: the closures `ch_of` is reading through a call of them
    ch_fns: HashSet<*const Expr>,
    /// E-5a: kept expressions that contain a `peek` (the expression, its scope, the line)
    kept: Vec<(&'a Expr, EId, i64)>,
    /// E-5a: written, guessed, refreshed or affected here
    changed: HashSet<SId>,
    /// E-5a: components passed as values: JS applies them
    escapes: IndexSet<String>,
    ch_memo: HashMap<SId, Ch>,
    deferred: Vec<Deferred>,
}
impl<'a> Peeks<'a> {
    /// The module writes, guesses, refreshes or affects `s`.
    pub(super) fn changes(&mut self, s: SId) {
        self.changed.insert(s);
    }
    pub(super) fn defer(&mut self, d: Deferred) {
        self.deferred.push(d);
    }
}

impl<'a> Checker<'a> {
    /// Expressions whose value is kept and re-read — an equation, a provision, a context's default, what a view reads, a
    /// component's argument, a `ref` argument — that contain a `peek`. A source's seed and a value argument are snapshots by
    /// rule (E-4, E-10), an effect's compute half runs its apply, and a closure reads when it is called: none is kept.
    pub(super) fn keep(&mut self, e: &'a Expr, env: EId) {
        let mut ps = vec![];
        peeks_in(Node::E(e), &mut ps);
        if !ps.is_empty() {
            self.peeks.kept.push((e, env, self.line));
        }
    }
    /// E-5a: a component named as a value is applied by JS (its props come from there)
    pub(super) fn escape_comp(&mut self, name: &str, env: EId) {
        if let Some(k) = self.lookup(env, name).filter(|&c| self.syms[c].kind == SymKind::Comp).and_then(|c| self.syms[c].comp_region).and_then(|r| self.regions[r].key.clone()) {
            self.peeks.escapes.insert(k);
        }
    }
    /// Whether an expression can change — counting what it reads outside `peek` (`Out`), inside it (`In`), or both (`All`).
    fn ch_of(&mut self, n: Node<'a>, env: EId, mode: ChMode, acc: &mut Ch, in_peek: bool) {
        let counting = mode == ChMode::All || (mode == ChMode::In) == in_peek;
        if let Node::E(e) = n {
            // a closure the checker can see is called (one written at the call, or the one its name is bound to): the
            // call reads what its body reads (ruled 2026-11-22)
            for (c, cenv) in self.syms.called_closures(e, env) {
                if self.peeks.ch_fns.insert(c as *const Expr) {
                    for k in children(Node::E(c), false) {
                        self.ch_of(k, cenv, mode, acc, in_peek);
                    }
                    self.peeks.ch_fns.remove(&(c as *const Expr));
                }
            }
            match &e.k {
                ExprKind::Peek(x) => {
                    if mode != ChMode::Out {
                        self.ch_of(Node::E(x), env, mode, acc, true);
                    }
                    return;
                }
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return, // a closure reads when it is called
                ExprKind::Id(name) => {
                    if counting {
                        let s = self.lookup(env, name);
                        let c = self.sym_ch(s);
                        add_ch(acc, &c);
                    }
                    return;
                }
                ExprKind::Pre { name, init } => {
                    if counting {
                        let s = self.lookup(env, name);
                        let c = self.sym_ch(s);
                        add_ch(acc, &c);
                    }
                    if let Some(i) = init {
                        self.ch_of(Node::E(i), env, mode, acc, in_peek);
                    }
                    return;
                }
                ExprKind::Use(name) => {
                    if counting {
                        if let Some(c) = self.lookup(env, name).filter(|&c| self.syms[c].kind == SymKind::Context) {
                            let key = self.syms[c].ctx.as_ref().unwrap().key.clone();
                            if key.contains(".d.rx#") {
                                acc.yes = true; // a JS context's provider is JS
                            } else {
                                acc.deps.insert(format!("ctx|{}", key));
                            }
                        }
                    }
                    return;
                }
                // a method called on a name reads no field of it (E-10's exemption): the name, and the arguments
                ExprKind::Call { f, args, .. } if method_callee(f).is_some_and(|(o, _)| matches!(&o.k, ExprKind::Id(on) if !self.lookup(env, on).is_some_and(|s| self.syms[s].kind == SymKind::Props))) => {
                    if let Some((o, p)) = method_callee(f) {
                        let p = &p;
                        if let ExprKind::Id(on) = &o.k {
                            if counting {
                                let s = self.lookup(env, on);
                                // E-10 (bounded): a method a primitive's instance does not declare (`methods(…)`) may answer
                                // something that changes
                                if s.is_some_and(|s| self.syms[s].kind == SymKind::Eq && self.syms[s].foreign.is_some() && !self.syms[s].methods.iter().any(|m| m == p)) {
                                    acc.yes = true;
                                }
                                let c = self.sym_ch(s);
                                add_ch(acc, &c);
                            }
                        }
                    }
                    for a in args {
                        self.ch_of(Node::E(a), env, mode, acc, in_peek);
                    }
                    return;
                }
                ExprKind::Member { .. } | ExprKind::Index { .. } => {
                    if let ExprKind::Member { o, p, .. } = &e.k {
                        if let ExprKind::Id(on) = &o.k {
                            if let Some(s) = self.lookup(env, on).filter(|&s| self.syms[s].kind == SymKind::Props) {
                                if counting {
                                    let key = self.regions[self.syms[s].region].key.clone().unwrap_or_default();
                                    acc.deps.insert(format!("prop|{}|{}", key, p));
                                }
                                return;
                            }
                        }
                    }
                    // a field read through a primitive's instance tracks (MO-10b); one through a row changes when its list
                    // does: the row is constant (RG-2b), its fields are written by path or reconciled by key (ST-4a)
                    let mut x = e;
                    loop {
                        match &x.k {
                            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => x = o,
                            _ => break,
                        }
                    }
                    if let (true, ExprKind::Id(rn)) = (counting, &x.k) {
                        if let Some(r) = self.lookup(env, rn) {
                            if self.syms[r].kind == SymKind::Eq && self.syms[r].foreign.is_some() {
                                acc.yes = true;
                            } else if self.syms[r].row_of.is_some() {
                                let c = self.row_ch(r);
                                add_ch(acc, &c);
                            }
                        }
                    }
                }
                ExprKind::Await { .. } => {
                    if counting {
                        acc.yes = true; // it loads: pending, then a value
                    }
                }
                _ => {}
            }
        }
        for c in children(n, false) {
            self.ch_of(c, env, mode, acc, in_peek);
        }
    }
    pub(super) fn ch_expr(&mut self, e: &'a Expr, env: EId, mode: ChMode) -> Ch {
        let mut acc = Ch::default();
        self.ch_of(Node::E(e), env, mode, &mut acc, false);
        // E-5a (ruled 2026-11-22): a read through a value that may be an instance is a read of what may change
        if !acc.yes && self.instance_read(e, env, mode != ChMode::Out).is_some() {
            acc.yes = true;
        }
        acc
    }
    fn sym_ch(&mut self, s: Option<SId>) -> Ch {
        let Some(s) = s else { return Ch::default() };
        if let Some(m) = self.peeks.ch_memo.get(&s) {
            return m.clone();
        }
        self.peeks.ch_memo.insert(s, Ch::default()); // a cycle adds nothing
        // CP-9b: a name's changes read through the names it reads, one inside another
        let at = self.syms[s].expr.or(self.syms[s].fn_tail).map_or(&OPAQUE, |(e, _)| e);
        if !self.deeper(at) { return Ch::default(); }
        let r = self.sym_ch_of(s);
        self.depth.leave();
        self.peeks.ch_memo.insert(s, r.clone());
        r
    }
    /// E-5a: whether a row's fields can change: whether the list it is a row of does.
    fn row_ch(&mut self, row: SId) -> Ch {
        if let Some(m) = self.peeks.ch_memo.get(&row) {
            return m.clone();
        }
        self.peeks.ch_memo.insert(row, Ch::default());
        let (e, env) = self.syms[row].row_of.unwrap();
        let r = self.ch_expr(e, env, ChMode::Out);
        self.peeks.ch_memo.insert(row, r.clone());
        r
    }
    fn sym_ch_of(&mut self, s: SId) -> Ch {
        let one = |yes: bool, dep: Option<String>| Ch { yes, deps: dep.into_iter().collect() };
        if let Some(k) = self.syms[s].export_key.clone() {
            // an .rx import: its module knows (its signature says `fixed` when it never changes)
            return one(false, (!self.syms[s].export_fixed).then(|| format!("exp|{}", k)));
        }
        match self.syms[s].kind {
            SymKind::Props => one(false, Some(format!("prop|{}|*", self.regions[self.syms[s].region].key.clone().unwrap_or_default()))),
            SymKind::Import => one(self.syms[s].reader, None),
            SymKind::Source => {
                if self.peeks.changed.contains(&s) {
                    one(true, None)
                } else if self.syms[s].question {
                    match self.syms[s].expr {
                        Some((e, env)) => self.ch_expr(e, env, ChMode::Out),
                        None => one(false, None),
                    }
                } else {
                    one(false, None)
                }
            }
            SymKind::Eq => {
                let sy = &self.syms[s];
                if sy.param || sy.reader || self.peeks.changed.contains(&s) {
                    return one(true, None); // a ref parameter: the caller's, reactive
                }
                if let Some(f) = &sy.foreign {
                    return one(sy.via_field || f.has_ref() || !sy.held.is_empty(), None); // MO-10b: a value result is made once; a reader, or a field that holds, changes
                }
                match sy.carried_expr {
                    Some((e, env)) => self.ch_expr(e, env, ChMode::Out),
                    None => one(true, None),
                }
            }
            SymKind::Fn => match self.syms[s].fn_tail {
                Some((e, env)) => self.ch_expr(e, env, ChMode::Out),
                None => one(false, None), // a JS fn is pure (R-io)
            },
            _ => one(false, None),
        }
    }
    /// At the end of the module: a kept peek of what can change. Not when the rest of the expression changes — then the peek is
    /// a sample, read again each time (`a + peek b`). With the whole program (`whole`), what only another module can tell waits.
    pub(super) fn kept_peek_check(&mut self) {
        for (e, env, line) in std::mem::take(&mut self.peeks.kept) {
            let o = self.ch_expr(e, env, ChMode::Out);
            if o.yes {
                continue;
            }
            let mut ps = vec![];
            peeks_in(Node::E(e), &mut ps);
            for p in ps {
                let ExprKind::Peek(inner) = &p.k else { continue };
                let pc = self.ch_expr(inner, env, ChMode::All);
                if !pc.yes && pc.deps.is_empty() {
                    continue;
                }
                self.line = line;
                let (peek, what) = (show(p), show(inner));
                if !self.opts.whole || (pc.yes && o.deps.is_empty()) {
                    self.err("SNAPSHOT_KEPT", "E-5a", kept_msg(&peek, &why_of(&what, &pc)));
                } else {
                    self.peeks.deferred.push(Deferred { line, peek, what, p: pc, o: o.clone(), default: None });
                }
            }
        }
    }
    /// E-5a: what the whole-program pass needs from this module.
    pub fn peek_facts(&mut self, p: &'a Program) -> PeekFacts {
        let file = self.opts.file.clone().unwrap_or_else(|| "main.rx".into());
        let mut f = PeekFacts::default();
        let apps: Vec<(String, Vec<(String, &'a Expr, EId)>)> = self.walk.apps().iter().filter_map(|a| self.regions[a.comp].key.clone().map(|k| (k, a.args.clone()))).collect();
        for (k, args) in apps {
            for (field, e, env) in args {
                let c = self.ch_expr(e, env, ChMode::Out);
                f.apps.push((k.clone(), field, c));
            }
        }
        let provs: Vec<(String, &'a Expr, EId)> = self.walk.provisions().iter().map(|x| (x.key.clone(), x.e, x.env)).collect();
        for (k, e, env) in provs {
            let c = self.ch_expr(e, env, ChMode::Out);
            f.provs.push((k, c));
        }
        let root = self.syms.root();
        for d in &p.decls {
            if !d.exported() {
                continue;
            }
            let Some(name) = d.name() else { continue };
            let Some(s) = self.syms.here(root, name) else { continue };
            match self.syms[s].kind {
                SymKind::Comp => {
                    if let Some(k) = self.syms[s].comp_region.and_then(|r| self.regions[r].key.clone()) {
                        f.exported.push(k.clone());
                        if matches!(d, Decl::Component { is_default: true, .. }) {
                            f.aliases.push((format!("{}#default", file), k));
                        }
                    }
                }
                SymKind::Source | SymKind::Eq | SymKind::Fn => {
                    let c = self.sym_ch(Some(s));
                    f.exports.push((format!("{}#{}", file, name), c));
                }
                _ => {}
            }
        }
        f.escapes = self.peeks.escapes.iter().cloned().collect();
        f.deferred = std::mem::take(&mut self.peeks.deferred);
        f
    }

    /// CN-4a: a written row narrower than the inferred one.
    pub(super) fn row_check(&mut self, name: &str, ty: Option<&str>, env: EId) {
        let Some(ty) = ty else { return };
        let Some(m) = ROW_WORDS.find(ty) else { return };
        let m0 = js_trim(m.as_str()).to_string();
        let words = split_rows(&m0);
        let written: HashSet<String> = words.iter().map(|w| match w.find('(') { Some(i) => w[..i].to_string(), None => w.clone() }).collect();
        let inferred = match self.syms.here(env, name) {
            Some(s) if self.syms[s].rows.is_some() => self.sym_rows(s),
            _ => IndexSet::new(),
        };
        for r in inferred {
            if !written.contains(&r) {
                self.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", format!("{} is declared `{}` but its value is also `{}`", name, m0, r));
            }
        }
        let fw = words.iter().find(|w| w.starts_with("fails(")).cloned();
        let line = self.line;
        self.later.push(Later::RowFails { name: name.to_string(), env, fw, written: m0, line });
    }
}

/// E-5a: whether a value can change: by what this module sees (`yes`), or only if one of `deps` does — a prop of a component
/// (`prop|file#Comp|field`, `*` for all of them), a context's provisions (`ctx|key`), an .rx module's export (`exp|file#name`).
#[derive(Clone, Default)]
pub struct Ch {
    pub yes: bool,
    pub deps: IndexSet<String>,
}
fn add_ch(acc: &mut Ch, c: &Ch) {
    if c.yes {
        acc.yes = true;
    }
    acc.deps.extend(c.deps.iter().cloned());
}
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum ChMode {
    All,
    Out,
    In,
}
/// E-5a: a kept peek the whole-program pass decides (the peek and what it reads, as messages show them).
pub struct Deferred {
    pub line: i64,
    pub peek: String,
    pub what: String,
    pub p: Ch,
    pub o: Ch,
    /// MO-11t: a default prop given what this module alone cannot tell is constant (DEFAULT_PROP_CHANGES's text)
    pub default: Option<String>,
}
/// E-5a: what a module tells the whole-program pass — the arguments its applications give each prop (component, field),
/// its provisions, its exports, the components it passes as values (their props come from JS), and the kept peeks that wait.
#[derive(Default)]
pub struct PeekFacts {
    pub apps: Vec<(String, String, Ch)>,
    pub provs: Vec<(String, Ch)>,
    pub exports: Vec<(String, Ch)>,
    pub escapes: Vec<String>,
    pub exported: Vec<String>,
    pub aliases: Vec<(String, String)>,
    pub deferred: Vec<Deferred>,
}
fn kept_msg(peek: &str, why: &str) -> String {
    format!("`{}` is kept where it is read, but {} — it would keep its first value: drop peek to read it live, or name the snapshot, `source saved := {}`", peek, why, peek)
}
/// E-5a: why a kept peek's value can change, when this module alone cannot tell that it does not.
pub(crate) fn why_of(what: &str, c: &Ch) -> String {
    if c.yes {
        format!("{} changes", what)
    } else if c.deps.iter().any(|d| d.starts_with("prop|")) {
        // `props.value` is the prop; `r.x`, a row of `props.rows`, comes from one
        let direct = what.split_once('.').is_some_and(|(_, f)| c.deps.iter().any(|d| d.starts_with("prop|") && d.rsplit('|').next() == Some(f)));
        format!("{} {}: the parent can change it", what, if direct { "is a prop" } else { "comes from a prop" })
    } else if c.deps.iter().any(|d| d.starts_with("ctx|")) {
        format!("{} reads a provision, which can change", what)
    } else {
        format!("{} is imported and can change", what)
    }
}
fn ch_val(c: &Ch, truth: &HashSet<String>) -> bool {
    c.yes || c.deps.iter().any(|d| truth.contains(d))
}
/// E-5a, the whole-program pass: each prop, provision and export changes when what can reach it does (a least fixpoint);
/// then each kept peek that waited on them is decided. A component the entry exports, or one passed as a value, is applied by
/// JS: its props can change. A module known only by its signature (MO-9) is not seen: what comes from it can change.
/// `hosts`: modules a JS host imports with `?rx-lib` (CP-4d): their exported components are applied by JS, as the entry's are.
pub(crate) fn resolve_peeks(all: &[(String, PeekFacts)], set: &ModuleSet, hosts: &[String]) -> Vec<Diagnostic> {
    let alias: HashMap<&str, &str> = all.iter().flat_map(|(_, f)| f.aliases.iter().map(|(a, b)| (a.as_str(), b.as_str()))).collect();
    let kk = |x: &str| -> String { alias.get(x).map(|s| s.to_string()).unwrap_or_else(|| x.to_string()) };
    let seen = |x: &str| set.programs.contains_key(x.split('#').next().unwrap_or(""));
    let mut escapes: HashSet<String> = HashSet::new();
    for (path, f) in all {
        for k in &f.escapes {
            escapes.insert(kk(k));
        }
        if *path == set.entry || hosts.contains(path) {
            for k in &f.exported {
                escapes.insert(kk(k));
            }
        }
    }
    let apps: Vec<&(String, String, Ch)> = all.iter().flat_map(|(_, f)| f.apps.iter()).collect();
    let provs: Vec<&(String, Ch)> = all.iter().flat_map(|(_, f)| f.provs.iter()).collect();
    let mut exps: IndexMap<&str, &Ch> = IndexMap::new();
    for (_, f) in all {
        for (k, c) in &f.exports {
            exps.insert(k.as_str(), c);
        }
    }
    let mut nodes: IndexSet<String> = IndexSet::new();
    let chs = apps.iter().map(|a| &a.2).chain(provs.iter().map(|p| &p.1)).chain(exps.values().copied()).chain(all.iter().flat_map(|(_, f)| f.deferred.iter().flat_map(|x| [&x.p, &x.o])));
    for c in chs {
        nodes.extend(c.deps.iter().cloned());
    }
    let mut truth: HashSet<String> = HashSet::new();
    let holds = |n: &str, truth: &HashSet<String>| -> bool {
        let parts: Vec<&str> = n.split('|').collect();
        let kind = parts[0];
        let key = kk(parts.get(1).copied().unwrap_or(""));
        let field = parts.get(2).copied().unwrap_or("");
        if !seen(&key) {
            return true;
        }
        match kind {
            "prop" => escapes.contains(&key) || apps.iter().any(|a| kk(&a.0) == key && (field == "*" || a.1 == field || a.1 == "*") && ch_val(&a.2, truth)),
            "ctx" => provs.iter().any(|p| p.0 == key && ch_val(&p.1, truth)),
            _ => exps.get(key.as_str()).is_none_or(|c| ch_val(c, truth)),
        }
    };
    loop {
        let mut grew = false;
        for n in &nodes {
            if !truth.contains(n) && holds(n, &truth) {
                truth.insert(n.clone());
                grew = true;
            }
        }
        if !grew {
            break;
        }
    }
    let mut out: Vec<Diagnostic> = vec![];
    for (path, f) in all {
        for x in &f.deferred {
            if !ch_val(&x.p, &truth) || ch_val(&x.o, &truth) {
                continue;
            }
            let d = match &x.default {
                Some(msg) => Diagnostic { span: Span::NONE, code: "DEFAULT_PROP_CHANGES".into(), rule: "MO-11t".into(), line: x.line, msg: msg.clone(), file: Some(path.clone()) },
                None => Diagnostic { span: Span::NONE, code: "SNAPSHOT_KEPT".into(), rule: "E-5a".into(), line: x.line, msg: kept_msg(&x.peek, &format!("{} changes", x.what)), file: Some(path.clone()) },
            };
            if !out.iter().any(|y| y.file == d.file && y.line == d.line && y.msg == d.msg) {
                out.push(d);
            }
        }
    }
    out
}
