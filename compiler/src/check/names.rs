//! What a name holds: the closure, the record or the declared type it was made from.

use super::*;

impl<'a> Checker<'a> {
    /// EF-1b (2026-12-13): whether a name or field path's value is a function, as its declaration says — a prop's field
    /// declared with a function type, or a declared JS value's — or as the checker knows it — an action, a handler, what
    /// a call answers that is callable. A function is called or handed on by an apply, never depended on.
    pub(super) fn fn_valued(&self, e: &Expr, env: EId) -> bool {
        let (root, mut path): (String, Vec<Option<String>>) = match &e.k {
            ExprKind::Id(n) => (n.clone(), vec![]),
            _ => match field_path(e) {
                Some((r, p)) => (r.to_string(), p),
                None => return false,
            },
        };
        let Some(s) = self.lookup(env, &root) else { return false };
        if matches!(self.syms[s].kind, SymKind::Fn | SymKind::Action | SymKind::Server) {
            return true;
        }
        let props_type = |r: RId| -> Option<String> {
            let cs = self.syms.component(r)?;
            match self.syms[cs].comp? {
                Decl::Component { props_type, .. } => props_type.clone(),
                _ => None,
            }
        };
        let mut of_props = false;
        let mut t: Option<String>;
        let via_props = match (self.syms[s].kind, self.syms[s].val) {
            (SymKind::Eq, Some((v, venv))) if matches!(v.k, ExprKind::Member { .. } | ExprKind::Index { .. }) => {
                field_path(v).and_then(|(g, gp)| self.lookup(venv, g).filter(|&p| self.syms[p].kind == SymKind::Props).map(|p| (p, gp)))
            }
            _ => None,
        };
        if self.syms[s].kind == SymKind::Props {
            of_props = true;
            t = props_type(self.syms[s].region);
        } else if let Some((p, gp)) = via_props {
            // `{ onPick } = props`
            of_props = true;
            t = props_type(self.syms[p].region);
            path = gp.into_iter().chain(path).collect();
        } else {
            t = self.syms.decl_ty(&Expr { k: ExprKind::Id(root.clone()), span: Span::NONE }, env, 0);
        }
        // SC-4: a component's `on…` prop is a handler position — what it is given is a function
        if of_props && path.len() == 1 {
            if let Some(k) = &path[0] {
                if k.len() > 2 && k.starts_with("on") && k.as_bytes()[2].is_ascii_uppercase() {
                    return true;
                }
            }
        }
        for k in &path {
            match (&t, k) {
                (Some(tt), Some(k)) => t = self.syms.ty_key_of(tt, k),
                _ => {
                    t = None;
                    break;
                }
            }
        }
        match self.syms.named_ty(t) {
            Some(t) if ty_callable(&t) => return true,
            // a declared type that is not a function's says what the value is (fixed 2026-12-14 after review: an
            // imported `roles: string[]` named in `() => { roles }` was told to be called)
            Some(t) if !matches!(t.trim(), "any" | "unknown" | "") => return false,
            _ => {}
        }
        // a JS module's `export const` with no type says nothing of a call: not known to be a function
        if self.syms[s].call_io && path.is_empty() {
            return false;
        }
        let v = self.value(e, env);
        v.effect.is_some() || v.result.is_some() || !v.adapters.is_empty() || v.runs.iter().any(|r| !r.2.inert()) || v.instantiates || v.setup.is_some()
    }
    /// EF-5b: `() => { stop }` is a closure that answers the record `{ stop }` (braces around names alone are a record): where
    /// what the closure answers is discarded (an effect's cleanup, an element's handler), a function named there is never
    /// called.
    pub(super) fn named_record(&mut self, f: &Expr, env: EId, place: &str) {
        let ExprKind::Fn { stmts: None, body, .. } = &f.k else { return };
        let ExprKind::Rec(fields) = &body.k else { return };
        let mut names: Vec<&Expr> = vec![];
        for fl in fields {
            match fl {
                Field::Kv { key, v, computed: None } if matches!(&v.k, ExprKind::Id(n) if n == key) => names.push(v),
                _ => return,
            }
        }
        let all = names.iter().map(|v| show(v)).collect::<Vec<_>>().join(", ");
        // the names as the closure sees them (a body's own locals are in an env of their own)
        let env = self.walk.arrow_env(f).unwrap_or(env);
        if let Some(v) = names.iter().find(|v| self.fn_valued(v, env) || self.syms.answered_fn(v, env)) {
            let n = show(v);
            self.err("NAMED_NOT_CALLED", "EF-5b", format!("`() => {{ {all} }}` in {place} answers the record {{ {all} }} (braces around names alone are a record, not a block), which {place} discards: `{n}` is named and never called — call it, `() => {{ {n}() }}`"));
        }
    }
}
impl<'a> Names<'a> {
    /// EF-1b: `ty_key` through this module's named types and an intersection's parts (`Base & { onPick: … }`): the first
    /// part that has the key.
    fn ty_key_of(&self, t: &str, k: &str) -> Option<String> {
        let n = self.named_ty(Some(t.to_string()))?;
        let ms = ty_members(&n, true);
        let [m] = ms.as_slice() else { return None };
        for part in split_top(m, "&") {
            if let Some(r) = self.named_ty(Some(part)).and_then(|p| ty_key(&p, k)) {
                return Some(r);
            }
        }
        None
    }
    /// EF-1b: a type named by a declaration of this module, as written there (one name at a time, at most eight deep).
    pub(super) fn named_ty(&self, t: Option<String>) -> Option<String> {
        let mut t = t?;
        for _ in 0..8 {
            let n = ty_clean(&t);
            match if is_js_ident(n) { self.declared_type(n) } else { None } {
                Some(a) => t = a.clone(),
                None => return Some(t),
            }
        }
        None
    }
}
impl<'a> Names<'a> {
    /// W-1a (2026-12-15): the shared place a name is, for the value summary's `origins`: a JS module's value (`export
    /// const roles`, shared by every reader whatever language declares it), or reactive state as `reactive_place` names it (a
    /// source, a prop, an equation, a row a callback is given). A local alias is its value's (the summary follows it); a
    /// path, an item, a copy and a call are the summary's to follow (`[roles][0]`, `({ roles }).roles`, `[...roles]`). This
    /// replaces `js_const_root`, which followed only aliases, `?:` and the logical operators.
    /// The summary keeps the symbol; `origin_text` names the place only when a rule reports it (a name is inferred far more
    /// often than a mutation is checked).
    pub(super) fn name_origin(&self, id: SId) -> Option<(SId, bool)> {
        let s = &self[id];
        if s.kind == SymKind::Import && s.call_io { return Some((id, true)); }
        if !matches!(s.kind, SymKind::Source | SymKind::Props | SymKind::Eq | SymKind::Value) { return None; }
        if s.kind == SymKind::Value && s.val.is_some() && s.row_of.is_none() && s.borrowed.is_none() { return None; }
        Some((id, false))
    }
    /// The place an origin is, as a message names it; none when the name turns out to be no shared place (`reactive_place`).
    pub(super) fn origin_text(&self, id: SId, module: bool) -> Option<String> {
        let s = &self[id];
        // what an imported `.rx` name gives, as its signature says (`Value::localized`): the place is its module's, unnamed
        let given = (s.fn_tail.is_none() && matches!(s.kind, SymKind::Fn | SymKind::Context)) || (s.kind == SymKind::Action && s.act_decl.is_none()) || s.from_module.is_some();
        if module {
            return Some(if given { format!("a JS module's value that {} gives, which every reader of it shares,", s.name) }
                else { format!("the JS module's value {}, which every reader of it shares,", s.name) });
        }
        self.id_place(id, &s.name, &mut HashSet::new()).or_else(|| given.then(|| format!("reactive state that {} gives", s.name)))
    }
    /// EF-5b: a local bound to what a declared call answers, when that is a function (`let stop = listen(…)`, `listen(…):
    /// () => void`).
    pub(super) fn answered_fn(&self, e: &Expr, env: EId) -> bool {
        let ExprKind::Id(n) = &e.k else { return false };
        let Some(s) = self.lookup(env, n) else { return false };
        let Some((v, venv)) = self[s].val else { return false };
        let ExprKind::Call { f, .. } = &v.k else { return false };
        let ExprKind::Id(g) = &f.k else { return false };
        self.lookup(venv, g).is_some_and(|c| self[c].value.as_ref().is_some_and(|v| v.disposer) || self[c].ret_ty.as_deref().is_some_and(ty_callable))
    }
    /// E-10, EF-1b: the instance a declared primitive made (its value result), named whole: made once, it never changes.
    pub(super) fn made_once(&self, s: SId) -> bool {
        matches!(self[s].foreign, Some(FShape::Part(Part::Value)) | Some(FShape::Comp) | Some(FShape::Fields(_))) && !self[s].via_field
    }
}
