//! An effect's block: what it may not write (C-3), and state relayed through it (C-3a, EF-1b).

use super::*;

impl<'a> Checker<'a> {
    /// C-3 (ruled 2026-10-23): an apply block's own statements may not write a source its compute half reads.
    pub(super) fn own_source_writes(&mut self, inputs: &'a [Expr], body: &'a [Stmt], env: EId) -> HashSet<SId> {
        let mut read: IndexMap<SId, String> = IndexMap::new();
        let mut seen: HashSet<SId> = HashSet::new();
        for i in inputs {
            self.syms.osw_visit(i, env, "", &mut read, &mut seen);
        }
        self.osw_direct(body, env, &read);
        read.keys().copied().collect()
    }
    fn osw_direct(&mut self, ss: &'a [Stmt], env: EId, read: &IndexMap<SId, String>) {
        for st in ss {
            match &st.k {
                StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. } if !target.is_ctx() => {
                    if let Some(t) = self.lookup(env, &target.name) {
                        if let Some(path) = read.get(&t) {
                            let n = self.syms[t].name.clone();
                            self.err(
                                "EFFECT_WRITES_OWN_SOURCE",
                                "C-3",
                                format!(
                                    "the apply block writes {}, which its compute half reads ({}): a loop across instants — derive it as an equation, or as `source {} = …` (ST-5), or write it from the event that changes the inputs",
                                    n, path, n
                                ),
                            );
                        }
                    }
                }
                _ => st.blocks().into_iter().for_each(|b| self.osw_direct(b, env, read)),
            }
        }
    }
    /// C-3a (2026-11-22): state derived through an effect. An apply block's own write of a source declared beside the
    /// effect (in its block), with a value or a path computed from reactive values — the effect's inputs (`$n`, or an
    /// input read by its name), another source, an equation, a prop — is `EFFECT_RELAY_TEAR`: it is an equation written
    /// the long way, a frame late where the effect names what it reads, and never again where it does not. What is not
    /// derived stays an apply's to write: a constant, the target's own value, what an io call answers (a measurement, a
    /// JS module's state), a reading under `peek(…)`, and every write of a closure the apply creates (a later event).
    /// The same walk gives the advice `SNAPSHOT_IN_EFFECT` (99): an apply's own statement reads a changing value its
    /// effect does not take as an input.
    pub(super) fn relay_writes(&mut self, inputs: &'a [Expr], body: &'a [Stmt], env: EId, own: &HashSet<SId>) {
        let mut ins: IndexSet<String> = IndexSet::new();
        for i in inputs {
            write_reads(i, &HashSet::new(), &mut ins, &mut IndexSet::new());
        }
        let line0 = self.line;
        let mut said = HashSet::new();
        self.relay_walk(inputs, &ins, own, body, env, &HashSet::new(), &HashSet::new(), &mut said);
        self.line = line0;
    }
    fn relay_reactive(&mut self, s: Option<SId>) -> bool {
        match s {
            Some(s) => matches!(self.syms[s].kind, SymKind::Source | SymKind::Eq | SymKind::Props) && !self.constant(s),
            None => false,
        }
    }
    /// The reactive values `e` is computed from; none when it is not derived (or what it reads came from io).
    fn relay_from(&mut self, e: &Expr, target: Option<SId>, env: EId, locals: &HashSet<String>, derived: &HashSet<String>) -> Vec<String> {
        let (mut names, mut callees) = (IndexSet::new(), IndexSet::new());
        write_reads(e, &HashSet::new(), &mut names, &mut callees);
        for c in &callees {
            if locals.contains(c) {
                continue;
            }
            if let Some(f) = self.lookup(env, c) {
                let k = self.syms[f].kind;
                if (k == SymKind::Import && self.syms[f].io) || k == SymKind::Action || k == SymKind::Server {
                    return vec![];
                }
            }
        }
        let mut out = vec![];
        for n in names.into_iter().map(|s| read_root(&s).to_string()).collect::<IndexSet<_>>() {
            if is_effect_param(&n) {
                out.push(n);
                continue;
            }
            if locals.contains(&n) {
                if derived.contains(&n) {
                    out.push(n);
                }
                continue;
            }
            let r = self.lookup(env, &n);
            if r != target && self.relay_reactive(r) {
                out.push(n);
            }
        }
        out
    }
    fn relay_snapshot(&mut self, e: &Expr, write: bool, target: Option<SId>, inputs: &[Expr], ins: &IndexSet<String>, env: EId, locals: &HashSet<String>, said: &mut HashSet<String>) {
        let mut reads: IndexMap<String, Span> = IndexMap::new();
        // EF-1b (2026-12-13): the names here that an equation replaces — not a constant, not the instance a primitive made
        // (E-10), not a context's value (a provider's object, trusted)
        let mut replaced: HashSet<String> = HashSet::new();
        {
            let mut names = IndexSet::new();
            Sub::E(e).visit(&mut |n| { if let Node::E(Expr { k: ExprKind::Id(n), .. }) = n { names.insert(n.clone()); } true });
            for n in names {
                if locals.contains(&n) { continue; }
                let Some(sid) = self.lookup(env, &n) else { continue };
                if self.syms.replaced_eq(sid, &mut HashSet::new()) { replaced.insert(n); }
            }
        }
        {
            let is_fn = |x: &Expr| self.fn_valued(x, env);
            let is_source = |n: &str| !locals.contains(n) && self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Source);
            let is_replaced = |o: &Expr| matches!(&o.k, ExprKind::Id(n) if replaced.contains(n));
            let p = ReadPreds { is_fn: &is_fn, is_source: &is_source, is_replaced: &is_replaced };
            match &e.k {
                ExprKind::Fn { params, body, stmts, .. } if write => {
                    let inner: HashSet<String> = params.iter().cloned().collect();
                    match stmts {
                        Some(ss) => stmts_reads(ss, &inner, &mut reads, &p),
                        None => effect_reads(body, &inner, &mut reads, &p),
                    }
                }
                _ => effect_reads(e, &HashSet::new(), &mut reads, &p),
            }
        }
        for (x, span) in reads {
            let root = read_root(&x).to_string();
            let below = |a: &str, b: &str| a.strip_prefix(b).is_some_and(|tail| tail.starts_with('.'));
            let covered = ins.contains(&x) || ins.iter().any(|i| below(&x, i) || below(i, &x));
            if said.contains(&x) || locals.contains(&root) || covered {
                continue;
            }
            let r = self.lookup(env, &root);
            if !self.relay_reactive(r) {
                continue;
            }
            // its own value, in its own write: never an input (C-3)
            if target.is_some() && r == target {
                continue;
            }
            // E-10: the instance a primitive made, whole
            if !x.contains('.') && self.syms.made_once(r.unwrap()) {
                continue;
            }
            said.insert(x.clone());
            let mut named: Vec<String> = inputs.iter().map(show).collect();
            named.push(x.clone());
            let msg = format!(
                "the apply block reads {x}, which is not one of the effect's inputs: the block runs {}, and sees {x} as it is then — it is not run again when {x} changes. Name it as an input (`effect ({}) {{ … }}`, read as `${}`) to run when it changes; where a reading taken once is meant, say so: `peek({x})`",
                if inputs.is_empty() { "once, when the effect is declared (it has no inputs)" } else { "when its inputs change" },
                named.join(", "),
                inputs.len(),
            );
            self.err_site(span, "SNAPSHOT_IN_EFFECT", "EF-1b", msg);
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn relay_walk(&mut self, inputs: &'a [Expr], ins: &IndexSet<String>, own: &HashSet<SId>, ss: &'a [Stmt], env: EId, locals0: &HashSet<String>, derived0: &HashSet<String>, said: &mut HashSet<String>) {
        let (mut locals, mut derived) = (locals0.clone(), derived0.clone());
        for st in ss {
            self.line = st.line as i64;
            match &st.k {
                StmtKind::Let { name, e, .. } => {
                    self.relay_snapshot(e, false, None, inputs, ins, env, &locals, said);
                    if !self.relay_from(e, None, env, &locals, &derived).is_empty() {
                        derived.insert(name.clone());
                    } else {
                        derived.remove(name);
                    }
                    locals.insert(name.clone());
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    let t = if target.is_ctx() || locals.contains(&target.name) { None } else { self.lookup(env, &target.name) };
                    // EF-1b: the value written, and the keys of its path, when C-3a does not say more
                    let value = |me: &mut Self, said: &mut HashSet<String>| {
                        for p in &target.path {
                            if let PathSeg::Expr(x) = p {
                                me.relay_snapshot(x, false, None, inputs, ins, env, &locals, said);
                            }
                        }
                        me.relay_snapshot(e, true, t, inputs, ins, env, &locals, said);
                    };
                    if matches!(st.k, StmtKind::Optimistic { .. }) {
                        value(self, said);
                        continue;
                    }
                    // own: C-3 has refused it already
                    // own: C-3 has refused it already
                    if t.is_some_and(|t| own.contains(&t)) {
                        continue;
                    }
                    // the state and the effect side by side: a source of an outer block has other writers (each instance
                    // of a component registers with it, or reports to it), and no equation written here could stand for it
                    let Some(t) = t.filter(|&t| self.syms[t].kind == SymKind::Source && self.syms[t].region == self.reg(env)) else {
                        value(self, said);
                        continue;
                    };
                    let mut names: IndexSet<String> = IndexSet::new();
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            names.extend(self.relay_from(x, Some(t), env, &locals, &derived));
                        }
                    }
                    names.extend(self.relay_from(e, Some(t), env, &locals, &derived));
                    if names.is_empty() {
                        value(self, said);
                        continue;
                    }
                    let tn = self.syms[t].name.clone();
                    let stale = names.iter().find(|n| !is_effect_param(n) && !locals.contains(*n) && !ins.iter().any(|i| read_root(i) == n.as_str())).cloned();
                    let fix = format!(
                        "write the equation, `{tn} = …` (or `source {tn} = …`, ST-5, if it is also written by hand; `pre {tn}` for a value built on its last one), or write {tn} from the event that changes what it is computed from; a reading taken once on purpose — a measurement of the page as it is now — says so: `peek(…)`"
                    );
                    let msg = match stale {
                        Some(n) => format!(
                            "the apply block writes {tn} from {n}, which is not one of the effect's inputs: the block runs {}, so {tn} is computed from {n} as it was then and never follows it — {fix}",
                            if inputs.is_empty() { "once, when the effect is declared (it has no inputs)" } else { "when its inputs change" }
                        ),
                        None => format!(
                            "the apply block writes {tn} from what the effect fired for ({}): state derived through an effect is one instant late — the frame in between shows the new value beside the old {tn}, and the server, which runs no apply block, never computes it — {fix}",
                            names.iter().cloned().collect::<Vec<_>>().join(", ")
                        ),
                    };
                    self.err("EFFECT_RELAY_TEAR", "C-3a", msg);
                }
                StmtKind::For { name, e, body } => {
                    let (mut l, mut dv) = (locals.clone(), derived.clone());
                    l.insert(name.clone());
                    self.relay_snapshot(e, false, None, inputs, ins, env, &locals, said);
                    if !self.relay_from(e, None, env, &locals, &derived).is_empty() {
                        dv.insert(name.clone());
                    } else {
                        dv.remove(name);
                    }
                    self.relay_walk(inputs, ins, own, body, env, &l, &dv, said);
                }
                _ => st.parts(&mut |p, names| match p {
                    Sub::E(e) => self.relay_snapshot(e, false, None, inputs, ins, env, &locals, said),
                    Sub::S(b) => self.relay_walk(inputs, ins, own, b, env, &under(&locals, names), &derived, said),
                    _ => {}
                }),
            }
        }
    }
}
impl<'a> Names<'a> {
    pub(super) fn osw_visit(&self, e: &Expr, scope: EId, via: &str, read: &mut IndexMap<SId, String>, seen: &mut HashSet<SId>) {
        let mut names = IndexSet::new();
        reads_outside_peek(Node::E(e), &mut names);
        for name in names {
            let Some(s) = self.lookup(scope, &name) else { continue };
            if !seen.insert(s) {
                continue;
            }
            let path = if via.is_empty() { self[s].name.clone() } else { format!("{} → {}", via, self[s].name) };
            if self[s].kind == SymKind::Source && !read.contains_key(&s) {
                read.insert(s, path.clone());
            }
            if let Some((x, xe)) = self[s].expr {
                // A selection reads only the selected field. The value summary
                // checks these after call and write summaries have settled.
                if !matches!(x.k, ExprKind::Rec(_) | ExprKind::Arr(_)) { self.osw_visit(x, xe, &path, read, seen); }
            }
        }
    }
    /// EF-1b (2026-12-13; advice before): a changing value read by the apply's own statement, which the effect does not
    /// take as an input and does not read under `peek` — once per value and effect. `write`: the value of a write, whose
    /// functional closure runs at the write (W-6); `target`: what it writes, whose own value is never an input (C-3).
    #[allow(clippy::too_many_arguments)]
    /// EF-1b: an equation whose value is replaced when something it reads (outside `peek`) changes: a source, props, or
    /// an equation that is replaced. Not an instance (bound once, RG-6), not a context's value (trusted), not a constant.
    fn replaced_eq(&self, s: SId, seen: &mut HashSet<SId>) -> bool {
        let sym = &self[s];
        if sym.kind != SymKind::Eq || (sym.foreign.is_some() && !sym.via_field) || !seen.insert(s) { return false; }
        let Some((e, env)) = sym.carried_expr else { return false };
        if matches!(e.k, ExprKind::Use(_)) { return false; }
        let mut reads = IndexSet::new();
        reads_outside_peek(Node::E(e), &mut reads);
        reads.iter().any(|n| self.lookup(env, n).is_some_and(|t| matches!(self[t].kind, SymKind::Source | SymKind::Props) || (self[t].kind == SymKind::Eq && self.replaced_eq(t, seen))))
    }
}
