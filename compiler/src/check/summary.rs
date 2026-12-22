//! RG-7b: the application tree built from what the walk wrote down, the failures and needs nothing above discharges, and
//! what a component's signature says of it (MO-3).
use super::*;

impl<'a> Checker<'a> {
    pub(super) fn resolve_tree(&mut self) {
        self.sharing.boundary(true);
        let readers: Vec<(RId, &'a Expr, EId, i64)> = self.walk.readers().iter().map(|r| (r.region, r.e, r.env, r.line)).collect();
        let mut reader_f = vec![];
        for &(region, e, env, line) in &readers {
            let f = self.fails_of(e, env, When::Shown, &HashMap::new());
            reader_f.push((region, e, line, f));
        }
        let mut memo = HashMap::new();
        for &(region, e, env, line) in &readers {
            let client = self.rows_of(e, env).contains("client");
            if client || self.expr_absent(e, env, None, true, &mut memo, &mut HashSet::new()) {
                self.calls.needs(UseRec { region, name: if client { HOLD } else { FIRST }.into(), line, display: show(e) });
            }
        }
        let apps: Vec<(usize, Vec<(String, &'a Expr, EId)>)> = self.walk.apps().iter().enumerate().map(|(i, a)| (i, a.args.clone())).collect();
        let mut arg_r = vec![];
        for (i, args) in &apps {
            for (field, e, env) in args {
                let client = self.rows_of(e, *env).contains("client");
                if client || self.expr_absent(e, *env, None, true, &mut memo, &mut HashSet::new()) {
                    arg_r.push((*i, field.clone(), if client { HOLD } else { FIRST }));
                }
            }
        }
        let mut arg_f = vec![];
        for (i, args) in &apps {
            for (field, e, env) in args {
                let f = self.fails_of(e, *env, When::Shown, &HashMap::new());
                arg_f.push((*i, field.clone(), f));
            }
        }
        let actions: Vec<(String, &'a [Stmt], EId, i64, Option<Catch>)> = self.walk.actions().iter().map(|a| (a.name.clone(), a.body, a.env, a.line, a.rejects.clone())).collect();
        let mut act_f = vec![];
        let starts = self.starts();
        self.guess_without_refresh(&starts);
        for (name, body, env, line, rejects) in &actions {
            let at = self.click_regions(&starts, name, body, *env, *line);
            let at = self.clicked.from(at);
            let mut f = self.stmts_fails(body, *env, &HashMap::new(), at);
            // G7: `return save()` hands save's promise to the action's own, past any `try` in the body
            for x in self.rejecting_returns(body, *env) { f.cls.extend(self.rejects(x, *env, &mut HashSet::new())); }
            // G7: what the action declares it rejects with is its caller's to handle (R-f-6)
            if let Some(r) = rejects { f.cls.retain(|c| !r.caught(c)); }
            act_f.push((name.clone(), *line, f));
        }
        // R-f-6 (2026-12-22): the arguments shown around their application, asked only where some click reads a prop
        let clicked = act_f.iter().any(|(_, _, f)| f.props.iter().any(|p| p.clicked)) || self.walk.apps().iter().any(|a| self.regions[a.comp].sig.as_ref().is_some_and(|s| s.props.values().any(|p| p.action.as_ref().is_some_and(|a| a.2))));
        let arg_f: Vec<(usize, String, Fails, bool)> = arg_f.into_iter().map(|(i, field, f): (usize, String, Fails)| {
            let arg = if clicked && !(f.cls.is_empty() && f.props.is_empty()) { apps[i].1.iter().find(|a| a.0 == field) } else { None };
            let shown = arg.is_some_and(|&(_, e, env)| self.arg_shown(self.walk.apps()[i].site, e, env));
            (i, field, f, shown)
        }).collect();
        let asked = act_f.iter().flat_map(|(_, _, f)| &f.props).filter(|p| p.field.ends_with(crate::places::CALLED)).map(|p| (p.comp, p.field.clone())).collect();
        let arg_f: Vec<_> = arg_f.into_iter().chain(self.given_calls(asked).into_iter().map(|(i, field, f)| (i, field, f, false))).collect();
        self.sharing.boundary(false);
        let pre = |cs: &[Catch]| -> Vec<Step> { cs.iter().map(|f| Step { f: Some(f.clone()), p: None }).collect() };
        let mut occ = vec![];
        for (region, _, _, f) in &reader_f {
            for pr in &f.props {
                occ.push(Occ { excluded: pr.excluded.clone(), comp: pr.comp, field: pr.field.clone(), pre: pre(&pr.pre), via: Via::Reader(*region) });
            }
        }
        for &(region, comp, applied) in self.views.outlets() {
            // MO-11p: an outlet places the children
            occ.push(Occ { excluded: vec![], comp, field: "children".into(), pre: vec![], via: match applied { Some(a) => Via::Outlet { comp: a, site: region }, None => Via::Reader(region) } });
        }
        for (comp, field, region) in self.views.forwarded() {
            // MO-11o: what the prop carries is rendered there
            occ.push(Occ { excluded: vec![], comp: *comp, field: field.clone(), pre: vec![], via: Via::Reader(*region) });
        }
        // RG-4e: the props spread give on the components among them: each is applied where the component spread onto applies its own
        for (i, _, f, _) in arg_f.iter().filter(|a| a.1 == "*") {
            for pr in f.props.iter().filter(|p| p.field == "*") {
                let a = &self.walk.apps()[*i];
                for k in self.contracts[pr.comp].renders.keys() {
                    let Some(name) = k.strip_prefix('<').and_then(|k| k.strip_suffix('>')) else { continue };
                    if pr.excluded.iter().any(|x| x == name) { continue; }
                    let js = self.js_takes_component(a.comp, name);
                    if js || self.takes_component(a.comp, name) {
                        occ.push(Occ { excluded: vec![], comp: pr.comp, field: k.clone(), pre: vec![], via: Via::Arg { comp: a.comp, field: if js { "children".into() } else { k.clone() }, site: a.site, shown: false } });
                    }
                }
            }
        }
        for (i, field, f, shown) in &arg_f {
            for pr in &f.props {
                let a = &self.walk.apps()[*i];
                occ.push(Occ { excluded: pr.excluded.clone(), comp: pr.comp, field: pr.field.clone(), pre: pre(&pr.pre), via: Via::Arg { comp: a.comp, field: field.clone(), site: a.site, shown: *shown } });
            }
        }
        for (name, line, f) in &act_f {
            for pr in &f.props {
                occ.push(Occ { excluded: pr.excluded.clone(), comp: pr.comp, field: pr.field.clone(), pre: pre(&pr.pre), via: Via::Action(Term { line: *line, name: name.clone(), clicked: pr.clicked }) });
            }
        }
        self.tree = Tree::new(occ, reader_f, arg_r, arg_f);

        let top = self.escapes(None);
        for it in top.fails {
            self.line = it.line;
            let suffix = if it.cls == "Error" || it.cls.contains('#') { String::new() } else { format!(": {}", it.cls) };
            self.err(
                "UNHANDLED_FAILURE",
                "R-f-5",
                format!(
                    "a reader of {} can fail with {} and no catch or errored boundary above it discharges {} — show it where it is read: `errored fallback(e{}) {{ … }} {{ … }}` around the reader (or `await … catch (e) => …` at the await, to make the rejection an answer)",
                    it.what, it.cls, it.cls, suffix
                ),
            );
        }
        for it in top.reqs {
            self.line = it.line;
            if it.name == FIRST && !self.opts.spa { continue; }
            if (it.name == HOLD || it.name == FIRST) && self.opts.spa {
                self.err(
                    "ASYNC_OUTSIDE_LOADING_BOUNDARY",
                    "CN-3d",
                    format!(
                        "{} can have no value yet, and no `loading` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under `loading fallback {{ … }} {{ … }}`, or give the await a first paint (`await f() -> v`). Later answers are transitions and need no region",
                        it.what
                    ),
                );
                continue;
            }
            if it.name == HOLD {
                self.err(
                    "CLIENT_QUESTION_UNHELD",
                    "SV-7b",
                    format!(
                        "{} awaits `client` JS, and no `loading` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under `loading fallback {{ … }} {{ … }}`, or give the await a first paint (`await f() -> v`)",
                        it.what
                    ),
                );
                continue;
            }
            let file = it.name.split('#').next().unwrap_or("").split('/').last().unwrap_or("").to_string();
            self.err("CONTEXT_NOT_FOUND", "RG-7b", format!("{}: no provision of {} (declared in {}) above this region on any path that renders it", it.what, key_name(&it.name), file));
        }
        // MO-8l: what escapes the root of a component a generated draft's fn is given (MO-11s) — advice, since where the fn
        // renders it (`renders(…)`, `nests(… under …)`) is what the draft leaves undecided
        for (fail, line, what, x, g) in self.tree.take_escapes() {
            self.line = line;
            let q = "where does it render the components it is given? `renders(…)`, or `nests(<field> under <parent>)`";
            if fail {
                let suffix = if x == "Error" || x.contains('#') { String::new() } else { format!(": {}", x) };
                self.report.draft_advice(Span::NONE, self.line, "UNHANDLED_FAILURE", "R-f-5", format!("a reader of {what} can fail with {x} and no catch or errored boundary above it discharges {x} — show it where it is read: `errored fallback(e{suffix}) {{ … }} {{ … }}` around the reader (or `await … catch (e) => …` at the await, to make the rejection an answer)"), &g, q);
            } else if x == FIRST && !self.opts.spa { continue; }
            else if (x == HOLD || x == FIRST) && self.opts.spa {
                self.report.draft_advice(Span::NONE, self.line, "ASYNC_OUTSIDE_LOADING_BOUNDARY", "CN-3d", format!("{what} can have no value yet, and no `loading` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under `loading fallback {{ … }} {{ … }}`, or give the await a first paint (`await f() -> v`). Later answers are transitions and need no region"), &g, q);
            } else if x == HOLD {
                self.report.draft_advice(Span::NONE, self.line, "CLIENT_QUESTION_UNHELD", "SV-7b", format!("{what} awaits `client` JS, and no `loading` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under `loading fallback {{ … }} {{ … }}`, or give the await a first paint (`await f() -> v`)"), &g, q);
            } else {
                let file = x.split('#').next().unwrap_or("").split('/').last().unwrap_or("").to_string();
                self.report.draft_advice(Span::NONE, self.line, "CONTEXT_NOT_FOUND", "RG-7b", format!("{what}: no provision of {} (declared in {file}) above this region on any path that renders it", key_name(&x)), &g, q);
            }
        }
        self.keep_safe();
        for (name, line, f) in act_f {
            if !f.cls.is_empty() {
                self.line = line;
                self.err(
                    "UNCAUGHT_ACTION_FAILURE",
                    "R-f-6",
                    format!(
                        "action {} can fail with {} and does not catch it: a handler cannot (it does not await the action) — `try {{ … }} catch (e) {{ … }}` in the body, or declare `rejects(…)` after its parameters to hand the failure to the caller's promise",
                        name,
                        f.cls.iter().cloned().collect::<Vec<_>>().join(", ")
                    ),
                );
            }
        }
    }
    /// What escapes a component's root (or the program's), refusing the actions found on the way whose failure nothing
    /// catches.
    fn escapes(&mut self, c: Option<RId>) -> Esc {
        let cx = Applied { regions: &self.regions, apps: self.walk.apps(), needs: self.calls.needed(), views: &self.views };
        let out = self.tree.esc(&cx, c);
        for (line, msg) in self.tree.take_uncaught() {
            self.line = line;
            self.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", msg);
        }
        out
    }
    /// MO-3: the summary an importing module checks a component against.
    pub(super) fn comp_sig(&mut self, g: RId) -> CompSig {
        let mut fields = self.tree.fields(g);
        fields.extend(self.contracts[g].renders.keys().cloned());
        let mut props = IndexMap::new();
        for f in fields {
            let es = self.tree.pf(&self.regions, g, &f);
            let mut df = Catch::All;
            let mut dp = Catch::All;
            let mut da: Option<Catch> = None;
            let (mut an, mut clicked) = (String::new(), true);
            let mut rendered = false;
            for e in &es {
                if let Some(Term { name: tname, clicked: c, .. }) = &e.term {
                    clicked &= c;
                    let a = along(&e.chain, true);
                    da = Some(match da {
                        None => a,
                        Some(d) => meet(d, &a),
                    });
                    an = tname.clone();
                } else {
                    rendered = true;
                    df = meet(df, &along(&e.chain, true));
                    dp = meet(dp, &along(&e.chain, false));
                }
            }
            let renders = self.contracts[g].carries.contains(&f);
            let takes = self.contracts[g].held.iter().filter_map(|(p, h, c)| p.strip_prefix(&format!("{f}.")).map(|r| (r.to_string(), *h, c.clone()))).collect();
            let view = self.contracts[g].renders.get(&f).copied();
            props.insert(f.clone(), PropSig { sync_result: self.runs.shows_result(g, &f), view, f: df, p: dp, rendered, action: da.map(|d| (d, an, clicked)), component: false, renders, takes });
        }
        let e = self.escapes(Some(g));
        let file = self.opts.file.clone().unwrap_or_else(|| "main.rx".into()).split('/').last().unwrap_or("").to_string();
        let shape = match self.syms.component(g) {
            Some(cs) => self.shape(cs),
            None => Shape::default(),
        };
        let requires: IndexSet<String> = e.reqs.iter().map(|r| r.name.clone()).collect();
        let mut readers: IndexMap<String, String> = IndexMap::new();
        for r in &e.reqs { readers.entry(r.name.clone()).or_insert_with(|| format!("{} at {file}:{}", r.what, r.line)); }
        let mut stored: IndexMap<String, Vec<String>> = IndexMap::new();
        if let Some(st) = self.kept.retained(g) {
            for (f, ts) in st {
                // an exported component's outside is its module
                let mut v: Vec<String> = ts.iter().map(|t| if t.starts_with("d:") { "module".to_string() } else { t[2..].to_string() }).collect::<IndexSet<_>>().into_iter().collect();
                v.sort();
                stored.insert(f.clone(), v);
            }
        }
        let mut provided_actions = vec![];
        let mut provided_io = vec![];
        for p in self.walk.provisions().iter().filter(|p| !p.dflt && self.reg(p.env) == g) {
            let value = self.value(p.e, p.env);
            for (effect, paths) in [(Effect::Action, &mut provided_actions), (Effect::Io, &mut provided_io)] {
                for mut path in value.paths(effect) {
                    path.insert(0, p.key.clone());
                    paths.push(path);
                }
            }
        }
        let mut provided_awaits: Vec<Vec<String>> = vec![];
        for p in self.walk.provisions().iter().filter(|p| !p.dflt && self.reg(p.env) == g) {
            for mut path in self.value_of(p.e, p.env).await_paths() {
                path.insert(0, p.key.clone());
                if !provided_awaits.contains(&path) { provided_awaits.push(path); }
            }
        }
        let (nowait, awaited, forwards, pends) = self.runs.component(g);
        for p in awaited { if !provided_awaits.contains(&p) { provided_awaits.push(p); } }
        let (changes, gives) = self.exported_crossings(g);
        CompSig { drafts: self.runs.drafts_of(g).to_vec(), changes, gives, borrows: self.borrows(Consumer::Component(g)), provided_actions, provided_io, provided_awaits, forwards, calls: self.calls.inputs(g), nowait, runs: self.open_runs(g), pends, drops: widest(self.drops.props(g)), made: false, outlet: self.views.has_outlet(g), own: e.fails.iter().map(|i| Own { cls: i.cls.clone(), what: i.what.clone(), at: Some(format!("{}:{}", file, i.line)) }).collect(), requires: requires.into_iter().collect(), readers, props, shape: Some(shape), stored, lends: self.kept.lent(g) }
    }
}
