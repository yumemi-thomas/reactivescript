//! What a module's exports are to TypeScript: the types it declares, and those it passes on.

use super::*;

/// MO-11k. The type graph may be cyclic independently of the value graph.
/// Seed just the view contracts before checking value imports. A changed
/// contract invalidates the corresponding editor input, even on a type edge.
pub(crate) fn type_signatures(set: &ModuleSet) -> IndexMap<String, ModSig> {
    let mut sigs = set.signatures.clone();
    let mut consumers: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut queue = IndexSet::new();
    for file in &set.order {
        for d in &set.programs[file].decls {
            if matches!(d, Decl::TypeDecl { exported: true, .. } | Decl::Import { reexport: true, .. }) {
                queue.insert(file.as_str());
            }
            if let Decl::Import { resolved: Some(path), .. } = d {
                consumers.entry(path).or_default().push(file);
            }
        }
    }
    while let Some(file) = queue.shift_remove_index(0) {
        let decls = &set.programs[file].decls;
        let opts = Opts { sigs: &sigs, declarations: &set.declarations, generated: Some(&set.generated), drafts_advice: set.drafts_advice.as_deref(), file: None, spa: false, whole: false };
        let mut seeds = vec![];
        for d in decls {
            match d {
                Decl::TypeDecl { name, exported: true, .. } => seeds.push((name, type_views(name, decls, &opts))),
                Decl::Import { names, reexport: true, resolved, declared, .. } => {
                    for n in names { seeds.push((&n.alias, reexport_views(&opts, resolved.as_deref(), declared.as_deref(), &n.name))); }
                }
                _ => {}
            }
        }
        for (name, views) in seeds {
            if views == TypeViews::default() { continue; }
            let sig = sigs.entry(file.to_string()).or_insert_with(|| ModSig { file: file.to_string(), states: IndexMap::new(), links: vec![], types: IndexMap::new(), origins: IndexMap::new(), exports: IndexMap::new(), cut: false });
            let mut known = imported_views(Some(sig), name);
            if merge_views(&mut known, views) {
                sig.types.insert(name.clone(), known);
                if let Some(deps) = consumers.get(file) { queue.extend(deps.iter().copied()); }
            }
        }
    }
    // C-3, O-4b: the shape of each exported type, the modules read together (a type may reach itself through two of them)
    let opts = Opts { sigs: &set.signatures, declarations: &set.declarations, generated: Some(&set.generated), drafts_advice: set.drafts_advice.as_deref(), file: None, spa: false, whole: false };
    let scope = shapes::TypeScope::among(&set.programs, &opts);
    for file in &set.order {
        for d in &set.programs[file].decls {
            let names: Vec<&String> = match d {
                Decl::TypeDecl { name, exported: true, .. } => vec![name],
                Decl::Import { names, reexport: true, .. } => names.iter().map(|n| &n.alias).collect(),
                _ => continue,
            };
            for name in names {
                let Some(data) = scope.exported_by(file, name) else { continue };
                let sig = sigs.entry(file.to_string()).or_insert_with(|| ModSig { file: file.to_string(), states: IndexMap::new(), links: vec![], types: IndexMap::new(), origins: IndexMap::new(), exports: IndexMap::new(), cut: false });
                sig.types.entry(name.clone()).or_default().data = Some(data);
            }
        }
    }
    sigs
}
fn imported_views(sig: Option<&ModSig>, name: &str) -> TypeViews {
    if let Some(t) = sig.and_then(|s| s.types.get(name)) { return t.clone(); }
    match sig.and_then(|s| s.exports.get(name)) {
        Some(ExportSig::Type { views }) => views.clone(),
        _ => TypeViews::default(),
    }
}
fn merge_views(out: &mut TypeViews, incoming: TypeViews) -> bool {
    let mut changed = (!out.render && incoming.render) || (!out.plain && incoming.plain) || (!out.component && incoming.component);
    out.component |= incoming.component;
    out.render |= incoming.render;
    out.plain |= incoming.plain;
    for (name, slot) in incoming.slots {
        if let Some((_, old)) = out.slots.iter_mut().find(|p| p.0 == name) {
            changed |= (!old.plain && slot.plain) || (old.optional && !slot.optional);
            old.plain |= slot.plain;
            old.optional &= slot.optional;
        } else {
            out.slots.push((name, slot));
            changed = true;
        }
    }
    changed
}
pub(crate) fn reexport_views(opts: &Opts<'_>, path: Option<&str>, declared: Option<&str>, name: &str) -> TypeViews {
    if let Some(ds) = declared.and_then(|d| opts.declarations.get(d)) {
        return type_views_from(name, &[], opts, Some(ds));
    }
    imported_views(path.and_then(|p| opts.sigs.get(p)), name)
}
pub(crate) fn type_views(ty: &str, decls: &[Decl], opts: &Opts<'_>) -> TypeViews {
    type_views_from(ty, decls, opts, None)
}
fn type_views_from(ty: &str, decls: &[Decl], opts: &Opts<'_>, source: Option<&[JsDecl]>) -> TypeViews {
    // One declaration list and signature snapshot. A field suppresses nested
    // slots. Type arguments are interpreted separately by the shape reader.
    #[derive(Default)]
    struct Walk {
        active: HashSet<String>,
        cuts: usize,
        /// The type just visited only leads back to one being visited.
        loops: bool,
    }
    fn visit(text: &str, decls: &[Decl], opts: &Opts<'_>, js: Option<&[JsDecl]>, field: bool, walk: &mut Walk, memo: &mut FxHashMap<usize, TypeViews>) -> TypeViews {
        #[cfg(test)]
        super::tests::VIEWS.set(super::tests::VIEWS.get() + 1);
        let mut out = TypeViews::default();
        // RG-4e: a component where every member of the union is one; a member that only leads back here adds none
        let members = ty_members(text, true);
        let mut component = vec![false; members.len()];
        let mut looped = vec![0; members.len()];
        for (at, part) in members.iter().enumerate().flat_map(|(i, m)| split_top(m, "&").into_iter().map(move |p| (i, p))) {
            let t = ty_clean(&part);
            if matches!(t, "View" | "JSX.Element") { out.plain = true; continue; }
            if t == "Component" || t.starts_with("Component<") { component[at] = true; continue; }
            if ty_step(t, &TStep::Call).is_some_and(|v| matches!(ty_clean(&v), "View" | "JSX.Element")) {
                out.render = true;
                continue;
            }
            if let Some(body) = t.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
                if field { continue; }
                // Field mode stops at records. Its acyclic answers may still
                // reach a different enclosing alias in another record.
                let mut fields = FxHashMap::default();
                for entry in split_top(body, ",;\n") {
                    let Some((key, value)) = entry.split_once(':') else { continue };
                    let key = key.trim().strip_prefix("readonly ").unwrap_or(key.trim()).trim();
                    let name = key.trim_end_matches('?').trim_matches(['"', '\'']);
                    let v = visit(value, decls, opts, js, true, walk, &mut fields);
                    if v.component { out.slots.push((crate::signature::component_slot(name), RenderProp { optional: key.ends_with('?'), plain: false })); }
                    else if v.render { out.slots.push((name.to_string(), RenderProp { optional: key.ends_with('?'), plain: v.plain })); }
                }
                continue;
            }
            let head = t.split('<').next().unwrap_or("").trim();
            if head.is_empty() || !head.chars().all(|x| x.is_ascii_alphanumeric() || x == '_' || x == '$') { continue; }
            let mut local = head;
            let mut source = js;
            if js.is_none() {
                for d in decls {
                    let Decl::Import { names, resolved, declared, reexport: false, .. } = d else { continue };
                    let Some(n) = names.iter().find(|n| n.alias == head) else { continue };
                    local = &n.name;
                    if let Some(path) = resolved {
                        let v = imported_views(opts.sigs.get(path), &n.name);
                        component[at] |= v.component;
                        merge_views(&mut out, v);
                        local = "";
                    }
                    if let Some(path) = declared { source = opts.declarations.get(path).map(Vec::as_slice); }
                    break;
                }
            }
            if local.is_empty() { continue; }
            let def = if let Some(ds) = source {
                ds.iter().enumerate().find_map(|(i, d)| match d { JsDecl::Type { name, text, .. } if name == local => Some((i, text.as_str())), _ => None })
            } else {
                decls.iter().enumerate().find_map(|(i, d)| match d { Decl::TypeDecl { name, text, .. } if name == local => Some((i, text.as_str())), _ => None })
            };
            let Some((index, def)) = def else { continue };
            let Some(body) = def.strip_prefix("type").or_else(|| def.strip_prefix("interface")).and_then(|s| s.trim_start().strip_prefix(local)) else { continue };
            let mut body = body.trim_start();
            if body.starts_with('<') {
                let Some(end) = closes_at(body, 0) else { continue };
                body = body[end + 1..].trim_start();
            }
            // Preserve the text-based cycle guard even across JS declarations.
            // Neither a cut nor a foreign body can certify a local result.
            if !walk.active.insert(def.to_string()) { walk.cuts += 1; looped[at] += 1; continue; }
            let mark = walk.cuts;
            let cached = if source.is_none() { memo.get(&index) } else { walk.cuts += 1; None };
            walk.loops = false;
            let nested = match cached {
                Some(v) => v.clone(),
                None => {
                    let v = visit(body.strip_prefix('=').unwrap_or(body), decls, opts, source, field, walk, memo);
                    if mark == walk.cuts { memo.insert(index, v.clone()); }
                    v
                }
            };
            if walk.loops { looped[at] += 1; }
            walk.active.remove(def);
            component[at] |= nested.component;
            merge_views(&mut out, nested);
        }
        let own: Vec<bool> = members.iter().enumerate().filter(|(i, m)| component[*i] || looped[*i] < split_top(m, "&").len()).map(|(i, _)| component[i]).collect();
        out.component = !own.is_empty() && own.iter().all(|c| *c);
        walk.loops = !members.is_empty() && own.is_empty();
        out
    }
    visit(ty, decls, opts, source, false, &mut Walk::default(), &mut FxHashMap::default())
}
