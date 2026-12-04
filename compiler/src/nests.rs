//! Round D2 (2026-12-02): what a component a declared JS factory with no `nests(…)` is given in a tree of records needs
//! said — the row to paste that nests a record's list in its component (09 MO-11i, MO-8y), which UNHANDLED_FAILURE prints
//! where such a component's failure escapes past the boundary of the record around it. `ref/src/check.ts` `nestsFix`,
//! `nestsHint`.
//!
//! A child of `check` (it reads the checker's own tables); nothing else of the crate names it.
use super::*;

impl<'a> Checker<'a> {
    /// Round D2 (2026-12-02): for a declared JS fn `f` with no `nests(…)` given a tree of records (a record with a component
    /// field and a list field), the row that nests the list in the component (MO-11i) — `extend fn f nests(kids in inside)`
    /// in the project's file of its package, the word at the end of that file's `extend` row, or on a local module's row —
    /// and the components in such a list. Said as a question: whether the library renders it there is the library's.
    /// (ref/src/check.ts `nestsFix`.)
    pub(super) fn nests_fix(&self, f: &str, args: &[Expr], env: EId) -> Option<(String, Vec<String>)> {
        let s = self.lookup(env, f)?;
        let (name, _, from) = self.syms[s].import_as.clone()?;
        fn pair(c: &Checker, e: &Expr, env: EId) -> Option<(String, String)> {
            match &e.k {
                ExprKind::Rec(fs) => {
                    let comp = fs.iter().find_map(|x| matches!(x, Field::Kv { v, .. } if matches!(&v.k, ExprKind::Id(n) if c.lookup(env, n).is_some_and(|s| c.syms[s].kind == SymKind::Comp))).then(|| if let Field::Kv { key, .. } = x { key.clone() } else { unreachable!() }));
                    let list = fs.iter().find_map(|x| matches!(x, Field::Kv { v, .. } if matches!(v.k, ExprKind::Arr(_))).then(|| if let Field::Kv { key, .. } = x { key.clone() } else { unreachable!() }));
                    if let (Some(comp), Some(list)) = (comp, list) { return Some((list, comp)); }
                    fs.iter().find_map(|x| match x { Field::Kv { v, .. } | Field::Spread(v) => pair(c, v, env) })
                }
                ExprKind::Arr(items) | ExprKind::Call { args: items, .. } => items.iter().find_map(|x| pair(c, x, env)),
                ExprKind::Spread(x) => pair(c, x, env),
                _ => None,
            }
        }
        let (kids, inside) = args.iter().find_map(|a| pair(self, a, env))?;
        // (the components in a record's `kids` list: those a record around them would nest — not the outermost)
        fn under(c: &Checker, e: &Expr, env: EId, kids: &str, out: &mut Vec<String>) {
            match &e.k {
                ExprKind::Rec(fs) => fs.iter().for_each(|x| match x { Field::Kv { key, v } if key == kids => c.comps_given(v, env, out), Field::Kv { v, .. } | Field::Spread(v) => under(c, v, env, kids, out) }),
                ExprKind::Arr(items) | ExprKind::Call { args: items, .. } => items.iter().for_each(|x| under(c, x, env, kids, out)),
                ExprKind::Spread(x) => under(c, x, env, kids, out),
                _ => {}
            }
        }
        let mut comps = vec![];
        args.iter().for_each(|a| under(self, a, env, &kids, &mut comps));
        let words = format!("nests({kids} in {inside})");
        let fix = match &self.syms[s].extended {
            // (MO-8y: an export has one `extend` row — the word goes at its end, the row printed merged)
            Some(g) if self.syms[s].extend_row.is_some() => format!("replace its `extend` row in rx-types/{g}.d.rx with `{}` (an export has one `extend` row, 09 MO-8y)", crate::hints::merge_extend(self.syms[s].extend_row.as_deref().unwrap_or_default(), &crate::hints::MergeAdd { tail: Some(words.clone()), ..Default::default() })),
            Some(g) => format!("`{words}` at the end of its `extend` row in rx-types/{g}.d.rx (`extend fn {name} … {words}`, MO-8y)"),
            None if from.starts_with('.') || from.starts_with('/') => format!("`{words}` on {name}'s row in {}", self.syms[s].declared_in.as_deref().and_then(|d| d.rsplit('/').next()).map(str::to_string).unwrap_or_else(|| format!("{from}'s declaration"))),
            None => format!("`extend fn {name} {words}` in rx-types/{from}.d.rx (MO-8y)"),
        };
        Some((fix, comps))
    }
    /// Round D2: what UNHANDLED_FAILURE adds where the reader is in a component of `unnested`: the boundary that would hold
    /// it may be in the record around it.
    pub(super) fn nests_hint(&self, what: &str) -> String {
        let Some((c, (f, line, fix))) = what.split_once("(in <").and_then(|(_, r)| r.split_once(">)")).and_then(|(c, _)| self.unnested.get(c).map(|u| (c, u))) else { return String::new() };
        format!(" — or, where the boundary is in a component around <{c}> in the records given to {f}(…) (line {line}): {f}'s row says nothing of where JavaScript renders them, so <{c}> is checked where what {f} answers is applied (MO-11f); if {f} renders each record's list among its component's children, say so: {fix}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::load_modules;

    /// Round D2 (2026-12-02): a component a declared JS factory with no `nests(…)` is given in a record's list fails where it
    /// renders: UNHANDLED_FAILURE also prints the row that nests the list in the record's component — the file a package's
    /// words go in, or the word on a local module's row — and with the row the layout's boundary holds it (ref/units.ts).
    #[test]
    fn a_failure_under_a_factory_with_no_nests_prints_the_row() {
        let src = |from: &str| format!("import {{ createRouter }} from \"{from}\"\nimport {{ load }} from \"./api.js\"\ncomponent Layout(props: {{ children?: View }}) {{\n  errored fallback(e) {{ <p>{{e.message}}</p> }} {{ <main>{{props.children}}</main> }}\n}}\ncomponent Page() {{\n  v = await load()\n  <p>{{v}}</p>\n}}\nR = createRouter({{ routes: [{{ component: Layout, children: [{{ component: Page }}] }}] }})\nexport default component App() {{\n  <R />\n}}\n");
        let run = |from: &str, decl: (&str, &str)| -> Vec<(String, String)> {
            let main = src(from);
            let read = |p: &str| match p {
                "/app/main.rx" => Some(main.clone()),
                "/app/api.d.rx" => Some("export pure fn load(): Promise<number>\n".to_string()),
                p if p == decl.0 => Some(decl.1.to_string()),
                _ => None,
            };
            check_modules(&load_modules("/app/main.rx", &read).unwrap(), false).diags.iter().map(|d| (d.code.clone(), d.msg.clone())).collect()
        };
        let row = "export fn createRouter(config: { routes: any[] }): Component";
        let local = run("./r.js", ("/app/r.d.rx", row));
        assert_eq!(local.iter().map(|d| d.0.as_str()).collect::<Vec<_>>(), ["UNHANDLED_FAILURE"]);
        assert!(local[0].1.ends_with("— or, where the boundary is in a component around <Page> in the records given to createRouter(…) (line 10): createRouter's row says nothing of where JavaScript renders them, so <Page> is checked where what createRouter answers is applied (MO-11f); if createRouter renders each record's list among its component's children, say so: `nests(children in component)` on createRouter's row in r.d.rx"), "{}", local[0].1);
        let pkg = run("kit", ("/app/rx-types/kit.d.rx", row));
        assert!(pkg[0].1.ends_with("say so: `extend fn createRouter nests(children in component)` in rx-types/kit.d.rx (MO-8y)"), "{}", pkg[0].1);
        // the row pasted: the layout's boundary holds the page
        assert_eq!(run("./r.js", ("/app/r.d.rx", &format!("{row} nests(children in component)"))), vec![]);
    }

}
