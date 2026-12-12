//! Optional capture during the normal lexical walk. Keep checker IDs until
//! inference finishes, then detach facts and UTF-16 sites from the arena.
use super::*;
use serde_json::{json, Value as Json};

#[derive(Default)]
pub(super) struct Sites<'a> {
    names: IndexMap<SId, Vec<Span>>,
    pub(super) members: Vec<(&'a Expr, EId)>,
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

impl<'a> Checker<'a> {
    pub(crate) fn capture_sites(&mut self) {
        self.sites = Some(Sites::default());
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

    pub(crate) fn editor_facts(&mut self, src: &str) -> (Vec<Json>, Vec<Json>) {
        let sites = self.sites.take().unwrap();
        let offsets = crate::serve::utf16_index(src);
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
            let local = self.regions[s.region].depth > 0;
            symbols.push(json!({
                "name": name, "line": s.line, "kind": s.kind.as_str(), "sites": locations,
                "imported": self.import_syms.contains(&id), "io": s.io, "question": s.question,
                "owned": value.has_owned() || (local && matches!(s.kind, SymKind::Source | SymKind::Action)),
                "effect": value.effect, "instantiates": s.instantiating || value.instantiates,
                "pending": pending || value.pending, "fails": fails.into_iter().collect::<Vec<_>>(), "rejects": s.rejects.iter().flatten().collect::<Vec<_>>(),
                "requires": contexts(&needs), "provides": contexts(&s.gives),
                "actions": value.paths(Effect::Action), "renders": value.has_renders() || s.renders,
            }));
        }
        for (e, env) in sites.members {
            let ExprKind::Member { p, .. } = &e.k else {
                continue;
            };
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
        let fixes = sites.handlers.into_iter().filter_map(|(line, code, attr, span)| {
            // Only an entire event attribute expression, never one arm of a
            // conditional or a ref callback. Use the original spelling verbatim.
            let before = src[..span.start as usize].trim_end().strip_suffix('{')?.trim_end().strip_suffix('=')?.trim_end();
            if !attr.starts_with("on") || !before.ends_with(&attr) || !src[span.end as usize..].trim_start().starts_with('}') { return None; }
            Some(json!({ "line": line, "code": code, "start": offsets[span.start as usize],
                "end": offsets[span.end as usize], "title": format!("Call inside the {attr} handler"),
                "text": format!("() => {{ {} }}", span.text(src)) }))
        }).collect();
        (symbols, fixes)
    }
}
