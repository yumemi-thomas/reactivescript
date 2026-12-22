//! What a value may be: pending, failing, of the server or io (R-13).

use super::*;

impl<'a> Checker<'a> {
    pub(super) fn sym_rows(&mut self, s: SId) -> IndexSet<String> {
        let (e, env, also) = match &mut self.syms.edit(s).rows {
            None => return IndexSet::new(),
            Some(RowsT::Fixed(x)) => return x.clone(),
            Some(RowsT::Expr { cache: Some(c), .. }) => return c.clone(),
            Some(RowsT::Expr { busy: true, .. }) => return IndexSet::new(),
            Some(RowsT::Expr { e, env, busy, also, .. }) => {
                *busy = true;
                (*e, *env, *also)
            }
        };
        // CP-9b: a name's rows read through the names it reads, one inside another
        if !self.deeper(e) { return IndexSet::new(); }
        let mut rows = self.rows_of(e, env);
        if let Some((x, xenv)) = also {
            let more = self.rows_of(x, xenv);
            rows.extend(more);
        }
        self.depth.leave();
        if let Some(RowsT::Expr { e: e2, cache, busy, .. }) = &mut self.syms.edit(s).rows {
            if std::ptr::eq(*e2, e) {
                *busy = false;
                *cache = Some(rows.clone());
            }
        }
        rows
    }
    /// A fresh rows thunk over `e`, evaluated once (`this.rowsThunk(e, env)()`).
    pub(super) fn rows_of(&mut self, e: &'a Expr, env: EId) -> IndexSet<String> {
        let mut rows = IndexSet::new();
        self.rows_walk(Node::E(e), env, &mut rows);
        rows
    }
    fn rows_walk(&mut self, x: Node<'a>, env: EId, rows: &mut IndexSet<String>) {
        if let Node::E(e) = x {
            match &e.k {
                ExprKind::Await { e: inner, init, .. } => {
                    rows.insert("pending".into());
                    if init.is_none() && self.syms.client_call(inner, env) {
                        rows.insert("client".into());
                    }
                }
                ExprKind::Latest(_) | ExprKind::Pending(_) => {
                    rows.insert("lane".into());
                }
                ExprKind::Call { .. } if self.call_rows(e, env).pending => {
                    rows.insert("pending".into());
                }
                ExprKind::Member { .. } | ExprKind::Index { .. } if self.held_field(e, env).is_some_and(|h| h.0) => {
                    rows.insert("pending".into()); // MO-10f: a field that holds
                }
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return,
                ExprKind::Use(name) => {
                    let Some(c) = self.lookup(env, name).and_then(|s| self.syms[s].ctx.clone()) else { return };
                    if let Some((r, _)) = &c.contract {
                        rows.extend(r.iter().cloned());
                        return;
                    }
                    let mut i = 0;
                    while i < self.walk.provisions().len() {
                        let (pk, pe, penv) = (self.walk.provisions()[i].key.clone(), self.walk.provisions()[i].e, self.walk.provisions()[i].env);
                        if pk == c.key && !self.rows_busy.contains(&c.key) {
                            self.rows_busy.insert(c.key.clone());
                            let r = self.rows_of(pe, penv);
                            rows.extend(r);
                            self.rows_busy.remove(&c.key);
                        }
                        i += 1;
                    }
                    return;
                }
                ExprKind::Id(n) => {
                    if let Some(s) = self.lookup(env, n) {
                        if self.syms[s].rows.is_some() {
                            let r = self.sym_rows(s);
                            rows.extend(r);
                        }
                    }
                    return;
                }
                _ => {}
            }
        }
        for c in children(x, false) {
            self.rows_walk(c, env, rows);
        }
    }
}
impl<'a> Names<'a> {
    /// SF-5b: a call into `client` JS.
    fn client_call(&self, e: &Expr, env: EId) -> bool {
        let f = if let ExprKind::Catch { e, .. } = &e.k { &**e } else { e };
        match &f.k {
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| self[s].side == Some(Side::Client)),
                _ => false,
            },
            _ => false,
        }
    }
}
