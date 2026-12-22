//! W-1: a record can have commands called `push` and `reverse`. An
//! array also satisfies a type declaring those methods. Prove where
//! *every* alternative is a record, both here and at an import. Value
//! summaries are unions and cannot prove this (the array could be empty).

use super::*;

type Paths = BTreeSet<Vec<String>>;
const LIMIT: usize = 128;

fn under(key: &str, paths: Paths) -> Paths {
    paths.into_iter().filter(|p| p.len() < At::DEEPEST)
        .map(|mut p| { p.insert(0, key.into()); p }).collect()
}

fn select(paths: Paths, key: &str) -> Paths {
    paths.into_iter().filter_map(|mut p| {
        let first = p.first()?;
        if first != key && !(first == "*" && key.parse::<usize>().is_ok()) { return None; }
        p.remove(0);
        Some(p)
    }).collect()
}

// Host trust is local to the declaration. A declared JS command is
// evidence at its own receiver, never on another branch of a choice.
fn host(ty: &str, value: &Value, aliases: &Aliases) -> Paths {
    let mut out = Paths::new();
    if value.fields.is_empty() || ty_members(ty, true).len() != 1 { return out; }
    let Some(fields) = ty_fields(ty) else { return out };
    for (k, v) in &value.fields {
        let Some((_, t)) = fields.iter().find(|(name, _)| name == k) else { continue };
        if array_mutator(k) && v.effect == Some(Effect::Io) { out.insert(vec![]); }
        if !v.fields.is_empty() && !matches!(k.as_str(), "*" | At::ANSWER) {
            out.extend(under(k, host(&js_return_type(t, aliases), v, aliases)));
        }
    }
    out
}

pub(super) fn host_records(ty: Option<&str>, value: Option<&Value>, aliases: &Aliases, call: bool) -> Vec<Vec<String>> {
    let (Some(ty), Some(v)) = (ty, value) else { return vec![] };
    let paths = host(ty, v, aliases);
    if call { under(At::ANSWER, paths) } else { paths }.into_iter().collect()
}

impl Checker<'_> {
    pub(super) fn record_receiver(&self, e: &Expr, env: EId, path: &[String]) -> bool {
        let mut fuel = LIMIT;
        let mut ps = self.record_paths(e, env, &mut fuel);
        for p in path {
            if ps.is_empty() { return false; }
            ps = select(ps, p);
        }
        ps.contains(&[][..])
    }
    pub(super) fn records(&self, s: SId) -> Vec<Vec<String>> {
        let mut fuel = LIMIT;
        self.name_records(s, &mut fuel).into_iter().collect()
    }
    fn name_records(&self, id: SId, fuel: &mut usize) -> Paths {
        let s = &self.syms[id];
        if !s.records.is_empty() { return s.records.iter().cloned().collect(); }
        if let Some((xs, scope)) = s.row_of.or(s.iter_of) {
            return select(self.record_paths(xs, scope, fuel), "*");
        }
        if let Some((e, scope)) = s.fn_tail { return under(At::ANSWER, self.record_paths(e, scope, fuel)); }
        let value = match s.kind {
            SymKind::Eq | SymKind::Value => s.val,
            SymKind::Source => self.initial_only(id),
            _ => None,
        };
        value.map_or_else(Paths::new, |(v, scope)| self.record_paths(v, scope, fuel))
    }
    fn record_paths(&self, e: &Expr, env: EId, fuel: &mut usize) -> Paths {
        if *fuel == 0 { return Paths::new(); }
        *fuel -= 1;
        let go = |x: &Expr, f: &mut usize| self.record_paths(x, env, f);
        match &e.k {
            ExprKind::Rec(fields) => {
                let mut out = Paths::from([vec![]]);
                let mut seen = HashSet::new();
                for field in fields.iter().rev() {
                    // A later spread or computed key may override any earlier field.
                    let Field::Kv { key, v, computed: None } = field else { break };
                    if *fuel == 0 || out.len() >= LIMIT { break; }
                    if !matches!(key.as_str(), "*" | At::ANSWER) && seen.insert(key) {
                        out.extend(under(key, go(v, fuel)).into_iter().take(LIMIT - out.len()));
                    }
                }
                out
            }
            ExprKind::Arr(xs) => {
                let item = |x: &Expr, f: &mut usize| match &x.k {
                    ExprKind::Spread(list) => select(go(list, f), "*"),
                    _ => go(x, f),
                };
                let Some((first, rest)) = xs.split_first() else { return Paths::new() };
                let mut paths = item(first, fuel);
                for x in rest {
                    if paths.is_empty() { break; }
                    let other = item(x, fuel);
                    paths.retain(|p| other.contains(p));
                }
                under("*", paths)
            }
            ExprKind::If { t, f, .. } => go(t, fuel).intersection(&go(f, fuel)).cloned().collect(),
            ExprKind::Id(n) => self.lookup(env, n).map_or_else(Paths::new, |id| self.name_records(id, fuel)),
            ExprKind::Member { o, p, .. } => select(go(o, fuel), p),
            ExprKind::Index { o, i, .. } => select(go(o, fuel), &lit_key(i).unwrap_or_else(|| "*".into())),
            ExprKind::Fn { body, stmts: None, .. } => under(At::ANSWER, self.record_paths(body, self.walk.own_env(body, env), fuel)),
            ExprKind::Call { f, .. } => {
                if let Some((o, m)) = uses::method(f) {
                    if matches!(m, "filter" | "slice" | "toSorted" | "toReversed") {
                        return under("*", select(go(o, fuel), "*"));
                    }
                }
                select(go(f, fuel), At::ANSWER)
            }
            _ => Paths::new(),
        }
    }
}
