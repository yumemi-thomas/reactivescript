import type { Decl } from "./ast.ts";

/** Free names of an expression, for ordering declarations (JS consts have a temporal dead zone; memos compute eagerly). */
function deps(e: unknown, self: string, out = new Set<string>()): Set<string> {
  if (!e || typeof e !== "object") return out;
  if (Array.isArray(e)) { e.forEach(x => deps(x, self, out)); return out; }
  const o = e as Record<string, any>;
  if (o.k === "id") out.add(o.name);
  if (o.k === "pre" && o.name !== self) out.add(o.name);
  if (o.k === "write" || o.k === "optimistic") out.add(o.target.name);
  for (const [k, v] of Object.entries(o)) if (k !== "k") deps(v, self, out);
  return out;
}

type ValueDecl = Extract<Decl, { k: "source" | "eq" | "provide" }>;

// E-7, RG-7b: allocate a provision's dependencies before installing it,
// then evaluate the remaining declarations (including eager child reads).
export function valueOrder(decls: Decl[]): ValueDecl[] {
  const values = decls.filter((d): d is ValueDecl => d.k === "source" || d.k === "eq" || d.k === "provide");
  const locals = new Map(values.filter(d => d.k !== "provide").map(d => [d.name, d]));
  const seen = new Set<ValueDecl>();
  const order: ValueDecl[] = [];
  function visit(d: ValueDecl) {
    if (seen.has(d)) return;
    seen.add(d);
    for (const name of deps(d.k === "source" ? d.init : d.e, d.k === "provide" ? "" : d.name)) {
      const local = locals.get(name);
      if (local) visit(local);
    }
    order.push(d);
  }
  for (const d of values) if (d.k === "provide") visit(d);
  values.forEach(visit);
  return order;
}
