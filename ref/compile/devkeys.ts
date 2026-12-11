// 14 DEV-2: a development build's keys. Each source declaration of a module gets `<module>|<scope>|<name>[#n]` and the
// declaration's shape (a hash of its AST), what the browser's runtime carries a source's value by across a hot replacement
// (DEV-3); each element of a component, its site (DEV-8a), what an instance is placed by. `compiler/src/devkeys.rs` is
// the same walk; `ref/crate.ts --lower --dev` holds the two to the same pairs.
import type { Decl, Markup, Program } from "../src/ast.ts";

/** DEV-2a: the module's part of a key — its path relative to `root` (POSIX), or the path as it is when `root` is empty or
 *  does not hold it. */
export function moduleKey(path: string, root: string): string {
  const p = path.replace(/\\/g, "/"), r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  return r && p.startsWith(r + "/") ? p.slice(r.length + 1) : p;
}

/** DEV-2, DEV-8a: each source declaration of `p` → [key, shape], and each component element → its site,
 *  `<module>|<scope>|<Tag>:<attrs>[#n]` (the component or `fn` whose view holds it, the tag as written, the shape of its
 *  attributes — its children left out — and `#n` on the (n+1)th element of that tag and attributes in that scope), in
 *  source order; a site's place among them names its alias (`S$<index>`). */
export function devIds(p: Program, module: string): { keys: Map<Decl, [string, string]>; sites: Map<Markup, string> } {
  const keys = new Map<Decl, [string, string]>(), sites = new Map<Markup, string>(), seen = new Map<string, number>();
  // a site's count is apart from a key's: `<` begins no declared name
  const numbered = (scope: string, name: string, site = false) => { const s = `${scope}\0${site ? "<" : ""}${name}`, n = seen.get(s) ?? 0; seen.set(s, n + 1); return `${module}|${scope}|${name}${n ? `#${n}` : ""}`; };
  const decls = (ds: Decl[], scope: string): void => {
    for (const d of ds) {
      if (d.k === "source") keys.set(d, [numbered(scope, d.name), shape(d)]);
      else if (d.k === "component") { decls(d.decls, d.name); markups(d.view, d.name); }
      else if (d.k === "fn") decls(d.decls, d.name);
    }
  };
  const markups = (ms: Markup[], scope: string): void => {
    for (const m of ms) {
      switch (m.k) {
        case "el": if (/^[A-Z]/.test(m.tag)) sites.set(m, numbered(scope, `${m.tag}:${shape(m.attrs)}`, true)); markups(m.children, scope); break;
        case "mif": decls(m.tDecls, scope); markups(m.t, scope); decls(m.fDecls, scope); markups(m.f, scope); break;
        case "mfor": case "mview": case "portal": decls(m.decls, scope); markups(m.body, scope); break;
        case "loading": case "errored": markups(m.fallback, scope); decls(m.decls, scope); markups(m.body, scope); break;
      }
    }
  };
  decls(p.decls, ""); markups(p.view, "");
  return { keys, sites };
}

/** DEV-2b: eight hex digits of FNV-1a (32 bits) over the declaration's AST as canonical JSON: every `line` dropped, object
 *  keys sorted. */
export function shape(d: unknown): string {
  const canonical = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(x => x === undefined ? "null" : canonical(x)).join(",")}]`;
    if (v !== null && typeof v === "object") return `{${Object.keys(v).filter(k => k !== "line" && (v as Record<string, unknown>)[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
    return JSON.stringify(v);
  };
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(canonical(d))) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

