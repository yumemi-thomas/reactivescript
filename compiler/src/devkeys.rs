//! 14 DEV-2: a development build's keys. Each source declaration of a module gets `<module>|<scope>|<name>[#n]` and the
//! declaration's shape (a hash of its AST), what the browser's runtime carries a source's value by across a hot replacement
//! (DEV-3); each element of a component, its site (DEV-8a), what an instance is placed by. `ref/compile/devkeys.ts` is the same walk; `ref/crate.ts --lower --dev` holds the two to the same pairs.
use crate::ast::{Decl, Markup, MarkupKind, Program};
use serde_json::Value;
use std::collections::HashMap;

/// DEV-2a: the module's part of a key — its path relative to `root` (POSIX), or the path as it is when `root` is empty or
/// does not hold it.
pub fn module_key(path: &str, root: &str) -> String {
    let path = path.replace('\\', "/");
    let root = root.replace('\\', "/");
    let root = root.trim_end_matches('/');
    if !root.is_empty() {
        if let Some(rest) = path.strip_prefix(&format!("{root}/")) {
            return rest.to_string();
        }
    }
    path
}

/// A module's development ids, by address: each source declaration's (key, shape) (DEV-2), and each component element's
/// site (DEV-8a) with its place among them, which names its alias (`S$<index>`) alike in both emitters.
#[derive(Default)]
pub struct DevIds {
    pub keys: HashMap<*const Decl, (String, String)>,
    pub sites: HashMap<*const Markup, (String, usize)>,
}
/// DEV-2, DEV-8a: the ids of `p`, in source order. A site is `<module>|<scope>|<Tag>:<attrs>[#n]`: the component or `fn`
/// whose view holds the element, the tag as written, the shape of its attributes (its children left out), and `#n` on the
/// (n+1)th element of that tag and attributes in that scope.
pub fn dev_ids(p: &Program, module: &str) -> DevIds {
    let mut w = Walk { module, seen: HashMap::new(), out: DevIds::default() };
    w.decls(&p.decls, "");
    w.markups(&p.view, "");
    w.out
}

struct Walk<'a> {
    module: &'a str,
    seen: HashMap<(String, String), usize>,
    out: DevIds,
}
impl Walk<'_> {
    /// `<module>|<scope>|<name>`, with `#n` on the (n+1)th of that name in that scope (a site's counted apart: `<` begins
    /// no declared name)
    fn numbered(&mut self, scope: &str, name: &str, site: bool) -> String {
        let n = self.seen.entry((scope.to_string(), if site { format!("<{name}") } else { name.to_string() })).or_insert(0);
        let out = if *n == 0 { format!("{}|{scope}|{name}", self.module) } else { format!("{}|{scope}|{name}#{n}", self.module) };
        *n += 1;
        out
    }
    fn decls(&mut self, ds: &[Decl], scope: &str) {
        for d in ds {
            match d {
                Decl::Source { name, .. } => {
                    let key = self.numbered(scope, name, false);
                    self.out.keys.insert(d as *const Decl, (key, shape(&d.to_json())));
                }
                Decl::Component { name, decls, view, .. } => {
                    self.decls(decls, name);
                    self.markups(view, name);
                }
                Decl::Fn { name, decls, .. } => self.decls(decls, name),
                _ => {}
            }
        }
    }
    fn markups(&mut self, ms: &[Markup], scope: &str) {
        for m in ms {
            match &m.kind {
                MarkupKind::El { tag, attrs, children } => {
                    if tag.as_bytes().first().is_some_and(u8::is_ascii_uppercase) {
                        let attrs = Value::Array(attrs.iter().map(|a| serde_json::json!({ "name": a.name, "e": a.e.to_json() })).collect());
                        let site = self.numbered(scope, &format!("{tag}:{}", shape(&attrs)), true);
                        let n = self.out.sites.len();
                        self.out.sites.insert(m as *const Markup, (site, n));
                    }
                    self.markups(children, scope)
                }
                MarkupKind::Mif { t, t_decls, f, f_decls, .. } => {
                    self.decls(t_decls, scope);
                    self.markups(t, scope);
                    self.decls(f_decls, scope);
                    self.markups(f, scope);
                }
                MarkupKind::Mfor { decls, body, .. } | MarkupKind::Mview { decls, body, .. } | MarkupKind::Portal { decls, body, .. } => {
                    self.decls(decls, scope);
                    self.markups(body, scope);
                }
                MarkupKind::Loading { fallback, decls, body, .. } | MarkupKind::Errored { fallback, decls, body, .. } => {
                    self.markups(fallback, scope);
                    self.decls(decls, scope);
                    self.markups(body, scope);
                }
                MarkupKind::Read(_) | MarkupKind::Text(_) | MarkupKind::Style(_) => {}
            }
        }
    }
}

/// DEV-2b: eight hex digits of FNV-1a (32 bits) over the declaration's AST as canonical JSON: every `line` dropped, object
/// keys sorted, as `JSON.stringify` writes the rest.
pub fn shape(v: &Value) -> String {
    let mut s = String::new();
    canonical(v, &mut s);
    let mut h: u32 = 0x811c_9dc5;
    for b in s.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}
fn canonical(v: &Value, out: &mut String) {
    match v {
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().filter(|k| k.as_str() != "line").collect();
            keys.sort();
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).unwrap());
                out.push(':');
                canonical(&o[k.as_str()], out);
            }
            out.push('}');
        }
        Value::Array(xs) => {
            out.push('[');
            for (i, x) in xs.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical(x, out);
            }
            out.push(']');
        }
        _ => out.push_str(&serde_json::to_string(v).unwrap()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn keys(src: &str) -> Vec<(String, String)> {
        let p = crate::parse::parse_program(src).unwrap();
        let mut v: Vec<_> = dev_ids(&p, "m.rx").keys.into_values().collect();
        v.sort();
        v
    }
    #[test]
    fn keys_and_shapes() {
        let a = keys("export default component App() {\n  source n := 0\n  source t := \"x\"\n  <p>{n}{t}</p>\n}\n");
        assert_eq!(a.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["m.rx|App|n", "m.rx|App|t"]);
        // an edit elsewhere (the view, a comment, a blank line, the order) keeps every pair
        let b = keys("// note\nexport default component App() {\n\n  source t := \"x\"\n  source n := 0\n  <h1>{t}{n}</h1>\n}\n");
        assert_eq!(a, b);
        // the declaration's own edit changes its shape, not its key
        let c = keys("export default component App() {\n  source n := 1\n  source t := \"x\"\n  <p>{n}{t}</p>\n}\n");
        assert_eq!(c[0].0, a[0].0);
        assert_ne!(c[0].1, a[0].1);
        assert_eq!(c[1], a[1]);
    }
    #[test]
    fn sites_count_each_tag_per_scope() {
        let sites = |src: &str| {
            let p = crate::parse::parse_program(src).unwrap();
            let mut v: Vec<(usize, String)> = dev_ids(&p, "m.rx").sites.into_values().map(|(s, n)| (n, s)).collect();
            v.sort();
            v.into_iter().map(|x| x.1).collect::<Vec<_>>()
        };
        let none = shape(&Value::Array(vec![]));
        let a = sites("component C(props: { l: string }) {\n  <i />\n}\nexport default component App() {\n  source xs := [1]\n  <main><C l=\"a\" /><b><C l=\"b\" /></b>{for x in xs {\n    <C l=\"b\" />\n  }}</main>\n}\n");
        // in source order; `#n` among the elements of one tag and attributes in a scope; the module's view is scope ""
        assert_eq!(a[3], format!("m.rx||App:{none}"));
        assert!(a[0].starts_with("m.rx|App|C:") && a[1].starts_with("m.rx|App|C:") && a[0] != a[1] && a[2] == format!("{}#1", a[1]), "{a:?}");
        // an element inserted before them, with other attributes, moves no site
        let b = sites("component C(props: { l: string }) {\n  <i />\n}\nexport default component App() {\n  source xs := [1]\n  <main><C l=\"new\" /><C l=\"a\" /><b><C l=\"b\" /></b>{for x in xs {\n    <C l=\"b\" />\n  }}</main>\n}\n");
        assert_eq!(&b[1..], &a[..]);
    }
    #[test]
    fn module_relative_to_root() {
        assert_eq!(module_key("/p/src/App.rx", "/p"), "src/App.rx");
        assert_eq!(module_key("/p/src/App.rx", "/p/"), "src/App.rx");
        assert_eq!(module_key("/q/App.rx", "/p"), "/q/App.rx");
        assert_eq!(module_key("/q/App.rx", ""), "/q/App.rx");
    }
}
