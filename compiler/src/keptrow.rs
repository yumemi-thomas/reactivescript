//! Round G (2026-12-04, re-check 17's F1 and the known limit it turned on): 02 W-1a, 06 ST-4a — a source written a row
//! of a keyed source by itself (`selected := t`), where the keyed source is written whole somewhere: the row it keeps is
//! the row as it was, so a selection or a detail panel does not follow an edit. `KEPT_ROW`, advice (99), with the edit
//! that keeps the key instead — printed only where it pastes whole. ref's `keptRow`.
//!
//! A child of `check` (it reads the checker's own tables); nothing else of the crate names it.
use super::*;

impl<'a> Checker<'a> {
    pub(super) fn kept_row(&mut self) {
        let src = self.opts.src;
        if src.is_empty() {
            return;
        }
        let nullish = |e: &Expr| matches!(&e.k, ExprKind::Lit(Lit::Null) | ExprKind::Lit(Lit::Undefined));
        for t in 0..self.syms.len() {
            let y = &self.syms[t];
            if y.kind != SymKind::Source || y.imported.is_some() {
                continue;
            }
            let Some((init, denv, Some(ty))) = y.made else { continue };
            if !nullish(init) {
                continue;
            }
            let Some(ws) = self.src_writes.get(&t).filter(|w| !w.is_empty()) else { continue };
            let non_null: Vec<&str> = ty.split('|').map(str::trim).filter(|x| *x != "null" && *x != "undefined").collect();
            if non_null.len() != 1 {
                continue;
            }
            let (mut k, mut ok): (Option<SId>, bool) = (None, true);
            let (mut rows, mut nulls): (Vec<(&Expr, i64)>, Vec<(&Expr, i64)>) = (vec![], vec![]);
            for &(wpath, e, wenv, line) in ws {
                if !wpath.is_empty() || matches!(e.k, ExprKind::Fn { .. }) {
                    ok = false;
                    break;
                }
                if nullish(e) {
                    nulls.push((e, line));
                    continue;
                }
                if !matches!(e.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }) {
                    ok = false;
                    break;
                }
                let os = self.origins(e, wenv, None, 0, true);
                // (an equation's row is the row of what it is computed from: `shown = tracks.filter(…)`, whose origins follow)
                let ss: Vec<Option<SId>> = os
                    .iter()
                    .filter(|o| !matches!(o.root, Root::Sym(r) if self.syms[r].kind == SymKind::Eq))
                    .map(|o| match o.root {
                        Root::Sym(r) if self.syms[r].kind == SymKind::Source && self.syms[r].row_key.is_some() => Some(r),
                        _ => None,
                    })
                    .collect();
                let shaped = os.iter().all(|o| o.at.is_empty() && !o.js && !o.own && !o.any && o.path.len() == 1);
                let r = match ss.first() {
                    Some(&Some(r)) if shaped && ss.iter().all(|x| *x == Some(r)) => r,
                    _ => {
                        ok = false;
                        break;
                    }
                };
                if k.is_some_and(|k| k != r) {
                    ok = false;
                    break;
                }
                k = Some(r);
                rows.push((e, line));
            }
            let Some(k) = k.filter(|_| ok && !rows.is_empty()) else { continue };
            // (round H: a path write of the keyed source leaves a kept row as it was too — `todos[i].text := …` makes the row a
            // new one where something else holds it — so the first write of either kind is the one named)
            let Some((whole, how)) = self.src_writes.get(&k).and_then(|ws| ws.iter().min_by_key(|w| w.3)).map(|w| (w.3, if w.0.is_empty() { "whole" } else { "along a path" })) else { continue };
            // (a row kept to be put back — what a whole write of the keyed source is given holds it, `todos := todos.map((x) =>
            // x.id == last.id ? last : x)` or through a local — is a copy on purpose. Round H, re-check 18's F3: a write that
            // reads only its key, `let id = selected.id; todos := todos.map(…)`, puts nothing back — it was taken for one,
            // and c02's detail panel went stale with no advice)
            let put_back = self.src_writes.get(&k).is_some_and(|ws| ws.iter().filter(|w| w.0.is_empty()).any(|w| self.origins(w.1, w.2, None, 0, true).iter().any(|o| matches!(o.root, Root::Sym(r) if r == t))));
            if put_back {
                continue;
            }
            let name = self.syms[t].name.clone();
            // the text to put in place of each, as written
            let written = |e: &Expr| -> Option<String> {
                if e.span.is_none() {
                    return None;
                }
                let (s0, s1) = (e.span.start as usize, e.span.end as usize);
                let a = src[..s0].rfind(name.as_str())?;
                let between = &src[a + name.len()..s0];
                (between.trim_start().starts_with(":=") && between.trim().len() == 2).then(|| src[a..s1].to_string())
            };
            if init.span.is_none() {
                continue;
            }
            let i0 = init.span.start as usize;
            let Some(ds) = src[..i0].rfind("source ").filter(|&d| !src[d..i0].contains('\n')) else { continue };
            let decl = &src[ds..init.span.end as usize];
            let fresh = |base: &str| -> String {
                let (mut n, mut i) = (base.to_string(), 2);
                while self.lookup(denv, &n).is_some() || word_at(src, &n) {
                    n = format!("{base}{i}");
                    i += 1;
                }
                n
            };
            let (id, x) = (fresh(&format!("{name}Id")), fresh("r"));
            let key = self.syms[k].row_key.clone().unwrap_or_default();
            let mut all: Vec<(&Expr, i64)> = rows.iter().chain(nulls.iter()).copied().collect();
            all.sort_by_key(|w| w.1);
            let mut edits = vec![];
            for (e, line) in &all {
                let Some(was) = written(e) else {
                    edits.clear();
                    break;
                };
                let now = if nullish(e) { self.src_of(e) } else { format!("{}.{key}", self.src_of(e)) };
                edits.push(format!("`{id} := {now}` in place of `{was}` (line {line})"));
            }
            if edits.len() != all.len() {
                continue;
            }
            let Some(first) = written(rows[0].0) else { continue };
            let (kn, dl) = (self.syms[k].name.clone(), self.syms[t].line);
            // (round H, re-check 18's F4: the source's own empty value — `undefined` where it begins so — and the empties its
            // type names: `?? null` in a `T | undefined` source's place made its reader's `cur == undefined` false, and TS18047)
            let empty = self.src_of(init);
            let empties = { let e: Vec<&str> = ty.split('|').map(str::trim).filter(|x| *x == "null" || *x == "undefined").collect(); if e.is_empty() { empty.clone() } else { e.join(" | ") } };
            self.set_line(rows[0].1);
            self.at = rows[0].0.span;
            self.advise("KEPT_ROW", "ST-4a", format!("`{first}` keeps the row of {kn} as it is when it is written (02 W-1a, 06 ST-4a): {kn} is written {how} (line {whole}), and a row that write changes is a new row — {name} keeps the old one, so what shows {name} does not follow the edit, and `{name} == …` is false of the changed row. Where {name} is to follow the row, keep its key: write `source {id}: {}[\"{key}\"] | {empties} := {empty}` and `{name} = {kn}.find(({x}) => {x}.{key} == {id}) ?? {empty}` in place of `{decl}` (line {dl}), and {}. Where {name} is a copy on purpose (a last value to put back), nothing is to change", non_null[0], edits.join(", ")));
        }
    }
}
