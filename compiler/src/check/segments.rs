//! A path into a value (`rows`, `*`, `save`): what meets, holds or is under another.

use super::*;
use std::borrow::Cow;

/// AC-3a: the submit buttons of a form's markup (a `<button>` without `type`, or `type="submit"`), not through components.
/// 07 §4: a spread attribute (`{...e}`) passes every field: "*"
pub(crate) fn field_of(name: &str) -> String {
    if name == "..." { "*".into() } else { name.to_string() }
}
/// G7: a dropped prop (`drops`) names `field`: itself, `*` any prop (a key the checker cannot read), `on*` any handler
/// (props spread on an element)
fn drop_matches(d: &str, field: &str) -> bool {
    d == field || d == "*" || (d == "on*" && field != "ref" && is_handler(field))
}
/// G7: a dropped prop is a path of steps joined by `.` (`h.click`: the prop h's field click); a step is a name, `*` or `on*`,
/// and a pattern step may carry exceptions after `!` (`on*!onClick`: any handler but onClick, given after a spread).
pub(crate) fn seg_matches(seg: &str, key: &str) -> bool {
    let mut it = seg.split('!');
    let pat = it.next().unwrap_or("");
    drop_matches(pat, key) && !it.any(|x| x == key)
}
/// G7: a step once `given` (fields given after a spread, keys a destructuring names) override it: a name they hold is gone,
/// a pattern excepts the names it would match. A name the path text cannot hold (`.`, `!`, `*`) excepts nothing.
pub(crate) fn seg_without<'g>(seg: &str, given: impl IntoIterator<Item = &'g String>) -> Option<String> {
    let mut it = seg.split('!');
    let pat = it.next().unwrap_or("");
    let exc: Vec<&str> = it.collect();
    let all: Vec<&String> = given.into_iter().collect();
    if !pat.contains('*') { return (!all.iter().any(|g| g.as_str() == pat)).then(|| seg.to_string()); }
    let more: Vec<&str> = all.iter().map(|g| g.as_str()).filter(|g| !g.contains(['.', '!', '*']) && drop_matches(pat, g) && !exc.contains(g)).collect();
    if more.is_empty() { return Some(seg.to_string()); }
    let mut xs: Vec<&str> = exc.into_iter().chain(more).collect::<BTreeSet<_>>().into_iter().collect();
    xs.insert(0, pat);
    Some(xs.join("!"))
}
/// G7: a key as a step: a key the path text cannot hold is any key.
pub(crate) fn seg_key(k: &str) -> String {
    if k.is_empty() || k.contains(['.', '!', '*']) { "*".into() } else { k.to_string() }
}
/// R-f-6a: `**`, last in a path: what is there, and whatever it holds.
pub(crate) const ALL: &str = "**";
/// Why a function given to a position that calls it, and goes on, is refused.
pub(crate) const LOST: &str = "calls it where nothing awaits what it answers";
pub(crate) fn steps(d: &str) -> Vec<String> { if d.is_empty() { vec![] } else { d.split('.').map(String::from).collect() } }
/// What a path leaves once `at` is read from it; `at` may name a step the checker cannot read (`*`).
pub(crate) fn seg_under(path: &[String], at: &[String]) -> Option<Vec<String>> {
    let mut p = path;
    for k in at {
        let (seg, more) = p.split_first()?;
        if seg == ALL { return Some(vec![ALL.into()]); }
        if !(k.contains('*') || seg_matches(seg, k)) { return None; }
        p = more;
    }
    Some(p.to_vec())
}
/// Paths, sorted, without those another takes in (`options.*` beside `options.**`).
pub(crate) fn widest(mut ds: Vec<String>) -> Vec<String> {
    fn within(d: &[String], by: &[String]) -> bool {
        match (by.split_first(), d.split_first()) {
            (Some((b, _)), _) if b == ALL => true,
            (Some((b, by)), Some((k, d))) => (b == k || b == "*" && k != ALL) && within(d, by),
            (None, None) => true,
            _ => false,
        }
    }
    ds.sort();
    let all: Vec<Vec<String>> = ds.iter().map(|d| steps(d)).collect();
    let mut i = 0;
    ds.retain(|_| { i += 1; !all.iter().enumerate().any(|(j, by)| j != i - 1 && within(&all[i - 1], by)) });
    ds
}
/// Whether what stands at `at` is among what a path names.
pub(crate) fn seg_meets(path: &[String], at: &[String]) -> bool { seg_under(path, at).is_some_and(|r| r.is_empty() || r[0] == ALL) }
/// Everything but the paths a position handles; what a function that is handled carries as fields of its own is not followed.
pub(crate) fn seg_rest(handled: &[Vec<String>]) -> Vec<Vec<String>> {
    if handled.iter().any(Vec::is_empty) { return vec![]; }
    if handled.is_empty() { return vec![vec![ALL.into()]]; }
    let names: IndexSet<&String> = handled.iter().map(|p| &p[0]).collect();
    let mut out = vec![vec![]];
    if !names.contains(&"*".to_string()) { if let Some(seg) = seg_without("*", names.iter().copied()) { out.push(vec![seg, ALL.into()]); } }
    for n in names {
        let below: Vec<Vec<String>> = handled.iter().filter(|p| &p[0] == n || p[0] == "*").map(|p| p[1..].to_vec()).collect();
        out.extend(seg_rest(&below).into_iter().map(|p| [vec![n.clone()], p].concat()));
    }
    out
}
/// What a search found: a function that can reject, and the binders whose value it reached instead.
pub(crate) const LISTED: &str = "here a list holds it";
/// `path`, unless a search has been there: what leaves keys out (`*!a!b`) is covered by what does not, and stands for it once
/// there are many (a chain of copies and choices leaves out one set of keys for each way through it).
pub(crate) fn new_path<'p>(been: &mut HashSet<String>, path: &'p [String]) -> Option<Cow<'p, [String]>> {
    if path.iter().any(|s| s.contains('!')) {
        let wide: Vec<String> = path.iter().map(|s| s.split('!').next().unwrap_or("").to_string()).collect();
        if been.len() >= 8 { return been.insert(wide.join(".")).then_some(Cow::Owned(wide)); }
        if been.contains(&wide.join(".")) { return None; }
    }
    been.insert(path.join(".")).then_some(Cow::Borrowed(path))
}
