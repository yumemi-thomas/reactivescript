//! 14 DEV-2: a development build's keys. Each source declaration of a module gets `<module>|<scope>|<name>[#n]` and the
//! declaration's shape (a hash of its AST), what the browser's runtime carries a source's value by across a hot replacement
//! (DEV-3). `ref/compile/devkeys.ts` is the same walk; `ref/crate.ts --lower --dev` holds the two to the same pairs.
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

/// DEV-2: each source declaration of `p` (by address) → (key, shape), in source order.
pub fn dev_keys(p: &Program, module: &str) -> HashMap<*const Decl, (String, String)> {
    let mut w = Walk { module, seen: HashMap::new(), out: HashMap::new() };
    w.decls(&p.decls, "");
    w.markups(&p.view, "");
    w.out
}

struct Walk<'a> {
    module: &'a str,
    seen: HashMap<(String, String), usize>,
    out: HashMap<*const Decl, (String, String)>,
}
impl Walk<'_> {
    fn decls(&mut self, ds: &[Decl], scope: &str) {
        for d in ds {
            match d {
                Decl::Source { name, .. } => {
                    let n = self.seen.entry((scope.to_string(), name.clone())).or_insert(0);
                    let key = if *n == 0 { format!("{}|{scope}|{name}", self.module) } else { format!("{}|{scope}|{name}#{n}", self.module) };
                    *n += 1;
                    self.out.insert(d as *const Decl, (key, shape(&d.to_json())));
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
                MarkupKind::El { children, .. } => self.markups(children, scope),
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
        let mut v: Vec<_> = dev_keys(&p, "m.rx").into_values().collect();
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
    fn module_relative_to_root() {
        assert_eq!(module_key("/p/src/App.rx", "/p"), "src/App.rx");
        assert_eq!(module_key("/p/src/App.rx", "/p/"), "src/App.rx");
        assert_eq!(module_key("/q/App.rx", "/p"), "/q/App.rx");
        assert_eq!(module_key("/q/App.rx", ""), "/q/App.rx");
    }
}
