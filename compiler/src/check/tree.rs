//! Failures and contexts over the static application tree (R-f-5, R-f-6, RG-7b): which of a reader's failures and needs
//! nothing above it discharges, on the paths that render it. `summary.rs` builds the tree and reports what escapes it.

use super::*;
use crate::places::CALLED;

/// The tree itself: each prop's reads, and what each reader and argument can fail with and needs.
#[derive(Default)]
pub(super) struct Tree<'a> {
    // Keep the read sites in source order within each component. Following
    // a prop through another component borrows the same list recursively.
    occ: HashMap<RId, Rc<Vec<Occ>>>,
    r_memo: HashMap<RId, Vec<Vec<Step>>>,
    r_busy: HashSet<RId>,
    pf_memo: HashMap<(RId, String), Vec<PFEntry>>,
    pf_busy: HashSet<(RId, String)>,
    esc_memo: HashMap<Option<RId>, Esc>,
    esc_busy: HashSet<Option<RId>>,
    reader_f: Vec<(RId, &'a Expr, i64, Fails)>,
    arg_r: Vec<(usize, String, &'static str)>,
    /// with whether it is shown around its application (R-f-6)
    arg_f: Vec<(usize, String, Fails, bool)>,
    /// MO-8l: what escapes such a root: (a failure?, line, what, class or requirement, specifier)
    escapes: Vec<(bool, i64, String, String, String)>,
    /// R-f-6: the actions found on the way whose failure nothing catches: the line, the message
    uncaught: Vec<(i64, String)>,
}
/// What the tree is asked over: the regions, the applications, what is needed in each, and the undecided roots.
pub(super) struct Applied<'t, 'a> {
    pub(super) regions: &'t Regions,
    pub(super) apps: &'t [AppRec<'a>],
    pub(super) needs: &'t [UseRec],
    pub(super) views: &'t Views<'a>,
}

impl<'a> Tree<'a> {
    pub(super) fn new(occ: Vec<Occ>, reader_f: Vec<(RId, &'a Expr, i64, Fails)>, arg_r: Vec<(usize, String, &'static str)>, arg_f: Vec<(usize, String, Fails, bool)>) -> Self {
        // Prop occurrences were extracted above. Only concrete failures
        // can still escape through a reader or argument.
        let mut tree = Tree { reader_f, arg_r, arg_f, ..Tree::default() };
        tree.reader_f.retain(|(_, _, _, f)| !f.cls.is_empty());
        tree.arg_f.retain(|(_, _, f, _)| !f.cls.is_empty());
        for o in occ { Rc::make_mut(tree.occ.entry(o.comp).or_default()).push(o); }
        tree
    }
    /// The fields of a component's props that something reads.
    pub(super) fn fields(&self, comp: RId) -> IndexSet<String> {
        self.occ.get(&comp).into_iter().flat_map(|v| v.iter()).map(|o| o.field.clone()).collect()
    }
    pub(super) fn take_escapes(&mut self) -> Vec<(bool, i64, String, String, String)> {
        std::mem::take(&mut self.escapes)
    }
    pub(super) fn take_uncaught(&mut self) -> Vec<(i64, String)> {
        std::mem::take(&mut self.uncaught)
    }
    /// The steps from a region up to its component's root (or the program's), through children's reads.
    fn routes(&mut self, regions: &Regions, r0: RId) -> Vec<Vec<Step>> {
        if let Some(m) = self.r_memo.get(&r0) {
            return m.clone();
        }
        if self.r_busy.contains(&r0) {
            return vec![];
        }
        self.r_busy.insert(r0);
        let mut local: Vec<Step> = vec![];
        let mut out: Vec<Vec<Step>> = vec![];
        let mut r = Some(r0);
        while let Some(ri) = r {
            let (catches, provides, kids, kids_field, root) = {
                let reg = &regions[ri];
                (reg.catches.clone(), reg.provides.clone(), reg.kids, reg.kids_field.clone(), reg.is_component_root || reg.parent.is_none())
            };
            if catches.is_some() || !provides.is_empty() {
                local.push(Step { f: catches, p: if provides.is_empty() { None } else { Some(Catch::Set(provides)) } });
            }
            if let Some((comp, site)) = kids {
                for p in self.pf(regions, comp, kids_field.as_deref().unwrap_or("children")) {
                    if p.term.is_none() {
                        for q in self.routes(regions, site) {
                            let mut c = local.clone();
                            c.extend(p.chain.iter().cloned());
                            c.extend(q);
                            out.push(c);
                        }
                    }
                }
                break;
            }
            if root {
                out = vec![local.clone()];
                break;
            }
            r = regions[ri].parent;
        }
        let out = dedupe_chains(out);
        self.r_busy.remove(&r0);
        self.r_memo.insert(r0, out.clone());
        out
    }
    fn via(&mut self, regions: &Regions, v: &Via) -> Vec<PFEntry> {
        match v {
            Via::Reader(region) => self.routes(regions, *region).into_iter().map(|q| PFEntry { chain: q, term: None }).collect(),
            Via::Arg { comp, field, site, shown } => {
                let mut out = vec![];
                for p in self.pf(regions, *comp, field) {
                    if let Some(t) = &p.term {
                        if !(t.clicked && *shown) { out.push(p); }
                    } else {
                        for q in self.routes(regions, *site) {
                            let mut c = p.chain.clone();
                            c.extend(q);
                            out.push(PFEntry { chain: c, term: None });
                        }
                    }
                }
                out
            }
            Via::Action(term) => vec![PFEntry { chain: vec![], term: Some(term.clone()) }],
            Via::Outlet { comp, site } => {
                let out = self.via(regions, &Via::Arg { comp: *comp, field: "children".into(), site: *site, shown: false });
                if out.is_empty() { self.via(regions, &Via::Reader(*site)) } else { out }
            }
        }
    }
    /// Where a component's prop field goes once read — up to its root, or out of an action.
    pub(super) fn pf(&mut self, regions: &Regions, g: RId, field: &str) -> Vec<PFEntry> {
        if let Some(sig) = &regions[g].sig {
            // a spread ("*") goes wherever any field goes
            let ss: Vec<_> = if field.ends_with(CALLED) { sig.props.get(field).into_iter().collect() } else if field == "*" { sig.props.iter().filter(|(k, _)| !k.starts_with('<') && !k.ends_with(CALLED)).map(|(_, v)| v).collect() } else { sig.props.get(field).or_else(|| sig.props.get("*")).into_iter().collect() };
            let mut out = vec![];
            for s in ss {
                out.push(PFEntry { chain: vec![Step { f: Some(s.f.clone()), p: Some(s.p.clone()) }], term: None });
                if let Some((af, an, clicked)) = &s.action {
                    out.push(PFEntry { chain: vec![Step { f: Some(af.clone()), p: None }], term: Some(Term { line: -1, name: an.clone(), clicked: *clicked }) });
                }
            }
            return out;
        }
        let Some(occ) = self.occ.get(&g).cloned() else { return vec![] };
        let k = (regions[g].id, field.to_string());
        if let Some(m) = self.pf_memo.get(&k) {
            return m.clone();
        }
        if self.pf_busy.contains(&k) {
            return vec![];
        }
        self.pf_busy.insert(k.clone());
        let mut out = vec![];
        for o in occ.iter() {
            if o.field == field || !field.ends_with(CALLED) && !o.field.ends_with(CALLED) && !field.starts_with('<') && (field == "*" && !o.field.starts_with('<') || o.field == "*" && !o.excluded.iter().any(|k| k == field)) {
                for v in self.via(regions, &o.via) {
                    let mut c = o.pre.clone();
                    c.extend(v.chain);
                    out.push(PFEntry { chain: c, term: v.term });
                }
            }
        }
        let res = dedupe_entries(out);
        self.pf_busy.remove(&k);
        self.pf_memo.insert(k, res.clone());
        res
    }
    /// What escapes each component's root (and the program's): failures and provisions.
    pub(super) fn esc(&mut self, cx: &Applied, c: Option<RId>) -> Esc {
        if let Some(ci) = c {
            if let Some(sig) = &cx.regions[ci].sig {
                return Esc {
                    fails: sig.own.iter().map(|o| Item { cls: o.cls.clone(), line: -1, what: match &o.at { Some(at) => format!("{} at {}", o.what, at), None => o.what.clone() } }).collect(),
                    reqs: sig.requires.iter().map(|n| Req { name: n.clone(), line: -1, what: sig.readers.get(n).cloned().unwrap_or_else(|| if n == FIRST { "a reader waiting for its first value".into() } else if n == HOLD { "a reader of a client question".into() } else { format!("use {}", key_name(n)) }) }).collect(),
                };
            }
        }
        if let Some(m) = self.esc_memo.get(&c) {
            return m.clone();
        }
        if self.esc_busy.contains(&c) {
            return Esc::default();
        }
        self.esc_busy.insert(c);
        let mut res = Esc::default();
        let mut seen: HashSet<String> = HashSet::new();
        let push_f = |res: &mut Esc, seen: &mut HashSet<String>, it: Item| {
            if seen.insert(format!("F{}@{}:{}", it.cls, it.line, it.what)) {
                res.fails.push(it);
            }
        };
        let push_r = |res: &mut Esc, seen: &mut HashSet<String>, it: Req| {
            if seen.insert(format!("R{}@{}:{}", it.name, it.line, it.what)) {
                res.reqs.push(it);
            }
        };
        let comp_of = |r: RId| cx.regions[r].component;
        let reader_f: Vec<(RId, &'a Expr, i64, IndexSet<String>)> = self.reader_f.iter().map(|(r, e, l, f)| (*r, *e, *l, f.cls.clone())).collect();
        for (region, e, line, cls) in reader_f {
            if comp_of(region) != c {
                continue;
            }
            for cl in cls {
                if self.routes(cx.regions, region).iter().any(|q| esc_f(q, &cl)) {
                    push_f(&mut res, &mut seen, Item { cls: cl, line, what: show(e) });
                }
            }
        }
        for u in cx.needs {
            if comp_of(u.region) != c {
                continue;
            }
            if self.routes(cx.regions, u.region).iter().any(|q| esc_p(q, &u.name)) {
                let what = if u.name == HOLD || u.name == FIRST { format!("a reader of {}", u.display) } else { format!("use {}", u.display) };
                push_r(&mut res, &mut seen, Req { name: u.name.clone(), line: u.line, what });
            }
        }
        for (ai, field, need) in self.arg_r.clone() {
            let &AppRec { comp: acomp, site: asite, line: aline, tag: ref atag, .. } = &cx.apps[ai];
            if comp_of(asite) != c {
                continue;
            }
            for p in self.pf(cx.regions, acomp, &field) {
                if p.term.is_none()
                    && self.routes(cx.regions, asite).iter().any(|q| {
                        let mut ch = p.chain.clone();
                        ch.extend(q.iter().cloned());
                        esc_p(&ch, HOLD)
                    })
                {
                    push_r(&mut res, &mut seen, Req { name: need.into(), line: aline, what: format!("<{} {}>, read in {},", atag, arg_show(&field), atag) });
                    break;
                }
            }
        }
        for &AppRec { comp: acomp, site: asite, line: aline, tag: ref atag, .. } in cx.apps {
            if comp_of(asite) != c {
                continue;
            }
            let e = self.esc(cx, Some(acomp));
            // MO-8l: a component a generated draft's fn is given is under a root of its own only because the draft does
            // not say where it renders it: what escapes there is advice (`resolve_tree`)
            let draft = if c.is_none() { cx.views.draft_at(asite).cloned() } else { None };
            for it in e.fails {
                if self.routes(cx.regions, asite).iter().any(|q| esc_f(q, &it.cls)) {
                    let line = if it.line < 0 { aline } else { it.line };
                    let what = format!("{} (in <{}>)", it.what, atag);
                    match &draft {
                        Some(g) => self.escapes.push((true, line, what, it.cls, g.clone())),
                        None => push_f(&mut res, &mut seen, Item { cls: it.cls, line, what }),
                    }
                }
            }
            for it in e.reqs {
                if self.routes(cx.regions, asite).iter().any(|q| esc_p(q, &it.name)) {
                    let line = if it.line < 0 { aline } else { it.line };
                    let what = format!("{} (in <{}>)", it.what, atag);
                    match &draft {
                        Some(g) => self.escapes.push((false, line, what, it.name, g.clone())),
                        None => push_r(&mut res, &mut seen, Req { name: it.name, line, what }),
                    }
                }
            }
        }
        for (ai, field, f, shown) in self.arg_f.clone() {
            let &AppRec { comp: acomp, site: asite, line: aline, tag: ref atag, .. } = &cx.apps[ai];
            if comp_of(asite) != c {
                continue;
            }
            for cl in &f.cls {
                // (2026-12-21) every action that lets it out, in one message
                let mut actions: Vec<String> = vec![];
                for p in self.pf(cx.regions, acomp, &field) {
                    if let Some(Term { name: tname, clicked, .. }) = &p.term {
                        if esc_f(&p.chain, cl) && !(*clicked && shown) && !actions.contains(tname) { actions.push(tname.clone()); }
                        continue;
                    }
                    if self.routes(cx.regions, asite).iter().any(|q| {
                        let mut ch = p.chain.clone();
                        ch.extend(q.iter().cloned());
                        esc_f(&ch, cl)
                    }) {
                        push_f(&mut res, &mut seen, Item { cls: cl.clone(), line: aline, what: format!("<{} {}>", atag, arg_show(&field)) });
                        break;
                    }
                }
                if !actions.is_empty() { self.uncaught.push((aline, if field.ends_with(CALLED) { uncaught_call(&actions, atag, &field, cl, aline) } else { uncaught_prop(&actions, atag, &field, cl, aline) })); }
            }
        }
        self.esc_busy.remove(&c);
        self.esc_memo.insert(c, res.clone());
        res
    }
}

#[derive(Clone)]
pub(super) enum Via {
    Reader(RId),
    Arg { comp: RId, field: String, site: RId, shown: bool },
    Action(Term),
    /// MO-11p: an applied outlet component places what nests here where it places its children; unknown → its site
    Outlet { comp: RId, site: RId },
}
#[derive(Clone)]
pub(super) struct Occ {
    pub(super) excluded: Vec<String>,
    pub(super) comp: RId,
    pub(super) field: String,
    pub(super) pre: Vec<Step>,
    pub(super) via: Via,
}
#[derive(Clone)]
pub(crate) struct Step {
    pub(crate) f: Option<Catch>,
    pub(crate) p: Option<Catch>,
}
/// Out of an action. `clicked`: read as a click runs it, where the caller may show the value (R-f-6, 2026-12-22).
#[derive(Clone)]
pub(super) struct Term {
    pub(super) line: i64,
    pub(super) name: String,
    pub(super) clicked: bool,
}
#[derive(Clone)]
pub(super) struct PFEntry {
    pub(crate) chain: Vec<Step>,
    pub(super) term: Option<Term>,
}
#[derive(Clone)]
pub(crate) struct Item {
    pub(crate) cls: String,
    pub(crate) line: i64,
    pub(crate) what: String,
}
#[derive(Clone)]
pub(super) struct Req {
    pub(crate) name: String,
    pub(crate) line: i64,
    pub(crate) what: String,
}
#[derive(Clone, Default)]
pub(crate) struct Esc {
    pub(crate) fails: Vec<Item>,
    pub(crate) reqs: Vec<Req>,
}
fn ck(c: &Option<Catch>) -> String {
    match c {
        None => "-".into(),
        Some(Catch::All) => "*".into(),
        Some(Catch::Set(s)) => {
            let mut v: Vec<&String> = s.iter().collect();
            v.sort();
            v.into_iter().cloned().collect::<Vec<_>>().join("|")
        }
    }
}
fn chain_key(c: &[Step]) -> String {
    c.iter().map(|x| format!("{}~{}", ck(&x.f), ck(&x.p))).collect::<Vec<_>>().join("/")
}
fn dedupe_chains(xs: Vec<Vec<Step>>) -> Vec<Vec<Step>> {
    let mut seen = HashSet::new();
    xs.into_iter().filter(|x| seen.insert(chain_key(x))).collect()
}
fn dedupe_entries(xs: Vec<PFEntry>) -> Vec<PFEntry> {
    let mut seen = HashSet::new();
    xs.into_iter()
        .filter(|x| {
            let term = match &x.term {
                None => "null".to_string(),
                Some(Term { line, name, clicked }) => format!("{{\"line\":{line},\"name\":{},\"clicked\":{clicked}}}", js_string(name)),
            };
            seen.insert(chain_key(&x.chain) + &term)
        })
        .collect()
}
fn esc_f(chain: &[Step], cls: &str) -> bool {
    !chain.iter().any(|s| s.f.as_ref().is_some_and(|f| f.caught(cls)))
}
fn esc_p(chain: &[Step], name: &str) -> bool {
    let name = if name == FIRST { HOLD } else { name };
    !chain.iter().any(|s| match &s.p {
        Some(Catch::All) => true,
        Some(Catch::Set(p)) => p.contains(name),
        None => false,
    })
}
pub(crate) fn meet(a: Catch, b: &Catch) -> Catch {
    match (a, b) {
        (Catch::All, b) => b.clone(),
        (a, Catch::All) => a,
        (Catch::Set(a), Catch::Set(b)) => Catch::Set(a.into_iter().filter(|x| b.contains(x)).collect()),
    }
}
pub(crate) fn along(chain: &[Step], f: bool) -> Catch {
    let mut out = IndexSet::new();
    for st in chain {
        let c = if f { &st.f } else { &st.p };
        match c {
            Some(Catch::All) => return Catch::All,
            Some(Catch::Set(s)) => out.extend(s.iter().cloned()),
            None => {}
        }
    }
    Catch::Set(out)
}
/// The calls by name in a server fn's body (`callsIn`: every value, a target's path included).
pub(crate) fn calls_in(n: Node, out: &mut Vec<String>) {
    if let Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) = n {
        if let ExprKind::Id(name) = &f.k {
            out.push(name.clone());
        }
    }
    for c in children(n, true) {
        calls_in(c, out);
    }
}
/// RG-7e: a context's written rows — the row words before its type.
pub(crate) fn contract_of(ty: Option<&str>) -> (IndexSet<String>, IndexSet<String>) {
    let mut rows = IndexSet::new();
    let mut fails = IndexSet::new();
    if let Some(m) = ty.and_then(|t| ROW_WORDS.find(t)) {
        for w in split_rows(js_trim(m.as_str())) {
            if let Some(inner) = w.strip_prefix("fails(") {
                let inner = &inner[..inner.len().saturating_sub(1)];
                for x in inner.split('|').map(js_trim).filter(|x| !x.is_empty()) {
                    fails.insert(x.to_string());
                }
            } else {
                rows.insert(w);
            }
        }
    }
    (rows, fails)
}

/// R-f-6 (2026-12-23): the same of a function an action awaits.
fn uncaught_call(actions: &[String], tag: &str, field: &str, cl: &str, line: i64) -> String {
    let names = match actions {
        [one] => format!("action {one}"),
        [init @ .., last] => format!("actions {} and {last}", init.join(", ")),
        [] => unreachable!(),
    };
    let (awaits, does) = if actions.len() == 1 { ("awaits", "does") } else { ("await", "do") };
    format!("{names} in <{tag}> {awaits} props.{}(…) and {does} not catch it, and the function given here can fail with {cl} (line {line}): nobody would see the failure (R-f-6). Give an action that catches what it awaits, or put the `await` in <{tag}> inside a `try`", &field[..field.len() - 2])
}
/// R-f-6: actions of `<tag>` that read `props.field` and let its failure out. A boundary above the application guards what
/// the component shows, not what its actions read: an action can run after the value has failed (one resumed after an
/// `await`), and a source seeded from the prop is made at its first read, which can be that action's.
fn uncaught_prop(actions: &[String], tag: &str, field: &str, cl: &str, line: i64) -> String {
    let names = match actions {
        [one] => format!("action {one}"),
        [init @ .., last] => format!("actions {} and {last}", init.join(", ")),
        [] => unreachable!(),
    };
    let (reads, does) = if actions.len() == 1 { ("reads", "does") } else { ("read", "do") };
    format!("{names} in <{tag}> {reads} props.{field}, which can fail with {cl} here (line {line}), and {does} not catch it — a boundary above guards what <{tag}> shows, not what an action reads: an action can run after the value has failed, and a source seeded from props.{field} is made at its first read (R-f-6). Read props.{field}, and what is seeded or computed from it, inside each action's `try`. A click may read it too, before the action's first `await`, where only clicks, keys, typing or a submit start the action and what always shows around them reads the value, as a `key` taken from it does")
}

