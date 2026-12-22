//! R-f-6, R-8 (2026-12-21): a source seeded by a `peek` takes its value once, as its region is made, and holds it. Its seed
//! can fail, and then whoever reads the source fails; but where the region it is declared in shows it, or shows what was
//! peeked, that reader failed first: the region is gone, and nothing made in it is left to be clicked or run. So a handler
//! and an action read such a source freely. One no reader shows fails unseen, and the click that reads it throws.

use super::*;

/// What a seed peeks: a name that may fail, or a field of the props.
#[derive(Clone, PartialEq)]
enum Root {
    Name(SId),
    Prop(SId, String),
}
impl<'a> Checker<'a> {
    pub(super) fn seeded(&self, s: SId) -> bool { self.syms[s].kind == SymKind::Source && !self.syms[s].question }
    /// Whether everything `s`'s seed can fail with is shown by a reader that always runs, beside `s` itself.
    pub(super) fn seed_shown(&mut self, s: SId) -> bool {
        let Some(FailsT::Expr { e, env, .. }) = &self.syms[s].fails_t else { return false };
        let (e, env, region) = (*e, *env, self.syms[s].region);
        let mut roots = vec![];
        if !self.seed_roots(e, env, &mut roots) { return false; }
        // the sources seeded at that same moment from the same thing: they fail together
        let twins: Vec<(SId, &'a Expr, EId)> = (0..self.syms.len()).filter(|&t| self.syms[t].region == region && self.seeded(t))
            .filter_map(|t| if let Some(FailsT::Expr { e, env, .. }) = &self.syms[t].fails_t { Some((t, *e, *env)) } else { None }).collect();
        roots.iter().all(|r| {
            let with: Vec<SId> = twins.iter().filter(|(t, e, env)| *t == s || self.surely(e, *env, true, &mut HashSet::new(), &|x| x == r)).map(|t| t.0).collect();
            self.walk.readers().iter().any(|rd| rd.region == region && self.surely(rd.e, rd.env, false, &mut HashSet::new(), &|x| x == r || matches!(x, Root::Name(t) if with.contains(t))))
        })
    }
    /// R-8 (2026-12-21): whether a reader that always runs shows `props.field` in region `r` or in one around it, in the same
    /// component: when the prop fails, that reader takes the region down, and what a handler in it reads never throws.
    pub(super) fn prop_shown(&self, r: RId, props: SId, field: &str) -> bool {
        self.shown(r, &Root::Prop(props, field.to_string()))
    }
    /// The same of a name or a prop: a reader that always runs shows it in region `r` or in one around it.
    fn shown(&self, r: RId, root: &Root) -> bool {
        let within = |at| match root { Root::Prop(props, _) => self.regions.inside(at, self.syms[*props].region), Root::Name(_) => true };
        self.walk.readers().iter().any(|rd| self.regions.inside(r, rd.region) && within(rd.region) && self.surely(rd.e, rd.env, false, &mut HashSet::new(), &|x| x == root))
    }
    /// R-f-6 (2026-12-22): whether every element that starts the action `fails_of` is reading (`clicked`) stands where this
    /// name, or this field of the props, is shown.
    pub(super) fn click_shows(&self, e: &Expr, env: EId) -> bool {
        self.root_of(e, env).is_some_and(|root| self.clicked.all(|at| self.shown(at, &root)))
    }
    /// R-f-6 (2026-12-22): whether what an argument can fail with is shown around its application, where a click reads it.
    pub(super) fn arg_shown(&mut self, site: RId, e: &'a Expr, env: EId) -> bool {
        let mut roots = vec![];
        self.seed_roots(e, env, &mut roots) && !roots.is_empty() && roots.iter().all(|r| self.shown(site, r))
    }
    /// The names and fields a seed reads. `false`: it reads something that is not followed here.
    fn seed_roots(&mut self, e: &'a Expr, env: EId, out: &mut Vec<Root>) -> bool {
        match &e.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => true,
            // what a context, a wait or a call into JS fails with is of no name
            ExprKind::Use(_) | ExprKind::Await { .. } | ExprKind::Throw(_) => false,
            ExprKind::Call { .. } if !self.call_rows(e, env).fails.is_empty() => false,
            ExprKind::Member { .. } | ExprKind::Id(_) => match self.root_of(e, env) {
                Some(r) => { if !out.contains(&r) { out.push(r); } true }
                None => match &e.k {
                    ExprKind::Member { o, .. } => self.seed_roots(o, env, out),
                    ExprKind::Id(n) => {
                        let Some(s) = self.lookup(env, n) else { return true };
                        // a function that can fail by itself, whatever it is given
                        let f = if self.syms[s].kind == SymKind::Fn { self.sym_fails(s) } else { Fails::default() };
                        self.syms[s].kind != SymKind::Props && f.cls.is_empty() && f.props.is_empty()
                    }
                    _ => unreachable!(),
                },
            },
            _ => {
                let mut all = true;
                e.exprs(&mut |x| all = self.seed_roots(x, env, out) && all);
                all
            }
        }
    }
    fn root_of(&self, e: &Expr, env: EId) -> Option<Root> {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).filter(|&s| matches!(self.syms[s].kind, SymKind::Eq | SymKind::Source)).map(Root::Name),
            ExprKind::Member { o, p, .. } => {
                let ExprKind::Id(n) = &o.k else { return None };
                self.lookup(env, n).filter(|&s| self.syms[s].kind == SymKind::Props).map(|s| Root::Prop(s, p.clone()))
            }
            _ => None,
        }
    }
    /// Whether evaluating `e` always reads one that `hit` names, and fails when that one does. `seed`: `peek` reads it too.
    fn surely(&self, e: &Expr, env: EId, seed: bool, busy: &mut HashSet<SId>, hit: &dyn Fn(&Root) -> bool) -> bool {
        if let Some(r) = self.root_of(e, env) {
            if hit(&r) { return true; }
            let Root::Name(s) = r else { return false };
            let Some((x, at)) = self.syms[s].expr.filter(|_| self.syms[s].kind == SymKind::Eq) else { return false };
            return busy.insert(s) && self.surely(x, at, false, busy, hit);
        }
        match &e.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Pre { .. } | ExprKind::Catch { .. } => false,
            ExprKind::Peek(x) => seed && self.surely(x, env, seed, busy, hit),
            ExprKind::Await { init: Some(_), .. } => false,
            ExprKind::Bin { op, l, .. } if matches!(op.as_str(), "&&" | "||" | "??") => self.surely(l, env, seed, busy, hit),
            ExprKind::If { c, .. } => self.surely(c, env, seed, busy, hit),
            _ => {
                let mut any = false;
                e.exprs(&mut |x| any = any || self.surely(x, env, seed, busy, hit));
                any
            }
        }
    }
}
