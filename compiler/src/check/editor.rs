//! Optional capture during the normal lexical walk. Keep checker IDs until
//! inference finishes, then detach facts and UTF-16 sites from the arena.
use super::*;
use serde_json::{json, Value as Json};

#[derive(Default)]
pub(super) struct Sites<'a> {
    names: IndexMap<SId, Vec<Span>>,
    pub(super) members: Vec<(&'a Expr, EId)>,
    pub(super) seeds: Vec<(i64, &'a str, Span, Option<Span>)>,
    pub(super) handlers: Vec<(i64, &'static str, String, Span)>,
}

fn locate(src: &str, span: Span, name: &str, offsets: &[u32]) -> Option<[u32; 2]> {
    let text = span.text(src);
    let ident = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let (i, _) = text.match_indices(name).find(|(i, _)| {
        !text[..*i].ends_with(ident) && !text[*i + name.len()..].starts_with(ident)
    })?;
    let start = span.start as usize + i;
    Some([offsets[start], offsets[start + name.len()]])
}

// W-6: an updater reads the current slot at the write. Don't move another
// read, a call or a closure there. Reusing the name keeps the original
// expression (including comments and grouping) intact under a fresh binding.
fn updater(s: &Stmt, src: &str) -> Option<String> {
    let StmtKind::Write { target, e } = &s.k else { return None };
    if target.is_ctx() || !target.path.is_empty() || e.span.is_none() { return None; }
    fn scalar(e: &Expr, name: &str) -> bool {
        match &e.k {
            ExprKind::Id(n) => n == name,
            ExprKind::Lit(_) => true,
            ExprKind::Un { e, .. } => scalar(e, name),
            ExprKind::Bin { l, r, .. } => scalar(l, name) && scalar(r, name),
            ExprKind::If { c, t, f } => scalar(c, name) && scalar(t, name) && scalar(f, name),
            _ => false,
        }
    }
    if !scalar(e, &target.name) { return None; }
    let head = src.get(s.span.start as usize..e.span.start as usize)?;
    let expr = src.get(e.span.start as usize..s.span.end as usize)?;
    Some(format!("{head}{} => {expr}", target.name))
}

impl<'a> Checker<'a> {
    pub(crate) fn capture_sites(&mut self) {
        self.sites = Some(Sites::default());
    }

    /// What was said of the module, refusals then advice; nothing is kept.
    pub(crate) fn said(&mut self) -> (Vec<Diagnostic>, Vec<Diagnostic>) {
        std::mem::take(&mut self.report).finish()
    }

    pub(super) fn note_site(&mut self, name: &str, span: Span, env: EId) {
        if let Some(id) = self.lookup(env, name) {
            self.sites
                .as_mut()
                .unwrap()
                .names
                .entry(id)
                .or_default()
                .push(span);
        }
    }

    pub(crate) fn editor_facts(&mut self, src: &str, program: &Program, diagnostics: &[Diagnostic]) -> (Vec<Json>, Vec<Json>) {
        let sites = self.sites.take().unwrap();
        let offsets = crate::text::utf16_index(src);
        let mut symbols = vec![];
        for (id, spans) in sites.names {
            let name = self.syms[id].name.clone();
            if name.starts_with("$$") || name.is_empty() {
                continue;
            }
            let locations: Vec<_> = spans
                .into_iter()
                .filter_map(|s| locate(src, s, &name, &offsets))
                .collect();
            if locations.is_empty() {
                continue;
            }
            let mut needs = self.syms[id].needs.clone();
            if let Some(r) = self.syms[id].comp_region {
                let component = self.regions[r]
                    .sig
                    .clone()
                    .unwrap_or_else(|| self.comp_sig(r));
                needs.extend(component.requires);
            }
            let pending = needs.iter().any(|n| n == HOLD) || self.sym_rows(id).contains("pending");
            let mut fails = self.sym_fails(id).cls;
            let contexts = |xs: &[String]| {
                xs.iter()
                    .filter(|n| *n != HOLD)
                    .map(|n| key_name(n))
                    .collect::<Vec<_>>()
            };
            let s = &self.syms[id];
            let value = match s.val {
                Some((v, scope)) if s.kind == SymKind::Eq => self.value(v, scope),
                _ => s.value.as_deref().cloned().unwrap_or_default(),
            };
            fails.extend(value.fails.iter().cloned());
            // The catch-all Error used if an arbitrary JS call is awaited
            // is not a promise contract on a constant or synchronous fn.
            let promise = s.kind != SymKind::Import || s.returns_promise || s.side == Some(Side::Client);
            let rejects = s.rejects.iter().flatten().filter(|k| promise || k.as_str() != "Error").collect::<Vec<_>>();
            let local = self.regions[s.region].depth > 0;
            symbols.push(json!({
                "name": name, "line": s.line, "kind": s.kind.as_str(), "sites": locations,
                "imported": self.syms.is_import(id), "io": s.io, "question": s.question,
                "owned": value.has_owned() || (local && matches!(s.kind, SymKind::Source | SymKind::Action)),
                "effect": value.effect, "instantiates": s.instantiating || value.instantiates,
                "pending": pending || value.pending, "fails": fails.into_iter().collect::<Vec<_>>(), "rejects": rejects,
                "requires": contexts(&needs), "provides": contexts(&s.gives),
                "actions": value.paths(Effect::Action), "renders": value.has_renders() || s.renders,
            }));
        }
        let mut fixes = vec![];
        let lost: HashSet<_> = diagnostics.iter().filter(|d| d.code == "LOST_UPDATE")
            .map(|d| (d.span.start, d.span.end)).collect();
        if !lost.is_empty() {
            program.visit(&mut |node| {
                if let Node::S(s) = node {
                    let Span { start, end } = s.span;
                    if lost.contains(&(start, end)) {
                        if let Some(text) = updater(s, src) {
                            fixes.push(json!({ "line": s.line, "code": "LOST_UPDATE", "start": offsets[start as usize],
                                "end": offsets[end as usize], "title": "Use a functional write", "text": text }));
                        }
                    }
                }
                true
            });
        }
        for (e, env) in sites.members {
            let ExprKind::Member { p, opt, .. } = &e.k else { continue };
            // TS2550 is reported by tsrs. Keep the whole parsed receiver
            // for the fix, including grouping, calls and newlines.
            if !opt && matches!(p.as_str(), "toSorted" | "toReversed") {
                let (left, end) = (e.span.start as usize, e.span.end as usize);
                if let Some(recv) = e.span.text(src).strip_suffix(p).and_then(|s| s.strip_suffix('.')) {
                    if !recv.contains("?.") && src[end..].trim_start().starts_with('(') {
                        let method = if p == "toSorted" { "sort" } else { "reverse" };
                        let text = format!("[...{recv}].{method}");
                        let title = if recv.len() < 80 && !recv.contains('\n') {
                            format!("Use `{text}` in place of `{recv}.{p}` for an ES2022 copy")
                        } else {
                            format!("Use `[...items].{method}` on the full expression for an ES2022 copy")
                        };
                        fixes.push(json!({ "source": "ts", "code": 2550, "line": e.span.line(src),
                            "start": offsets[end - p.len()], "end": offsets[end], "editStart": offsets[left],
                            "title": title, "text": text }));
                    }
                }
            }
            let v = self.value(e, env);
            if v.empty() {
                continue;
            }
            let Some(i) = e.span.text(src).rfind(p) else {
                continue;
            };
            let start = e.span.start as usize + i;
            symbols.push(json!({
                "name": p, "kind": "field", "sites": [[offsets[start], offsets[start + p.len()]]],
                "effect": v.effect, "owned": v.has_owned(), "pending": v.pending, "fails": v.fails,
                "instantiates": v.instantiates, "renders": v.has_renders()
            }));
        }
        fixes.extend(sites.handlers.into_iter().filter_map(|(line, code, attr, span)| {
            // Only an entire event attribute expression, never one arm of a
            // conditional or a ref callback. Use the original spelling verbatim.
            let before = src[..span.start as usize].trim_end().strip_suffix('{')?.trim_end().strip_suffix('=')?.trim_end();
            if !attr.starts_with("on") || !before.ends_with(&attr) || !src[span.end as usize..].trim_start().starts_with('}') { return None; }
            Some(json!({ "line": line, "code": code, "start": offsets[span.start as usize],
                "end": offsets[span.end as usize], "title": format!("Call inside the {attr} handler"),
                "text": format!("() => {{ {} }}", span.text(src)) }))
        }));
        for (line, name, init, live) in sites.seeds {
            if init.is_none() { continue; }
            let (start, end) = (offsets[init.start as usize], offsets[init.end as usize]);
            let value = init.text(src);
            // Do not turn an editable source into an equation. Require an
            // unambiguous local declaration, keeping its type, key and trivia.
            if let Some(d) = live {
                if let Some(head) = src.get(d.start as usize..init.start as usize).and_then(|s| s.strip_prefix("source ")) {
                    if let Some(lhs) = head.trim_end().strip_suffix(":=") {
                        let text = format!("{}={}{}", lhs.trim_start(), &head[head.trim_end().len()..], value);
                        fixes.push(json!({ "line": line, "code": "SNAPSHOT_INITIALIZER", "start": start, "end": end,
                            "editStart": offsets[d.start as usize], "title": format!("Keep {name} in sync with an equation"), "text": text }));
                    }
                }
            }
            fixes.push(json!({ "line": line, "code": "SNAPSHOT_INITIALIZER", "start": start, "end": end,
                "title": format!("Start {name} from a one-time snapshot"), "text": format!("peek({value})") }));
        }
        (symbols, fixes)
    }
}
