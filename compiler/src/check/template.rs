//! The content model across templates (SV-7d).

use super::*;
use crate::signature::component_slot;

/// A name as a component's.
pub(super) fn capital(n: &str) -> String { n[..1].to_ascii_uppercase() + &n[1..] }

/// MO-11: what components render of what they are given: the components a value carries, the props they reach, and the
/// places that render them.
#[derive(Default)]
pub(super) struct Views<'a> {
    /// MO-11f: the components in a factory call's arguments (values there, not reads), and each factory's, by its symbol
    value_ids: HashSet<*const Expr>,
    /// RG-4e: the reads of a component that apply it, give it on, name it or test it
    component_ok: HashSet<*const Expr>,
    made: HashMap<SId, Vec<String>>,
    /// MO-11f: the factories being expanded, per walk (markup, content, shape); a factory may be given itself (C-1 reports it)
    expanding: [HashSet<SId>; 3],
    shapes: HashMap<SId, Option<Shape>>,
    /// …and the props taken, by syntax, for such ones (`forwarded_props`): component, prop, the component's name and line
    forwarded_decl: Vec<(RId, String, String, usize)>,
    /// MO-11o: the component values carrying calls were given (the value, its name, the line, the call), and those a
    /// `renders` prop reached
    carried: Vec<(*const Expr, String, i64, String)>,
    rendered: HashSet<*const Expr>,
    /// MO-11o: the carried values `carried_names` reached (read-only walks record them here; the application keeps them)
    reached: std::cell::RefCell<HashSet<*const Expr>>,
    /// MO-11k: view lambdas in a render-prop position
    view_fns: HashSet<*const Markup>,
    /// MO-11p: each outlet, where it is (its region) and whose children it renders (the component's region)
    outlets: Vec<(RId, RId, Option<RId>)>,
    /// MO-11p: this module's components that are outlets (their views apply one)
    outlet_regions: HashSet<RId>,
    /// MO-11o (2026-11-22): each place a component gives a prop of its own on to a prop that renders what it carries:
    /// the component, its prop, and the region what the prop carries is rendered in
    forwards: Vec<(RId, String, RId)>,
    /// MO-11t: its applications, checked once every write is known: (line, span, tag, value given, change given, default given)
    controlled: Vec<(i64, Span, String, crate::declare::Controlled, Option<&'a Expr>, bool, Option<&'a Expr>, EId)>,
    /// MO-8l: the root of the components a generated draft's fn is given (MO-11s), by the draft's specifier
    draft_roots: HashMap<RId, String>,
}
impl<'a> Views<'a> {
    pub(super) fn is_component_value(&self, e: &Expr) -> bool {
        self.value_ids.contains(&(e as *const Expr))
    }
    pub(super) fn component_allowed(&self, e: &Expr) -> bool {
        self.component_ok.contains(&(e as *const Expr))
    }
    /// What the walk of one declaration carries from here on is the call `by`'s.
    pub(super) fn carried(&self) -> usize {
        self.carried.len()
    }
    pub(super) fn carried_by(&mut self, from: usize, by: &str) {
        for c in &mut self.carried[from..] { c.3 = by.to_string(); }
    }
    /// What the last summary reached is rendered.
    pub(super) fn renders_reached(&mut self) {
        self.rendered.extend(self.reached.borrow_mut().drain());
    }
    /// A component's prop is given on to one that renders what it carries, in region `at`.
    pub(super) fn forwards(&mut self, comp: RId, prop: String, at: RId) {
        self.forwards.push((comp, prop, at));
    }
    /// Where a component's prop is given on: the component, the prop, the region.
    pub(super) fn forwarded(&self) -> &[(RId, String, RId)] {
        &self.forwards
    }
    /// MO-11o: what `forwarded_props` took by syntax and the walk did not confirm, then the carried values nothing rendered.
    #[allow(clippy::type_complexity)]
    pub(super) fn unconfirmed(&mut self) -> (Vec<(RId, String, String, usize)>, Vec<(*const Expr, String, i64, String)>) {
        let mut decl = std::mem::take(&mut self.forwarded_decl);
        decl.retain(|(comp, field, ..)| !self.forwards.iter().any(|(c, f, _)| c == comp && f == field));
        let mut carried = std::mem::take(&mut self.carried);
        carried.retain(|c| !self.rendered.contains(&c.0));
        (decl, carried)
    }
    pub(super) fn outlet(&mut self, at: RId, comp: RId, applied: Option<RId>) {
        self.outlets.push((at, comp, applied));
    }
    pub(super) fn outlets(&self) -> &[(RId, RId, Option<RId>)] {
        &self.outlets
    }
    pub(super) fn is_outlet(&mut self, comp: RId) {
        self.outlet_regions.insert(comp);
    }
    pub(super) fn has_outlet(&self, comp: RId) -> bool {
        self.outlet_regions.contains(&comp)
    }
    pub(super) fn view_fn(&mut self, m: &Markup) {
        self.view_fns.insert(m);
    }
    pub(super) fn is_view_fn(&self, m: &Markup) -> bool {
        self.view_fns.contains(&(m as *const Markup))
    }
    #[allow(clippy::too_many_arguments)]
    pub(super) fn controls(&mut self, line: i64, span: Span, tag: String, prop: crate::declare::Controlled, value: Option<&'a Expr>, changes: bool, default: Option<&'a Expr>, env: EId) {
        self.controlled.push((line, span, tag, prop, value, changes, default, env));
    }
    #[allow(clippy::type_complexity)]
    pub(super) fn take_controlled(&mut self) -> Vec<(i64, Span, String, crate::declare::Controlled, Option<&'a Expr>, bool, Option<&'a Expr>, EId)> {
        std::mem::take(&mut self.controlled)
    }
    /// The generated draft whose components are rendered under this root.
    pub(super) fn draft_at(&self, root: RId) -> Option<&String> {
        self.draft_roots.get(&root)
    }
}

/// RG-4e: one component a value may be: named, or given to a prop.
pub(super) enum ComponentPart { Named(String, EId), Prop(RId, String) }

impl<'a> Checker<'a> {
    /// RG-4e: whether a component's prop is typed `Component`: by its declaration, an imported one's by its signature.
    pub(super) fn takes_component(&self, comp: RId, field: &str) -> bool { self.contracts[comp].renders.contains_key(&component_slot(field)) }
    /// …and a JS component's.
    pub(super) fn js_takes_component(&self, comp: RId, field: &str) -> bool {
        self.regions[comp].js && self.regions[comp].sig.as_ref().is_some_and(|s| s.props.get(field).is_some_and(|p| p.component))
    }
    /// RG-4e: the components a value may be: one named, a prop typed `Component`, an equation of these, either side of a
    /// condition, or nothing. False: it may be something this module cannot name.
    pub(super) fn component_parts(&self, e: &Expr, env: EId, out: &mut Vec<ComponentPart>, seen: &mut HashSet<SId>) -> bool {
        if crate::ast::nothing(e) { return true; }
        if let ExprKind::If { t, f, .. } = &e.k {
            if !std::ptr::eq(crate::locals::first(e), e) { return false; }
            let (t, f) = (self.component_parts(t, env, out, seen), self.component_parts(f, env, out, seen));
            return t && f;
        }
        if let Some((comp, field)) = self.prop_field(e, env) {
            let is = self.takes_component(comp, &field);
            if is { out.push(ComponentPart::Prop(comp, field)); }
            return is;
        }
        let ExprKind::Id(n) = &e.k else { return false };
        let Some(s) = self.lookup(env, n) else { return false };
        if self.syms[s].kind == SymKind::Comp {
            if is_upper_tag(n) { out.push(ComponentPart::Named(n.clone(), env)); }
            return is_upper_tag(n);
        }
        if self.syms[s].kind != SymKind::Eq || !self.syms[s].local_eq || !seen.insert(s) { return false; }
        self.syms[s].carried_expr.is_some_and(|(v, scope)| self.component_parts(v, scope, out, seen))
    }
    /// …and whether an equation is one: it is applied, given on, named or tested, and nothing else.
    pub(super) fn names_component(&self, s: SId) -> bool {
        if self.syms[s].kind != SymKind::Eq || !self.syms[s].local_eq { return false; }
        let (mut out, mut seen) = (vec![], HashSet::from([s]));
        self.syms[s].carried_expr.is_some_and(|(v, scope)| self.component_parts(v, scope, &mut out, &mut seen)) && !out.is_empty()
    }
    /// Each component a value picks from, where a component is allowed.
    pub(super) fn component_here(&mut self, e: &Expr) {
        if let ExprKind::If { t, f, .. } = &e.k {
            self.component_here(t);
            self.component_here(f);
        } else {
            self.views.component_ok.insert(e);
        }
    }
    /// A test of whether a component was given: `Icon`, `!Icon`, `Icon != null`, and these joined.
    pub(super) fn component_test(&mut self, e: &Expr) {
        match &e.k {
            ExprKind::Un { e, .. } => self.component_test(e),
            ExprKind::Bin { op, l, r } if op == "&&" || op == "||" => {
                self.component_test(l);
                self.component_test(r);
            }
            ExprKind::Id(_) | ExprKind::Member { .. } => { self.views.component_ok.insert(e); }
            _ => {}
        }
    }
    pub(super) fn component_as_value(&mut self, e: &'a Expr, env: EId) {
        let holds = match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| self.names_component(s)),
            _ => self.prop_field(e, env).is_some_and(|(c, f)| self.takes_component(c, &f)),
        };
        if !holds || self.views.component_allowed(e) { return; }
        let n = crate::show::show(e);
        let tag = if matches!(e.k, ExprKind::Id(_)) && !is_upper_tag(&n) { capital(&n) } else { n.clone() };
        let named = if tag == n { "" } else { " (named with a capital)" };
        self.err_at(e.span, "COMPONENT_AS_VALUE", "RG-4e", format!("{n} is a component, not a value: apply it, `<{tag} />`{named}, give it to a prop typed `Component`, or test whether it was given, `if {n} {{ … }}`"));
    }
    /// What components a value may be are rendered in `at`: each named one applied there, each prop of this component given on.
    pub(super) fn renders_parts(&mut self, parts: Vec<ComponentPart>, at: RId, line: Option<usize>) {
        for p in parts {
            match p {
                ComponentPart::Prop(comp, field) => self.views.forwards(comp, component_slot(&field), at),
                ComponentPart::Named(tag, scope) => {
                    let env = self.syms.env(Some(scope), at);
                    self.apply_tree(&VTree { tag, kids: vec![] }, line, env);
                }
            }
        }
    }
    /// RG-4e: `<props.icon …>`, `<Icon …>`: the component is known where this one is applied, so what is given to it is
    /// read here, as a JS component's is, and a closure is a handler's by its name only.
    pub(super) fn applied_tag(&mut self, tag: &'a str, by: &'a Expr, attrs: &'a [Attr], children: &'a [Markup], env: EId, line: Option<usize>) {
        let mut parts = vec![];
        if self.component_parts(by, env, &mut parts, &mut HashSet::new()) && !parts.is_empty() {
            self.component_here(by);
        } else {
            parts.clear();
            let eq = if let ExprKind::Id(n) = &by.k { self.lookup(env, n).and_then(|s| self.syms[s].carried_expr) } else { None };
            let (e, scope) = eq.unwrap_or((by, env));
            let msg = match self.prop_field(e, scope).filter(|(c, f)| !self.takes_component(*c, f)) {
                Some((_, field)) => format!("<{tag}> applies {}, which the component's props do not declare as a component: write `{field}: Component` in their type", crate::show::show(e)),
                None => format!("<{tag}> is not a component: a value applied by its tag is a prop typed `Component`, or an equation that picks one of the components named in it"),
            };
            self.err("UNKNOWN_COMPONENT", "RG-4e", msg);
        }
        self.runs.one_host(attrs.iter().filter(|a| is_handler(&a.name)).map(|a| (&a.e as *const Expr, env)).collect());
        let region = self.reg(env);
        for (i, a) in attrs.iter().enumerate() {
            let h = is_handler(&a.name);
            if i > 0 { self.confined.leaves(Sink { target: None, e: Some(&a.e), names: vec![], env, line: self.line, why: format!("passed to <{tag}> as {}", a.name) }); }
            if h { self.later.push(Later::Handler { e: &a.e, env, attr: &a.name, line: self.line }); }
            self.element_drops(tag, attrs, i, env);
            self.comp(if h { "handler" } else { "reader" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, if h { Ctx::imperative() } else { Ctx::reactive() }, None));
            if !h {
                self.keep(&a.e, env);
                self.walk.reads(ReaderRec { region, e: &a.e, env, line: self.line });
            }
        }
        self.renders_parts(parts, region, line);
        self.markup(children, env, false);
    }
    /// G7: what an attribute gives an element, or a component only its application knows, to call: what it answers is dropped.
    pub(super) fn element_drops(&mut self, tag: &'a str, attrs: &'a [Attr], ai: usize, env: EId) {
        let a = &attrs[ai];
        if a.name == "..." {
            // G7: a spread on an element hands it handlers: each is called and what it answers dropped
            let later: HashSet<String> = attrs[ai + 1..].iter().map(|x| x.name.clone()).collect();
            self.drops.view(&a.e, env, self.line, tag, Err(later));
        }
        if is_handler(&a.name) && a.name != "ref" {
            // G7: the element calls its handler and drops what it answers
            self.drops.view(&a.e, env, self.line, tag, Ok(&a.name));
            self.named_record(&a.e, env, &format!("<{tag}> {}", a.name));
        }
    }
    /// What a component contributes where it is applied: from its signature, or its body.
    pub(super) fn shape(&mut self, c: SId) -> Shape {
        if let Some(r) = self.syms[c].comp_region {
            if let Some(sig) = &self.regions[r].sig {
                return sig.shape.clone().unwrap_or_default();
            }
        }
        if let Some(s) = self.views.shapes.get(&c) {
            return s.clone().unwrap_or_default();
        }
        if let (Some(m), Some(cenv)) = (self.syms[c].wraps, self.syms[c].comp_env) {
            // MO-11j: a wrapper's view is the made component, applied at its root
            let tag = self.syms[m].name.clone();
            self.views.shapes.insert(c, None);
            let mut sh = Shape::default();
            let mut roots: IndexSet<String> = IndexSet::new();
            self.shape_app(&tag, &[], &[], &[], cenv, &[], false, &mut sh, &mut roots);
            sh.roots = roots.into_iter().collect();
            self.views.shapes.insert(c, Some(sh.clone()));
            return sh;
        }
        let (Some(d), Some(cenv)) = (self.syms[c].comp, self.syms[c].comp_env) else { return Shape::default() };
        let Decl::Component { view, .. } = d else { return Shape::default() };
        self.views.shapes.insert(c, None);
        let mut sh = Shape::default();
        let mut roots: IndexSet<String> = IndexSet::new();
        self.shape_walk(view, &[], false, cenv, &mut sh, &mut roots);
        sh.roots = roots.into_iter().collect();
        self.views.shapes.insert(c, Some(sh.clone()));
        sh
    }
    fn shape_walk(&mut self, ms: &'a [Markup], anc: &[String], scoped: bool, env: EId, sh: &mut Shape, roots: &mut IndexSet<String>) {
        for m in ms {
            match &m.kind {
                MarkupKind::Text(_) => {
                    if anc.is_empty() {
                        roots.insert("#text".into());
                    }
                }
                MarkupKind::Read(e) => {
                    if self.syms.reads_children(e, env) {
                        sh.children_at.push(anc.to_vec());
                    }
                }
                MarkupKind::El { tag, attrs, children } => {
                    if tag.is_empty() {
                        self.shape_walk(children, anc, scoped, env, sh, roots);
                        continue;
                    }
                    if crate::ast::applied_by(attrs).is_some() { continue; } // RG-4e: known where this component is applied
                    if is_upper_tag(tag) {
                        if self.lookup(env, tag).is_some_and(|t| self.syms[t].kind == SymKind::Comp && self.syms[t].outlet) && self.syms.props_of(env).is_some() {
                            sh.children_at.push(anc.to_vec()); // MO-11p: the caller's children, at the outlet
                        }
                        self.shape_app(tag, attrs, children, &[], env, anc, scoped, sh, roots);
                        continue;
                    }
                    if anc.is_empty() {
                        roots.insert(tag.clone());
                    }
                    if P_CLOSERS.contains(tag.as_str()) && !scoped {
                        sh.closes_p = true;
                    }
                    if tag == "a" {
                        sh.a = true;
                    }
                    if tag == "form" {
                        sh.form = true;
                    }
                    let mut a2 = anc.to_vec();
                    a2.push(tag.clone());
                    self.shape_walk(children, &a2, scoped || P_SCOPE.contains(tag.as_str()), env, sh, roots);
                }
                MarkupKind::Mif { t, f, .. } => {
                    self.shape_walk(t, anc, scoped, env, sh, roots);
                    self.shape_walk(f, anc, scoped, env, sh, roots);
                }
                MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } => self.shape_walk(body, anc, scoped, env, sh, roots),
                MarkupKind::Loading { fallback, body, .. } | MarkupKind::Errored { fallback, body, .. } => {
                    self.shape_walk(fallback, anc, scoped, env, sh, roots);
                    self.shape_walk(body, anc, scoped, env, sh, roots);
                }
                _ => {}
            }
        }
    }
    pub(super) fn prop_field(&self, e: &Expr, env: EId) -> Option<(RId, String)> {
        let ExprKind::Member { o, p, .. } = &e.k else { return None };
        let ExprKind::Id(n) = &o.k else { return None };
        let s = self.lookup(env, n).filter(|&s| self.syms[s].kind == SymKind::Props)?;
        let r = self.syms[s].region;
        self.regions[r].is_component_root.then(|| (r, p.clone()))
    }
    /// MO-11o (2026-11-22): the props each component of a block gives on, as they are (`props.x`), to a prop that
    /// renders what it carries — a JS component's `renders` prop, or such a prop of another component — to a fixpoint.
    /// Found before any view is walked, so an application written above the component's declaration sees it. A summary
    /// by syntax: the walk records each (`forwards`), and one the walk does not confirm is refused.
    pub(super) fn forwarded_props(&mut self, decls: &'a [Decl], env: EId) {
        // MO-10f: each component's prop interfaces, before any view is walked
        for d in decls {
            let Decl::Component { name, props_type: Some(t), .. } = d else { continue };
            let Some(r) = self.lookup(env, name).and_then(|s| self.syms[s].comp_region) else { continue };
            let mut held = field_rows(t).1;
            held.retain(|h| h.0.contains('.'));
            for (_, _, fails) in &mut held {
                for n in fails { *n = self.syms.error_key(n, env); }
            }
            if !held.is_empty() {
                self.contracts.edit(r).held = held;
            }
        }
        let comps: Vec<(&'a str, &'a str, &'a [Decl], &'a [Markup], usize)> = decls.iter().filter_map(|d| match d {
            Decl::Component { name, props, decls, view, line, .. } => Some((name.as_str(), props.as_str(), decls.as_slice(), view.as_slice(), *line)),
            _ => None,
        }).collect();
        loop {
            let mut grew = false;
            for &(name, props, decls, view, line) in &comps {
                let Some(r) = self.lookup(env, name).and_then(|s| self.syms[s].comp_region) else { continue };
                for (tag, attrs) in elements(view) {
                    if !is_upper_tag(tag) {
                        continue;
                    }
                    let Some(cp) = self.lookup(env, tag).filter(|&t| self.syms[t].kind == SymKind::Comp).and_then(|t| self.syms[t].comp_region).map(|t| self.contracts[t].carries.clone()).filter(|c| !c.is_empty()) else { continue };
                    let mut fields = vec![];
                    for (attr, e, _, spread) in self.syms.render_inputs(attrs, &cp, env, Some(decls)) {
                        match &e.k {
                            ExprKind::Id(n) if spread && n == props => fields.push(attr),
                            ExprKind::Member { o, p, .. } if matches!(&o.k, ExprKind::Id(n) if n == props) => fields.push(p.clone()),
                            _ => {}
                        }
                    }
                    for field in fields {
                        if self.contracts.edit(r).carries.insert(field.clone()) {
                            self.views.forwarded_decl.push((r, field, name.to_string(), line));
                            grew = true;
                        }
                    }
                }
            }
            if !grew {
                break;
            }
        }
    }
    /// SV-7d: every element, text and component root of a view against the elements open above it.
    /// MO-11c: the components passed to a JS component's `Component` props (by attribute index) — each checked as applied,
    /// with no arguments, among the application's children (DV-24).
    pub(super) fn component_values(&self, tag: &str, attrs: &'a [Attr], env: EId) -> Vec<(usize, VTree)> {
        let Some(sig) = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).and_then(|r| self.regions[r].sig.as_ref()) else { return vec![] };
        let mut out = vec![];
        for (i, a) in attrs.iter().enumerate() {
            if !sig.props.get(&a.name).is_some_and(|p| p.component) {
                continue;
            }
            if let ExprKind::Id(n) = &a.e.k {
                if is_upper_tag(n) && self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Comp) {
                    out.push((i, VTree { tag: n.clone(), kids: vec![] }));
                }
            }
        }
        // MO-11o: what a prop renders, the components its value carries
        let region = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region);
        if let Some(cp) = region.filter(|&r| self.regions[r].js).map(|r| &self.contracts[r].carries).filter(|c| !c.is_empty()) {
            let mut names = vec![];
            let mut seen = IndexSet::new();
            for (_, e, scope, _) in self.syms.render_inputs(attrs, cp, env, None) {
                self.carried_names(e, scope, &mut seen, &mut names, &mut vec![]);
            }
            for t in self.syms.carried_tree(&seen, names) {
                out.push((usize::MAX, t));
            }
        }
        out
    }
    /// MO-11o: the components in a carrying call's arguments, as a factory's are found (MO-11c, MO-11g); `mark` registers
    /// them as values (no COMPONENT_AS_VALUE where they are written).
    pub(super) fn carried_values(&mut self, args: &'a [Expr], env: EId, mark: bool, out: &mut Vec<String>) {
        fn walk<'a>(c: &mut Checker<'a>, e: &'a Expr, env: EId, mark: bool, out: &mut Vec<String>) {
            match &e.k {
                ExprKind::Id(n) => {
                    if is_upper_tag(n) && c.lookup(env, n).is_some_and(|t| c.syms[t].kind == SymKind::Comp) {
                        if mark {
                            c.views.value_ids.insert(e as *const Expr);
                            let line = c.line;
                            c.views.carried.push((e as *const Expr, n.clone(), line, String::new()));
                        }
                        out.push(n.clone());
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        if let Field::Kv { v, .. } = f {
                            walk(c, v, env, mark, out);
                        }
                    }
                }
                ExprKind::Arr(items) => {
                    for x in items {
                        if !matches!(x.k, ExprKind::Spread(_)) {
                            walk(c, x, env, mark, out);
                        }
                    }
                }
                ExprKind::If { t, f, .. } if std::ptr::eq(crate::locals::first(e), e) => {
                    // either side may be what is given
                    walk(c, t, env, mark, out);
                    walk(c, f, env, mark, out);
                }
                ExprKind::Call { f, args, .. } => {
                    if let ExprKind::Id(g) = &f.k {
                        if c.lookup(env, g).is_some_and(|t| (c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some())) && c.syms[t].forwards) {
                            for a in args {
                                walk(c, a, env, mark, out);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        for a in args {
            walk(self, a, env, mark, out);
        }
    }
    /// MO-11o (ruled 2026-11-22): the components an expression's value carries, by mention (`flows`): through every name
    /// its value may come from — an equation's or a local's value, the list a row goes through, what a closure's
    /// parameter may be given, what an `.rx` fn of this module returns — to the carrying calls they were bound to
    /// (`rootRoute.addChildren([…])`, `createRouter({ routeTree })`). `opaque`: the names whose value comes from where
    /// the checker cannot look (a prop, a parameter, a source, a provision, another `.rx` module): what they carry cannot
    /// be named here, so a `renders` prop refuses them.
    pub(super) fn carried_names(&self, e: &Expr, env: EId, seen: &mut IndexSet<SId>, out: &mut Vec<String>, opaque: &mut Vec<(String, String)>) {
        fn names_in<'a>(c: &Checker<'a>, e: &Expr, env: EId, out: &mut Vec<String>) {
            match &e.k {
                ExprKind::Id(n) => {
                    if is_upper_tag(n) && c.lookup(env, n).is_some_and(|t| c.syms[t].kind == SymKind::Comp) {
                        c.views.reached.borrow_mut().insert(e as *const Expr);
                        out.push(n.clone());
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        if let Field::Kv { v, .. } = f {
                            names_in(c, v, env, out);
                        }
                    }
                }
                ExprKind::Arr(items) => {
                    for x in items {
                        if !matches!(x.k, ExprKind::Spread(_)) {
                            names_in(c, x, env, out);
                        }
                    }
                }
                ExprKind::If { t, f, .. } if std::ptr::eq(crate::locals::first(e), e) => {
                    // either side may be what is given
                    names_in(c, t, env, out);
                    names_in(c, f, env, out);
                }
                ExprKind::Call { f, args, .. } => {
                    if let ExprKind::Id(g) = &f.k {
                        if c.lookup(env, g).is_some_and(|t| (c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some())) && c.syms[t].forwards) {
                            for a in args {
                                names_in(c, a, env, out);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        for n in self.syms.flow_names(e, env) {
            if let Some(c) = n.strip_prefix("use:") {
                opaque.push((format!("use {c}"), "a provision, which whatever is above may give".into()));
                continue;
            }
            let Some(s) = self.lookup(env, &n) else { continue };
            if !seen.insert(s) {
                continue;
            }
            if let Some((args, cenv)) = self.syms[s].carried {
                for a in args {
                    names_in(self, a, cenv, out);
                }
            }
            let sy = &self.syms[s];
            let mut from: Vec<(&'a Expr, EId)> = vec![];
            from.extend(sy.val);
            from.extend(sy.row_of);
            from.extend(sy.srcs.iter().copied());
            if !from.is_empty() {
                for (x, xenv) in from {
                    self.carried_names(x, xenv, seen, out, opaque);
                }
                continue;
            }
            if let Some((names, fenv)) = &sy.ret_flows {
                for m in names {
                    let id = Expr::made(ExprKind::Id(m.clone()));
                    self.carried_names(&id, *fenv, seen, out, opaque);
                }
                continue;
            }
            let why = if let Some(from) = &sy.from_module {
                Some(format!("imported from {from}"))
            } else if (sy.kind == SymKind::Fn && sy.export_key.is_some()) || sy.kind == SymKind::Action {
                Some("made by another `.rx` module".to_string())
            } else {
                match sy.kind {
                    SymKind::Props => Some("a prop, which whatever applies the component may give".to_string()),
                    SymKind::Source => Some("a source, which may be written anything".to_string()),
                    SymKind::Value | SymKind::Eq if sy.kind == SymKind::Value || sy.param => Some("a parameter, which whatever calls may give".to_string()),
                    _ => None,
                }
            };
            if let Some(w) = why {
                opaque.push((n.clone(), w));
            }
        }
    }
    /// MO-11s: components given to a JS fn that says nothing of where it renders them (no factory, `renders` or
    /// `renders(later)` row, or no declaration at all) — as values in its arguments, their record and array literals and
    /// the JS calls among them — are checked as the most cautious placement allows: applied under a root of their own, at
    /// any time, so nothing above the call (errored, loading, provide) is credited to them.
    pub(super) fn unplaced(&mut self, args: &'a [Expr], env: EId, draft: Option<String>) {
        let mut out = vec![];
        fn walk<'a>(c: &mut Checker<'a>, e: &'a Expr, env: EId, out: &mut Vec<String>) {
            match &e.k {
                ExprKind::Id(n) => {
                    if is_upper_tag(n) && c.lookup(env, n).is_some_and(|t| c.syms[t].kind == SymKind::Comp) && !c.views.value_ids.contains(&(e as *const Expr)) {
                        c.views.value_ids.insert(e as *const Expr);
                        out.push(n.clone());
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        if let Field::Kv { v, .. } = f {
                            walk(c, v, env, out);
                        }
                    }
                }
                ExprKind::Arr(items) => {
                    for x in items {
                        if !matches!(x.k, ExprKind::Spread(_)) {
                            walk(c, x, env, out);
                        }
                    }
                }
                ExprKind::If { t, f, .. } if std::ptr::eq(crate::locals::first(e), e) => {
                    // either side may be what is given
                    walk(c, t, env, out);
                    walk(c, f, env, out);
                }
                ExprKind::Call { f, args, .. } => {
                    if let ExprKind::Id(g) = &f.k {
                        if c.lookup(env, g).is_some_and(|t| c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some())) {
                            for a in args {
                                walk(c, a, env, out);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        for a in args {
            walk(self, a, env, &mut out);
        }
        if out.is_empty() {
            return;
        }
        let r = self.region(None, "root", false, None);
        if let Some(g) = draft { self.views.draft_roots.insert(r, g); } // MO-8l: where it renders them is undecided, not a fact
        let at = self.syms.env(Some(env), r);
        let line = self.line as usize;
        for n in out {
            self.apply_tree(&VTree { tag: n, kids: vec![] }, Some(line), at);
        }
    }
    /// MO-11f: the components in a factory call's arguments — anywhere inside its record and array literals, and the
    /// arguments of JS calls among them (MO-11g).
    pub(super) fn factory_values(&mut self, s: SId) -> Vec<String> {
        if let Some(v) = self.views.made.get(&s) {
            return v.clone();
        }
        let (args, fenv) = self.syms[s].factory.unwrap();
        let mut out = vec![];
        fn walk<'a>(c: &mut Checker<'a>, e: &'a Expr, fenv: EId, out: &mut Vec<String>) {
            match &e.k {
                ExprKind::Id(n) => {
                    // a value is applied by its tag, so it is capitalised as one
                    if is_upper_tag(n) && c.lookup(fenv, n).is_some_and(|t| c.syms[t].kind == SymKind::Comp) {
                        c.views.value_ids.insert(e as *const Expr);
                        out.push(n.clone());
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        if let Field::Kv { v, .. } = f {
                            walk(c, v, fenv, out);
                        }
                    }
                }
                ExprKind::Arr(items) => {
                    for x in items {
                        if !matches!(x.k, ExprKind::Spread(_)) {
                            walk(c, x, fenv, out);
                        }
                    }
                }
                ExprKind::If { t, f, .. } if std::ptr::eq(crate::locals::first(e), e) => {
                    // either side may be what is given
                    walk(c, t, fenv, out);
                    walk(c, f, fenv, out);
                }
                ExprKind::Call { f, args, .. } => {
                    // MO-11g: a JS call inside the arguments (`defineRoute({ … })`) hands what it is given on to the factory
                    if let ExprKind::Id(g) = &f.k {
                        if c.lookup(fenv, g).is_some_and(|t| (c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some())) && c.syms[t].forwards) {
                            for a in args {
                                walk(c, a, fenv, out);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        for a in args {
            walk(self, a, fenv, &mut out);
        }
        self.views.made.insert(s, out.clone());
        out
    }
    /// MO-11c: `<C />` for a component value, as `markup` applies a component with no attributes and no children.
    fn apply_value(&mut self, tag: &str, line: Option<usize>, env: EId) {
        if let Some(l) = line {
            self.line = l as i64;
        }
        let region = self.reg(env);
        let Some(s) = self.lookup(env, tag) else { return };
        let Some(cr) = self.syms[s].comp_region else { return };
        self.walk.applies(AppRec { comp: cr, site: region, line: self.line, tag: tag.to_string(), args: vec![], passed: vec![] });
        let kids = self.region(Some(region), "children", false, Some(tag.to_string()));
        self.regions.edit(kids).kids = Some((cr, region));
        self.apply_factory(s, kids, line);
    }
    /// MO-11f: what a factory was given, applied among the children of its component's application, named where it was called.
    pub(super) fn apply_factory(&mut self, s: SId, kids: RId, line: Option<usize>) {
        let Some((_, fenv)) = self.syms[s].factory else { return };
        if !self.views.expanding[0].insert(s) {
            return;
        }
        let trees = self.factory_tree(s);
        let fe = self.syms.env(Some(fenv), kids);
        for t in &trees {
            self.apply_tree(t, line, fe);
        }
        self.views.expanding[0].remove(&s);
    }
    /// MO-11j: an exported factory's component, summarised as a component whose view applies it — what its values let out
    /// and need from above, and its content shape, are what an importer's `<Router />` gets (MO-3).
    pub(super) fn export_made(&mut self, made: SId, name: &str, line: i64) {
        let region = self.syms[made].region;
        let w = self.region(Some(region), "component", true, Some(name.to_string()));
        let wenv = self.syms.env(Some(self.syms.root()), w);
        let mut wrap = Sym::new(SymKind::Comp, name, region, line);
        wrap.comp_region = Some(w);
        wrap.comp_env = Some(wenv);
        wrap.wraps = Some(made);
        let ws = self.syms.new_sym(wrap);
        self.syms.names_component(w, ws);
        self.syms.edit(made).exported_as = Some(ws);
        // its view is `<Router />`: the made component applied, with no arguments and no children
        self.apply_value(name, Some(line as usize), wenv);
    }
    /// MO-11i: `apply_value` for a component value with the values nested in it, applied among its children.
    pub(super) fn apply_tree(&mut self, t: &VTree, line: Option<usize>, env: EId) {
        if t.kids.is_empty() {
            return self.apply_value(&t.tag, line, env);
        }
        if let Some(l) = line {
            self.line = l as i64;
        }
        let region = self.reg(env);
        let Some(s) = self.lookup(env, &t.tag) else { return };
        let Some(cr) = self.syms[s].comp_region else { return };
        self.walk.applies(AppRec { comp: cr, site: region, line: self.line, tag: t.tag.clone(), args: vec![], passed: vec![] });
        let kids = self.region(Some(region), "children", false, Some(t.tag.clone()));
        self.regions.edit(kids).kids = Some((cr, region));
        let kenv = self.syms.env(Some(env), kids);
        for k in &t.kids {
            self.apply_tree(k, line, kenv);
        }
        self.apply_factory(s, kids, line);
    }
    /// MO-11f, MO-11i: what a factory was given, as a tree: each component value, and with `nests(kids in inside)`, a
    /// record's `kids` entries nested under its `inside` component.
    pub(super) fn factory_tree(&mut self, s: SId) -> Vec<VTree> {
        self.factory_values(s);
        let (args, fenv) = self.syms[s].factory.unwrap();
        let nests = self.syms[s].nests.clone();
        fn walk<'a>(c: &Checker<'a>, e: &'a Expr, fenv: EId, nests: &Option<(String, String)>) -> Vec<VTree> {
            let value = |e: &Expr| -> Option<String> {
                match &e.k {
                    ExprKind::Id(n) if c.views.value_ids.contains(&(e as *const Expr)) => Some(n.clone()),
                    _ => None,
                }
            };
            if let Some(n) = value(e) {
                return vec![VTree { tag: n, kids: vec![] }];
            }
            match &e.k {
                ExprKind::Arr(items) => items.iter().filter(|x| !matches!(x.k, ExprKind::Spread(_))).flat_map(|x| walk(c, x, fenv, nests)).collect(),
                ExprKind::Call { f, args, .. } => match &f.k {
                    ExprKind::Id(g) if c.lookup(fenv, g).is_some_and(|t| (c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some())) && c.syms[t].forwards) => args.iter().flat_map(|a| walk(c, a, fenv, nests)).collect(),
                    _ => vec![],
                },
                ExprKind::If { t, f, .. } if std::ptr::eq(crate::locals::first(e), e) => {
                    let mut out = walk(c, t, fenv, nests);
                    out.extend(walk(c, f, fenv, nests));
                    out
                }
                ExprKind::Rec(fields) => {
                    let kv = |name: &str| fields.iter().position(|x| matches!(x, Field::Kv { key, .. } if key == name));
                    let (host, kids) = match nests {
                        Some((k, i)) => (kv(i), kv(k)),
                        None => (None, None),
                    };
                    let mut hosts = vec![];
                    if let Some(Field::Kv { v, .. }) = host.map(|h| &fields[h]) {
                        sides(v, &mut hosts);
                    }
                    if !hosts.iter().any(|h| value(h).is_some()) {
                        return fields.iter().flat_map(|x| if let Field::Kv { v, .. } = x { walk(c, v, fenv, nests) } else { vec![] }).collect();
                    }
                    let nested = match kids {
                        Some(k) => if let Field::Kv { v, .. } = &fields[k] { walk(c, v, fenv, nests) } else { vec![] },
                        None => vec![],
                    };
                    // `component: c ? A : B`: the children are given to whichever it is, and to nothing where a side is no component
                    let mut out = vec![];
                    for h in hosts {
                        match value(h) {
                            Some(tag) => out.push(VTree { tag, kids: nested.clone() }),
                            None => {
                                out.extend(walk(c, h, fenv, nests));
                                out.extend(nested.iter().cloned());
                            }
                        }
                    }
                    for (i, x) in fields.iter().enumerate() {
                        if Some(i) == host || Some(i) == kids {
                            continue;
                        }
                        if let Field::Kv { v, .. } = x {
                            out.extend(walk(c, v, fenv, nests));
                        }
                    }
                    out
                }
                _ => vec![],
            }
        }
        args.iter().flat_map(|a| walk(self, a, fenv, &nests)).collect()
    }
    /// SV-7d at a component's application: its roots against the elements open above it, then the children it is given (and
    /// its component values, MO-11c/f) where it places them.
    #[allow(clippy::too_many_arguments)]
    fn content_app(&mut self, tag: &str, attrs: &'a [Attr], children: &'a [Markup], vkids: &[VTree], line: Option<usize>, env: EId, anc: &[String]) {
        if let Some(l) = line {
            self.line = l as i64;
        }
        let Some(s) = self.lookup(env, tag) else { return };
        if self.syms[s].kind != SymKind::Comp {
            return;
        }
        let ss = self.shape(s);
        for r in &ss.roots {
            let what = if r == "#text" { format!("<{}>'s text", tag) } else { format!("<{}>, the root of <{}>,", r, tag) };
            let why = misnested(anc, r);
            self.report_content(anc, what, why);
        }
        let why = misnested_inside(anc, &ss);
        self.report_content(anc, format!("<{}>", tag), why);
        for ch in &ss.children_at {
            let mut a2 = anc.to_vec();
            a2.extend(ch.iter().cloned());
            self.content_check(children, env, &a2);
            for k in vkids {
                self.content_app(&k.tag, &[], &[], &k.kids, line, env, &a2);
            }
            for (_, v) in self.component_values(tag, attrs, env) {
                self.content_app(&v.tag, &[], &[], &v.kids, line, env, &a2);
            }
            if let Some((_, fenv)) = self.syms[s].factory {
                if self.views.expanding[1].insert(s) {
                    for t in self.factory_tree(s) {
                        self.content_app(&t.tag, &[], &[], &t.kids, line, fenv, &a2);
                    }
                    self.views.expanding[1].remove(&s);
                }
            }
        }
    }
    /// SV-7d's summary of a component application inside a view (`shape`): its roots and flags, then its children and
    /// component values where it places them.
    #[allow(clippy::too_many_arguments)]
    fn shape_app(&mut self, tag: &str, attrs: &'a [Attr], children: &'a [Markup], vkids: &[VTree], env: EId, anc: &[String], scoped: bool, sh: &mut Shape, roots: &mut IndexSet<String>) {
        let Some(s) = self.lookup(env, tag) else { return };
        if self.syms[s].kind != SymKind::Comp {
            return;
        }
        let ss = self.shape(s);
        if anc.is_empty() {
            for r in &ss.roots {
                roots.insert(r.clone());
            }
        }
        if ss.closes_p && !scoped {
            sh.closes_p = true;
        }
        if ss.a {
            sh.a = true;
        }
        if ss.form {
            sh.form = true;
        }
        for ch in &ss.children_at {
            let mut a2 = anc.to_vec();
            a2.extend(ch.iter().cloned());
            let sc = scoped || ch.iter().any(|t| P_SCOPE.contains(t.as_str()));
            self.shape_walk(children, &a2, sc, env, sh, roots);
            for k in vkids {
                self.shape_app(&k.tag, &[], &[], &k.kids, env, &a2, sc, sh, roots);
            }
            for (_, v) in self.component_values(tag, attrs, env) {
                self.shape_app(&v.tag, &[], &[], &v.kids, env, &a2, sc, sh, roots);
            }
            if let Some((_, fenv)) = self.syms[s].factory {
                if self.views.expanding[2].insert(s) {
                    for t in self.factory_tree(s) {
                        self.shape_app(&t.tag, &[], &[], &t.kids, fenv, &a2, sc, sh, roots);
                    }
                    self.views.expanding[2].remove(&s);
                }
            }
        }
    }
    pub(super) fn content_check(&mut self, ms: &'a [Markup], env: EId, anc: &[String]) {
        for m in ms {
            if let Some(l) = m.line {
                self.line = l as i64;
            }
            match &m.kind {
                MarkupKind::Text(s) => {
                    if !js_trim(s).is_empty() {
                        let why = misnested(anc, "#text");
                        self.report_content(anc, "text".into(), why);
                    }
                }
                MarkupKind::El { tag, attrs, children } => {
                    if tag.is_empty() {
                        self.content_check(children, env, anc);
                        continue;
                    }
                    if crate::ast::applied_by(attrs).is_some() {
                        self.content_check(children, env, &[]);
                        continue;
                    }
                    if is_upper_tag(tag) {
                        self.content_app(tag, attrs, children, &[], m.line, env, anc);
                        continue;
                    }
                    let why = misnested(anc, tag);
                    self.report_content(anc, format!("<{}>", tag), why);
                    let mut a2 = anc.to_vec();
                    a2.push(tag.clone());
                    self.content_check(children, env, &a2);
                }
                MarkupKind::Mif { t, f, .. } => {
                    self.content_check(t, env, anc);
                    self.content_check(f, env, anc);
                }
                MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } => self.content_check(body, env, anc),
                MarkupKind::Loading { fallback, body, .. } | MarkupKind::Errored { fallback, body, .. } => {
                    self.content_check(fallback, env, anc);
                    self.content_check(body, env, anc);
                }
                _ => {}
            }
        }
    }
    fn report_content(&mut self, anc: &[String], what: String, why: Option<String>) {
        if let Some(why) = why {
            self.err("CONTENT_MODEL", "SV-7d", format!("{} inside <{}>: the browser's HTML parser {}, so the served page is not the tree the client builds", what, anc.last().map(|s| s.as_str()).unwrap_or("undefined"), why));
        }
    }
}
impl<'a> Names<'a> {
    /// MO-11o: resolve a renders field at each application, including record spreads.
    /// Scan backwards. Only a definite field can hide an earlier value.
    pub(super) fn render_inputs(&self, attrs: &'a [Attr], cp: &HashSet<String>, env: EId, locals: Option<&'a [Decl]>) -> Vec<(String, &'a Expr, EId, bool)> {
        fn spread<'a>(c: &Names<'a>, name: &str, e: &'a Expr, scope: EId, locals: Option<&'a [Decl]>,
                      seen: &mut HashMap<*const Expr, bool>, out: &mut Vec<(String, &'a Expr, EId, bool)>) -> bool {
            match &e.k {
                ExprKind::Rec(fields) => {
                    for f in fields.iter().rev() {
                        match f {
                            Field::Spread(x) => if spread(c, name, x, scope, locals, seen, out) { return true; },
                            Field::Kv { key, v, computed } if computed.is_some() || key == name => {
                                out.push((name.to_string(), v, scope, false));
                                if computed.is_none() { return true; }
                            }
                            _ => {}
                        }
                    }
                    return false;
                }
                ExprKind::If { t, f, .. } => {
                    let a = spread(c, name, t, scope, locals, seen, out);
                    let b = spread(c, name, f, scope, locals, seen, out);
                    return a && b;
                }
                ExprKind::Omit { e, keys } => {
                    return !keys.iter().any(|k| k == name) && spread(c, name, e, scope, locals, seen, out);
                }
                ExprKind::Id(n) => {
                    // Before view checking, component declarations have no environment yet.
                    let value = match locals {
                        Some(ds) => ds.iter().find_map(|d| match d {
                            Decl::Eq { name, e, .. } if name == n => Some((e, scope)),
                            _ => None,
                        }),
                        None => c.lookup(scope, n).filter(|&s| c[s].kind == SymKind::Eq).and_then(|s| c[s].val),
                    };
                    if let Some((v, ve)) = value {
                        let key = v as *const Expr;
                        if let Some(&known) = seen.get(&key) { return known; }
                        seen.insert(key, false);
                        let definite = spread(c, name, v, ve, locals, seen, out);
                        seen.insert(key, definite);
                        return definite;
                    }
                }
                _ => {}
            }
            out.push((name.to_string(), e, scope, true));
            false
        }
        let mut names: Vec<_> = cp.iter().collect();
        names.sort();
        let mut out = vec![];
        for name in names {
            let mut seen = HashMap::new();
            for a in attrs.iter().rev() {
                if &a.name == name { out.push((name.clone(), &a.e, env, false)); break; }
                if a.name == "..." && spread(self, name, &a.e, env, locals, &mut seen, &mut out) { break; }
            }
        }
        out
    }
    pub(super) fn props_of(&self, env: EId) -> Option<SId> {
        let mut e = Some(env);
        while let Some(i) = e {
            if let Some(s) = self.bound(i).find(|&s| self[s].kind == SymKind::Props) {
                return Some(s);
            }
            e = self.outer(i);
        }
        None
    }
    fn reads_children(&self, e: &Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Member { o, p, .. } if p == "children" => match &o.k {
                ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| self[s].kind == SymKind::Props),
                _ => false,
            },
            _ => false,
        }
    }
    /// MO-11o, MO-11p: the carried components as applied: each value carried `under(parent in inside)` is its `inside`
    /// component, applied among the children of its parent's (where that one's `outlet` renders them); the rest, and any
    /// whose parent is not carried here, side by side.
    pub(super) fn carried_tree(&self, seen: &IndexSet<SId>, names: Vec<String>) -> Vec<VTree> {
        let field = |s: SId, key: &str| -> Option<&'a Expr> {
            let (args, _) = self[s].carried?;
            for a in args {
                if let ExprKind::Rec(fields) = &a.k {
                    for f in fields {
                        if let Field::Kv { key: k, v, .. } = f {
                            if k == key {
                                return Some(v);
                            }
                        }
                    }
                }
            }
            None
        };
        let parent_of = |s: SId| -> Option<SId> {
            let (_, cenv) = self[s].carried?;
            let (parent, _) = self[s].carried_under.as_ref()?;
            let mut v = field(s, parent)?;
            if let ExprKind::Fn { body, stmts, .. } = &v.k {
                // `getParentRoute: () => rootRoute`
                if stmts.as_ref().is_none_or(|s| s.is_empty()) {
                    v = body;
                }
            }
            let ExprKind::Id(n) = &v.k else { return None };
            let p = self.lookup(cenv, n)?;
            (self[p].carried.is_some() && seen.contains(&p)).then_some(p)
        };
        // a carried value's component, at its `inside` field: either of `c ? A : B`, and None for a side that is none
        let mut tags: IndexMap<SId, Vec<Option<String>>> = IndexMap::new();
        let host = |s: SId, inside: &str, tags: &mut IndexMap<SId, Vec<Option<String>>>| {
            if tags.contains_key(&s) {
                return;
            }
            let Some((_, cenv)) = self[s].carried else { return };
            if let Some(v) = field(s, inside) {
                let mut at = vec![];
                sides(v, &mut at);
                let at: Vec<Option<String>> = at
                    .into_iter()
                    .map(|x| match &x.k {
                        ExprKind::Id(n) if is_upper_tag(n) && self.lookup(cenv, n).is_some_and(|t| self[t].kind == SymKind::Comp) => Some(n.clone()),
                        _ => None,
                    })
                    .collect();
                if at.iter().any(|t| t.is_some()) {
                    tags.insert(s, at);
                }
            }
        };
        for &s in seen {
            if let Some((_, inside)) = self[s].carried_under.clone() {
                host(s, &inside, &mut tags);
                // a parent with no `under` of its own (the root) is found by its child's field
                if let Some(p) = parent_of(s) {
                    host(p, &inside, &mut tags);
                }
            }
        }
        // each placed under its parent, unless its parent chain comes back to it (a cycle stays side by side)
        let mut parent: IndexMap<SId, Option<SId>> = IndexMap::new();
        for &s in tags.keys() {
            let p = parent_of(s);
            let mut up: HashSet<SId> = HashSet::new();
            let mut q = p;
            while let Some(x) = q {
                if !tags.contains_key(&x) || up.contains(&x) {
                    break;
                }
                up.insert(x);
                q = parent_of(x);
            }
            parent.insert(s, p.filter(|p| tags.contains_key(p) && !up.contains(&s)));
        }
        fn build(s: SId, tags: &IndexMap<SId, Vec<Option<String>>>, parent: &IndexMap<SId, Option<SId>>) -> Vec<VTree> {
            let kids: Vec<VTree> = tags.keys().filter(|&&k| parent.get(&k).copied().flatten() == Some(s)).flat_map(|&k| build(k, tags, parent)).collect();
            tags[&s]
                .iter()
                .flat_map(|t| match t {
                    Some(tag) => vec![VTree { tag: tag.clone(), kids: kids.clone() }],
                    None => kids.clone(),
                })
                .collect()
        }
        let mut top: Vec<VTree> = tags.keys().filter(|&&s| parent.get(&s).copied().flatten().is_none()).flat_map(|&s| build(s, &tags, &parent)).collect();
        let placed: HashSet<&String> = tags.values().flatten().flatten().collect();
        let mut uniq: IndexSet<String> = IndexSet::new();
        for n in names {
            uniq.insert(n);
        }
        for n in uniq {
            if !placed.contains(&n) {
                top.push(VTree { tag: n, kids: vec![] });
            }
        }
        top
    }
    /// MO-11s: a JS fn with no word for where it renders what it is given
    pub(super) fn unplaced_fn(&self, s: SId) -> bool {
        let y = &self[s];
        (y.kind == SymKind::Import || (y.kind == SymKind::Fn && y.foreign.is_some())) && !y.renders && !y.carrier && y.foreign != Some(FShape::Comp)
    }
}

/// The values an expression may be: either side of `c ? A : B`.
fn sides<'a>(e: &'a Expr, out: &mut Vec<&'a Expr>) {
    match &e.k {
        ExprKind::If { t, f, .. } if std::ptr::eq(crate::locals::first(e), e) => {
            sides(t, out);
            sides(f, out);
        }
        _ => out.push(e),
    }
}
