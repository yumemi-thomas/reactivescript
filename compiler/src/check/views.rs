//! Markup (03, 07 §4).

use super::*;
use super::template::{capital, ComponentPart};

/// (2026-12-21) CSS-1: a `<style>` whose text starts with `{` (`<style>{`.a { … }`}</style>`, JSX's way of writing it) is not
/// CSS — a rule starts with its selector — and the build refused it ("Expected identifier") where the check said nothing.
pub(super) fn style_expression(css: &str) -> bool { css.trim_start().starts_with('{') }
pub(super) const STYLE_EXPRESSION_MSG: &str = "a <style> holds CSS as written: braces and backquotes may stand around it, and nothing in it is computed. For a value that changes, set a custom property on the element, `style={{ \"--tone\": tone }}`, and read it in the rule, `color: var(--tone)` (CSS-1)";

impl<'a> Checker<'a> {
    pub(super) fn markup(&mut self, ms: &'a [Markup], env: EId, view_root: bool) {
        let mut styles = 0;
        for m in ms {
            if let Some(l) = m.line {
                self.line = l as i64;
            }
            let region = self.reg(env);
            match &m.kind {
                MarkupKind::Text(_) => {}
                MarkupKind::Style(css) => {
                    if style_expression(css) { self.err("STYLE_EXPRESSION", "CSS-1", STYLE_EXPRESSION_MSG.into()); }
                    if !view_root {
                        self.err("STYLE_PLACEMENT", "CSS-1", "a <style> is written at the top level of a component's view (or the program's): it scopes that whole view, branches and loops included — move it there".into());
                    } else {
                        styles += 1;
                        if styles > 1 {
                            self.err("STYLE_PLACEMENT", "CSS-1", "a second <style> in one view: a view has one stylesheet".into());
                        }
                    }
                }
                MarkupKind::Read(e) => {
                    self.comp("reader", env, None, Some("{…}".into()), |c| c.expr(e, env, Ctx::reactive(), None));
                    self.keep(e, env);
                    self.walk.reads(ReaderRec { region, e, env, line: self.line });
                }
                MarkupKind::El { tag, attrs, children } => {
                    if let Some(by) = crate::ast::applied_by(attrs) {
                        self.applied_tag(tag, by, attrs, children, env, m.line);
                        continue;
                    }
                    if is_upper_tag(tag) {
                        if self.sites.is_some() { self.note_site(tag, m.span, env); }
                        let s = self.lookup(env, tag);
                        if let Some(comp) = s.filter(|&s| self.syms[s].kind == SymKind::Comp && self.syms.here(env, crate::ast::KEY_ROW).is_none()) { self.runs.editor(super::runs::Editor { comp, attrs, env, span: m.span, line: self.line }); }
                        let is_comp = s.is_some_and(|s| self.syms[s].kind == SymKind::Comp);
                        if !is_comp {
                            if let Some(s) = s.filter(|s| self.syms[*s].kind == SymKind::Import) {
                                let msg = unknown_js_component(tag, self.syms[s].undeclared.as_deref());
                                self.err("UNKNOWN_COMPONENT", "RG-4a", msg);
                            } else {
                                self.err("UNKNOWN_COMPONENT", "RG-4a", format!("<{}> is not a component declared here", tag));
                            }
                        }
                        for a in attrs.iter() {
                            let target = s.and_then(|id| self.syms[id].comp_region).map(|r| (r, a.name.as_str()));
                            let source = match &a.e.k {
                                ExprKind::Id(n) => self.lookup(env, n).filter(|&id| self.syms[id].kind == SymKind::Eq)
                                    .and_then(|id| self.syms[id].val).and_then(|(v, scope)| self.prop_field(v, scope)),
                                _ => self.prop_field(&a.e, env),
                            };
                            if let (Some((child, attr)), Some((r, field))) = (target, source) {
                                if attr != "..." {
                                    self.confined.forwards(r, field, child, attr.to_string());
                                    self.confined.prefix(&a.e);
                                    if let ExprKind::Member { o, .. } = &a.e.k { self.confined.prefix(o); }
                                }
                            }
                            self.confined.leaves(Sink { target, e: Some(&a.e), names: vec![], env, line: self.line, why: format!("passed to <{tag}> as {}", a.name) });
                        }
                        // MO-11o (revised 2026-11-21): a value another .rx module made carries what that module's own
                        // render checked; its signature says nothing of it, so rendering it here would be unchecked. A prop
                        // of this component, given on to a prop that renders what it carries, is one this component renders
                        // in turn (2026-11-22): its components are named and checked where this component is applied
                        let carried_props = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).map(|r| self.contracts[r].carries.clone()).unwrap_or_default();
                        let mut forwards: Vec<(String, RId, String)> = vec![];
                        let rendered = self.syms.render_inputs(attrs, &carried_props, env, None);
                        for (name, e, scope, spread) in &rendered {
                            let pf = match &e.k {
                                ExprKind::Id(n) if *spread => self.lookup(*scope, n)
                                    .filter(|&s| self.syms[s].kind == SymKind::Props)
                                    .map(|s| (self.syms[s].region, name.clone())),
                                _ => self.prop_field(e, *scope),
                            };
                            if let Some((comp, field)) = pf {
                                if self.contracts[comp].carries.contains(&field) {
                                    forwards.push((name.clone(), comp, field));
                                    continue;
                                }
                            }
                            let mut opaque = vec![];
                            self.carried_names(e, *scope, &mut IndexSet::new(), &mut vec![], &mut opaque);
                            if let Some((n, why)) = opaque.into_iter().next() {
                                self.err("RENDERS_ESCAPES", "MO-11o", format!("<{tag}> renders what its {} carries, and {n} is {why}: the components it carries cannot be named here, so they would render unchecked — give {} a value this module builds from its own `renders(later)` calls, or a prop of this component read as it is (`props.x`), which is then one this component renders", name, name));
                            }
                        }
                        // MO-10f (2026-11-22): a result with held fields, or a record of them, is given whole to a prop whose
                        // type says those fields hold or fail (at least as the result's do): the component reads them as
                        // such, each read checked where it is
                        if let Some(ph) = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).map(|r| self.contracts[r].held.clone()) {
                            for a in attrs.iter() {
                                let given = self.syms.held_under(&a.e, env);
                                if given.is_empty() {
                                    continue;
                                }
                                let covered = given.iter().all(|(p, holds, fails)| {
                                    ph.iter().any(|(q, qh, qf)| *q == format!("{}.{p}", a.name) && (*qh || !holds) && fails.iter().all(|c| qf.contains(c) || qf.iter().any(|x| x == "Error")))
                                });
                                if covered {
                                    self.confined.whole_here(&a.e);
                                }
                            }
                        }
                        let values = self.component_values(tag, attrs, env);
                        for (i, _) in &values {
                            if let Some(Attr { e: Expr { k: ExprKind::Id(n), .. }, .. }) = attrs.get(*i) {
                                self.escape_comp(n, env); // E-5a: a JS component applies it
                            }
                        }
                        // RG-4e: a component given to a prop that applies it, rendered where that prop is
                        let mut given: Vec<(String, Vec<ComponentPart>)> = vec![];
                        for (i, a) in attrs.iter().enumerate() {
                            let Some(cr) = s.and_then(|s| self.syms[s].comp_region) else { break };
                            let (js, rx) = (self.js_takes_component(cr, &a.name), self.takes_component(cr, &a.name));
                            if !js && !rx || values.iter().any(|(j, _)| *j == i) { continue; }
                            let mut parts = vec![];
                            if self.component_parts(&a.e, env, &mut parts, &mut HashSet::new()) {
                                self.component_here(&a.e);
                                given.push((a.name.clone(), parts));
                            } else if rx {
                                self.err("UNKNOWN_COMPONENT", "RG-4e", format!("<{tag}> applies its {}, and `{}` names no component this module can check: give it a component by its name, one side of a condition each (`flag ? A : B`), or a prop typed `Component`", a.name, crate::show::show(&a.e)));
                            }
                        }
                        // MO-11o: the carried values a `renders` prop reached are rendered here
                        self.views.renders_reached();
                        let args: Vec<&'a Attr> = attrs.iter().enumerate().filter(|(i, _)| !values.iter().any(|(j, _)| j == i)).map(|(_, a)| a).collect();
                        // RG-4d: a native ref may be a handler. AppRec.passed and the
                        // component's calls contract still reject reactive invocation.
                        // Foreign components can only promise that convention explicitly.
                        let native = s.is_some_and(|s| self.syms[s].factory.is_none() && self.syms[s].comp_region.is_some_and(|r| {
                            !self.regions[r].js && !self.regions[r].sig.as_ref().is_some_and(|sig| sig.made)
                        }));
                        let cbs = s.and_then(|s| self.syms[s].comp_region).map(|r| self.contracts[r].callbacks.clone()).unwrap_or_default();
                        let pures = s.and_then(|s| self.syms[s].comp_region).map(|r| self.contracts[r].pure.clone()).unwrap_or_default();
                        // MO-8l: a generated draft's component: a function prop nothing marked `handler` is undecided, not
                        // called while it renders — accepted as a handler's, with advice where the reading would refuse
                        let draft = s.and_then(|s| self.syms[s].comp_region).and_then(|r| self.regions[r].draft.clone());
                        // MO-11t: a controlled prop and its default, checked once every write is known (`controlled_check`)
                        // Each prop as the last write gives it (fixed 2026-12-14 after review: any spread skipped the check,
                        // and `onChange={undefined}` counted as given): an attribute, or a spread after it that may hold the
                        // name — a record literal's own field, or unknown for anything else
                        if let Some(ctl) = s.and_then(|s| self.syms[s].comp_region).map(|r| self.contracts[r].controls.clone()) {
                            for k in ctl {
                                let (v, d) = (given_prop(attrs, &k.value), k.default.as_deref().map(|n| given_prop(attrs, n)).unwrap_or(PropGiven::Absent));
                                let (v, d) = (v.expr(), d.expr());
                                if v.is_none() && d.is_none() {
                                    continue;
                                }
                                let span = attrs.iter().rev().find(|a| a.name == k.value || k.default.as_deref() == Some(a.name.as_str())).map(|a| a.span).unwrap_or(Span::NONE);
                                let by = !matches!(given_prop(attrs, &k.by), PropGiven::Absent);
                                self.views.controls(self.line, span, tag.to_string(), k, v, by, d, env);
                            }
                        }
                        // MO-8l: accepted as a handler's only where the project chose `drafts: "advice"`; refused by default
                        // as the cautious reading refuses it (the closure's own check, the draft named)
                        let advise = self.opts.drafts_advice.is_some();
                        let undecided = |a: &Attr| advise && draft.is_some() && pures.contains(&a.name);
                        for a in attrs.iter().filter(|a| draft.is_some() && pures.contains(&a.name) && matches!(a.e.k, ExprKind::Fn { stmts: Some(_), .. })) {
                            if advise {
                                self.report.draft_advice(a.e.span, self.line, "REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", format!("a statement-bodied closure given to <{tag}> {} in reactive scope (SC-3: a closure created here is a pure function)", a.name), draft.as_deref().unwrap(), DRAFT_PROP_Q);
                            } else {
                                self.closures.undecided_by(&a.e, draft.clone().unwrap(), format!("<{tag}> {}", a.name));
                            }
                        }
                        // A direct statement closure is an explicit action. The
                        // calls contract checks reactive uses through forwards.
                        let handles = |a: &Attr| cbs.contains(&a.name) || undecided(a)
                            || (native && a.name != "..." && matches!(a.e.k, ExprKind::Fn { stmts: Some(_), .. }))
                            || ((native || a.name != "ref") && !pures.contains(&a.name) && is_handler(&a.name));
                        // AC-1h: a JS component's handlers
                        if !native && s.is_some_and(|s| self.syms[s].comp_region.is_some()) {
                            let hs: Vec<(*const Expr, EId)> = args.iter().filter(|a| handles(a)).map(|a| (&a.e as *const Expr, env)).collect();
                            self.runs.one_host(hs);
                        }
                        for a in &args {
                            let h = handles(a);
                            if h {
                                self.later.push(Later::Handler { e: &a.e, env, attr: &a.name, line: self.line });
                            }
                            let c2 = if h { Ctx::imperative() } else { Ctx::reactive() };
                            self.comp(if h { "handler" } else { "prop" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, c2, None));
                            if !h {
                                self.keep(&a.e, env);
                            }
                        }
                        if is_comp {
                            let cr = self.syms[s.unwrap()].comp_region.unwrap();
                            self.walk.applies(AppRec { comp: cr, site: region, line: self.line, tag: tag.clone(), args: args.iter().filter(|a| !handles(a)).map(|a| (field_of(&a.name), &a.e, env)).collect(), passed: args.iter().map(|a| (field_of(&a.name), &a.e, env)).collect() });
                            let kids = self.region(Some(region), "children", false, Some(tag.clone()));
                            self.regions.edit(kids).kids = Some((cr, region));
                            let kenv = self.syms.env(Some(env), kids);
                            let renders = self.contracts[cr].renders.clone();
                            let mut supplied: HashSet<&str> = attrs.iter().map(|a| a.name.as_str()).collect();
                            for x in children.iter() {
                                // MO-11k: a named render prop
                                if let MarkupKind::Mview { prop: Some(p), .. } = &x.kind {
                                    if p == "children" || !supplied.insert(p) {
                                        self.err("VIEW_FN_MISPLACED", "MO-11k", format!("<{tag}> requires a distinct name for each named view. Use the unnamed view for children"));
                                    } else if !renders.contains_key(p) {
                                        self.err("VIEW_FN_MISPLACED", "MO-11k", format!("<{}> declares no render prop {} (a prop typed as a function giving a View)", tag, p));
                                    }
                                    // reported once; its body is still checked
                                    self.views.view_fn(x);
                                }
                            }
                            if let Some(slot) = renders.get("children") {
                                // MO-11k: children are one view lambda
                                let real: Vec<&Markup> = children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Text(t) if js_trim(t).is_empty()) && !matches!(&x.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                                let via_props = args.iter().any(|a| a.name == "children");
                                let valid = if real.is_empty() {
                                    slot.optional || (native && (via_props || args.iter().any(|a| a.name == "...")))
                                } else if slot.plain && !real.iter().any(|x| matches!(x.kind, MarkupKind::Mview { .. })) {
                                    true
                                } else {
                                    real.len() == 1 && matches!(real[0].kind, MarkupKind::Mview { .. })
                                };
                                if !valid || (via_props && (!native || !real.is_empty())) {
                                    self.err("VIEW_FN_EXPECTED", "MO-11k", format!("<{}>'s children are a function of what it renders: write them as `{{view (item) {{ … }}}}`", tag));
                                }
                                for x in real {
                                    if matches!(x.kind, MarkupKind::Mview { .. }) {
                                        self.views.view_fn(x);
                                    }
                                }
                            }
                            for child in children {
                                if let MarkupKind::Mview { prop: Some(field), .. } = &child.kind {
                                    // A named slot runs where that prop is read, which may be
                                    // under a different provider/boundary than children.
                                    let slot = self.region(Some(region), "children", false, Some(tag.clone()));
                                    self.regions.edit(slot).kids = Some((cr, region));
                                    self.regions.edit(slot).kids_field = Some(field.clone());
                                    let inner = self.syms.env(Some(env), slot);
                                    self.markup(std::slice::from_ref(child), inner, false);
                                } else {
                                    self.markup(std::slice::from_ref(child), kenv, false);
                                }
                            }
                            for (_, v) in &values {
                                self.apply_tree(v, m.line, kenv);
                            }
                            // MO-11o: where what a prop carries is rendered — for a JS component, among its children; for
                            // an .rx one, where it renders that prop itself
                            let js = self.regions[cr].js;
                            let tagc = tag.clone();
                            let carried_at = |c: &mut Self, field: &str| -> RId {
                                if js {
                                    return kids;
                                }
                                let r = c.region(Some(region), "children", false, Some(tagc.clone()));
                                c.regions.edit(r).kids = Some((cr, region));
                                c.regions.edit(r).kids_field = Some(field.to_string());
                                r
                            };
                            for (attr, comp, field) in &forwards {
                                let at = carried_at(self, attr);
                                self.views.forwards(*comp, field.clone(), at);
                            }
                            for (field, parts) in given {
                                if parts.is_empty() { continue; }
                                let at = carried_at(self, &crate::signature::component_slot(&field));
                                self.renders_parts(parts, at, m.line);
                            }
                            if !js {
                                for (name, e, scope, _) in &rendered {
                                    let mut names = vec![];
                                    let mut seen = IndexSet::new();
                                    self.carried_names(e, *scope, &mut seen, &mut names, &mut vec![]);
                                    let tree = self.syms.carried_tree(&seen, names);
                                    if !tree.is_empty() {
                                        let at = carried_at(self, name);
                                        let aenv = self.syms.env(Some(env), at);
                                        for t in &tree {
                                            self.apply_tree(t, m.line, aenv);
                                        }
                                    }
                                }
                            }
                            if self.syms[s.unwrap()].outlet {
                                // MO-11p: what nests under this component renders here, as if it read props.children
                                if let Some(p) = self.syms.props_of(env) {
                                    let comp = self.syms[p].region;
                                    self.views.outlet(region, comp, self.syms[s.unwrap()].comp_region);
                                }
                            }
                            self.apply_factory(s.unwrap(), kids, m.line);
                        } else {
                            self.markup(children, env, false);
                        }
                        continue;
                    }
                    if self.lookup(env, tag).is_some_and(|s| self.names_component(s)) {
                        self.err("UNKNOWN_COMPONENT", "RG-4e", format!("<{tag}> is the HTML element, and {tag} here is a component: name it with a capital (`{{ {tag}: {} }}`) to apply it", capital(tag)));
                    }
                    for (ai, a) in attrs.iter().enumerate() {
                        let h = is_handler(&a.name);
                        if h && a.name != "ref" { self.later.push(Later::Handler { e: &a.e, env, attr: &a.name, line: self.line }); }
                        self.element_drops(tag, attrs, ai, env);
                        let c2 = if h { Ctx::imperative() } else { Ctx::reactive() };
                        self.comp(if h { "handler" } else { "reader" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, c2, None));
                        if !h {
                            self.keep(&a.e, env);
                        }
                        if !h {
                            self.walk.reads(ReaderRec { region, e: &a.e, env, line: self.line });
                        } else {
                            self.walk.handles(HandlerRec { attrs, kids: children, h: &a.e, env, region, line: self.line, what: format!("<{}> {}", tag, a.name) });
                        }
                    }
                    self.markup(children, env, false);
                }
                MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                    self.confined.whole_here(c); // MO-10f: a condition reads no field
                    self.component_test(c);
                    self.comp("reader", env, None, Some("if".into()), |cc| cc.expr(c, env, Ctx::reactive(), None));
                    self.keep(c, env);
                    self.walk.reads(ReaderRec { region, e: c, env, line: self.line });
                    let r = self.region(Some(region), "then", false, None);
                    self.transient.branch(r, c, env, true);
                    let e1 = self.syms.env(Some(env), r);
                    // RG-1c: a bare name is narrowed in the branch
                    let narrowed = crate::ast::narrows(c).and_then(|t| Some((t.then, t.name, self.lookup(env, t.name).filter(|&s| matches!(self.syms[s].kind, SymKind::Source | SymKind::Eq))?)));
                    if let Some((true, n, s)) = narrowed { self.runs.narrows(e1, n, s); }
                    self.block(t_decls, t, e1, Ctx::reactive());
                    let r = self.region(Some(region), "else", false, None);
                    self.transient.branch(r, c, env, false);
                    let e2 = self.syms.env(Some(env), r);
                    if let Some((false, n, s)) = narrowed { self.runs.narrows(e2, n, s); }
                    self.block(f_decls, f, e2, Ctx::reactive());
                }
                MarkupKind::Mview { params, decls, body, .. } => {
                    // MO-11k: a render prop's body, owned where the component calls it
                    if !self.views.is_view_fn(m) {
                        self.err("VIEW_FN_MISPLACED", "MO-11k", "a `view (…) { … }` is a render prop: it is the only child of a component whose declaration types `children` as a function giving a View".into());
                        continue;
                    }
                    let r = self.region(Some(region), "for", false, None);
                    let inner = self.syms.env(Some(env), r);
                    for p in params {
                        let mut param = Sym::new(SymKind::Value, p, r, self.line);
                        param.borrowed = Some(format!("the render prop argument {p}"));
                        let s = self.syms.new_sym(param);
                        self.syms.put(inner, p.clone(), s);
                    }
                    self.block(decls, body, inner, Ctx::reactive());
                }
                MarkupKind::Mfor { name, xs, decls, body } => {
                    self.comp("reader", env, None, Some("for".into()), |c| c.expr(xs, env, Ctx::reactive(), None));
                    self.keep(xs, env);
                    self.walk.reads(ReaderRec { region, e: xs, env, line: self.line });
                    let src = if let ExprKind::Id(n) = &xs.k { self.lookup(env, n) } else { None };
                    if src.is_some_and(|s| self.syms[s].maps_records) || maps_into_records(xs) {
                        self.err("UNSTABLE_LIST_IDENTITY", "ST-4b", format!("for {} in …: the rows are rebuilt as fresh records on every change — declare a key (`x key id = …`)", name));
                    }
                    if let Some((key, tag)) = crate::ast::component_key(name, xs, body) {
                        self.runs.key(key, tag, env, self.line);
                        if self.lookup(env, tag).is_some_and(|s| self.names_key(s)) {
                            self.err("KEY_IS_IDENTITY", "RG-2e", format!("<{tag}> has a prop named `key`, and `key={{…}}` on a component is the identity it lives by, not a prop: it would not be given one — rename the prop, or pass it in a spread, `{{...{{ key: … }}}}`"));
                        }
                    }
                    let r = self.region(Some(region), "for", false, None);
                    let inner = self.syms.env(Some(env), r);
                    self.runs.row_view(xs, env, self.line, r);
                    let mut row = Sym::new(SymKind::Value, name, r, self.line);
                    row.row_of = Some((xs, env));
                    let s = self.syms.new_sym(row);
                    self.syms.put(inner, name.clone(), s);
                    self.block(decls, body, inner, Ctx::reactive());
                }
                MarkupKind::Loading { on, fallback, decls, body } => {
                    if let Some(on) = on {
                        self.comp("reader", env, None, Some("loading on".into()), |c| c.expr(on, env, Ctx::reactive(), None));
                        self.walk.reads(ReaderRec { region, e: on, env, line: self.line });
                    }
                    self.markup(fallback, env, false);
                    let b = self.region(Some(region), "loading", false, None);
                    self.regions.edit(b).provides.insert(HOLD.into());
                    if let Some(on) = on {
                        self.walk.loads_on(ReaderRec { region: b, e: on, env, line: self.line });
                    }
                    let be = self.syms.env(Some(env), b);
                    self.block(decls, body, be, Ctx::reactive());
                }
                MarkupKind::Portal { to, decls, body } => {
                    if let Some(to) = to {
                        self.comp("reader", env, None, Some("portal to".into()), |c| c.expr(to, env, Ctx::reactive(), None));
                        self.walk.reads(ReaderRec { region, e: to, env, line: self.line });
                    }
                    let b = self.region(Some(region), "portal", false, None);
                    self.regions.edit(b).provides.insert(HOLD.into());
                    let be = self.syms.env(Some(env), b);
                    self.block(decls, body, be, Ctx::reactive());
                    self.later.push(Later::Content { ms: body, env, anc: vec!["body".into()] });
                }
                MarkupKind::Errored { fallback, decls, body, err_name, classes } => {
                    let fe = self.syms.env(Some(env), region);
                    if let Some(n) = err_name {
                        self.syms.set_value(fe, n, self.line);
                    }
                    self.markup(fallback, fe, false);
                    if let Some(cs) = classes {
                        for n in cs {
                            self.err_class(n, env);
                        }
                    }
                    let b = self.region(Some(region), "errored", false, None);
                    self.regions.edit(b).catches = Some(self.syms.catches(classes, env));
                    let be = self.syms.env(Some(env), b);
                    self.block(decls, body, be, Ctx::reactive());
                }
            }
        }
    }
}
