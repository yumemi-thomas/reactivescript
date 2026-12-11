// 07 §6b CSS-5: a class map — what TSRX's style expression evaluates to — for the interpreter and the oracle, which do not
// compile CSS. The compiled runner and the type projection use TSRX's engine itself (@solidjs/compiler); this follows it for
// the stylesheets the scenarios write: a top-level rule whose every selector is one class (`.a`, `.a, .b`) puts those classes
// in the map, sorted; nothing else does. The scope class is a stand-in (frames never show it; the compiled runner checks
// the real stylesheet).
import { spanOf } from "./ast.ts";

/** The standalone classes of a stylesheet's top-level rules, sorted (TSRX's `build_style_class_map`). */
export function mapClasses(css: string): string[] {
  const out = new Set<string>();
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0, start = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "{") { if (depth === 0) { const sel = src.slice(start, i).trim(); const parts = sel.split(",").map(s => s.trim()); if (parts.length && parts.every(p => /^\.[A-Za-z_-][\w-]*$/.test(p))) parts.forEach(p => out.add(p.slice(1))); } depth++; }
    else if (src[i] === "}") { depth--; if (depth === 0) start = i + 1; }
  }
  return [...out].sort();
}

/** The class map's value: each class, with the stylesheet's scope class first ("tsrx-xxxxxxxx cls"). */
export function classMap(css: string): Record<string, string> {
  let h = 2166136261; for (const ch of css) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const hash = `tsrx-${h.toString(16).padStart(8, "0").slice(0, 8)}`;
  return Object.freeze(Object.fromEntries(mapClasses(css).map(c => [c, `${hash} ${c}`])));
}

/** 07 CSS-2a, STYLE_SCOPE: the classes (`.x`) and element types (`td`) a stylesheet's selectors name, outside
 *  `:global(…)` — each rule's prelude (the text before its `{`, after a nested rule's `;`), an at-rule's left out. */
export function selectorNames(css: string): { classes: Set<string>; tags: Set<string> } {
  const classes = new Set<string>(), tags = new Set<string>();
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/:global\([^)]*\)/g, " ");
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== "{" && src[i] !== "}") continue;
    const pre = src.slice(start, i).split(";").pop()!.trim(); start = i + 1;
    if (src[i] !== "{" || !pre || pre.startsWith("@")) continue;
    for (const m of pre.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) classes.add(m[1]);
    for (const m of pre.matchAll(/(?:^|[\s>+~,(])([A-Za-z][A-Za-z0-9-]*)/g)) tags.add(m[1].toLowerCase());
  }
  return { classes, tags };
}

/** 07 CSS-2a, STYLE_SCOPE: what a component's own markup holds, anywhere in it (its view, its equations' markup) — the
 *  element types written in lowercase, and the classes their `class` attributes give; `known`: whether those are every
 *  class an element of it can have (no `class` computed from what is not a literal, no spread on an element). */
export function viewNames(d: unknown): { tags: Set<string>; classes: Set<string>; known: boolean } {
  const tags = new Set<string>(), classes = new Set<string>(); let known = true;
  const lits = (e: Record<string, unknown>): string[] | null => {
    switch (e.k) {
      case "lit": return typeof e.v === "string" ? e.v.split(/\s+/).filter(Boolean) : typeof e.v === "boolean" || e.v === null || e.v === undefined ? [] : null;
      case "tpl": { const ps = e.parts as unknown[]; return ps.every(p => typeof p === "string") ? (ps as string[]).join("").split(/\s+/).filter(Boolean) : null; }
      case "if": { const t = lits(e.t as Record<string, unknown>), f = lits(e.f as Record<string, unknown>); return t && f ? [...t, ...f] : null; }
      case "bin": { if (e.op !== "&&" && e.op !== "||" && e.op !== "??") return null; const r = lits(e.r as Record<string, unknown>); if (!r) return null; if (e.op === "&&") return r; const l = lits(e.l as Record<string, unknown>); return l ? [...l, ...r] : null; }
      case "arr": { const out: string[] = []; for (const x of e.items as Record<string, unknown>[]) { const l = lits(x); if (!l) return null; out.push(...l); } return out; }
      case "rec": { const out: string[] = []; for (const f of e.fields as Record<string, unknown>[]) { if (typeof f.key !== "string") return null; out.push(...f.key.split(/\s+/).filter(Boolean)); } return out; }
      default: return null;
    }
  };
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(walk); return; } if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (o.k === "el" && typeof o.tag === "string" && /^[a-z]/.test(o.tag) && !o.tag.includes(".")) {
      tags.add(o.tag.toLowerCase());
      for (const a of o.attrs as { name: string; e: Record<string, unknown> }[]) {
        if (a.name === "...") known = false;
        if (a.name === "class") { const l = lits(a.e); if (l) l.forEach(c => classes.add(c)); else known = false; }
      }
    }
    Object.values(o).forEach(walk);
  };
  walk(d);
  return { tags, classes, known };
}

/** 07 CSS-2a, STYLE_SCOPE: a component's stylesheet that names a class or an element type its own markup does not have,
 *  and another component of the module does — a rule that styles nothing, since that component is its own view
 *  (CSS-2). Each as `[line, message]`, in the module's order. */
export function styleScope(decls: unknown[]): [number, string, [number, number] | undefined][] {   // (line, message, the word `style` of its <style>)
  const comps: { name: string; line: number; at?: [number, number]; css: string | undefined; v: ReturnType<typeof viewNames> }[] = [];
  const collect = (ds: unknown[]) => { for (const d of ds as Record<string, unknown>[]) { if (d.k === "component") { const st = (d.view as Record<string, unknown>[]).find(m => m.k === "style"); const sp = st && spanOf(st); comps.push({ name: d.name as string, line: (st?.line as number | undefined) ?? (d.line as number), at: sp ? [sp[0] + 1, sp[0] + 6] : undefined, css: st?.css as string | undefined, v: viewNames(d) }); } if (Array.isArray(d.decls)) collect(d.decls); } };
  collect(decls);
  const out: [number, string, [number, number] | undefined][] = [];
  for (const c of comps) {
    if (c.css === undefined) continue;
    const s = selectorNames(c.css), others = comps.filter(o => o !== c);
    const cls = c.v.known ? [...s.classes].filter(x => !c.v.classes.has(x) && others.some(o => o.v.classes.has(x))).sort() : [];
    const tgs = [...s.tags].filter(x => !c.v.tags.has(x) && others.some(o => o.v.tags.has(x))).sort();
    if (!cls.length && !tgs.length) continue;
    const who = others.filter(o => cls.some(x => o.v.classes.has(x)) || tgs.some(x => o.v.tags.has(x))).map(o => o.name);
    const names = [...cls.map(x => `\`.${x}\``), ...tgs.map(x => `\`${x}\``)].join(", ");
    out.push([c.line, `${names} in ${c.name}'s <style> ${cls.length + tgs.length > 1 ? "name" : "names"} only what ${who.join(" and ")} ${who.length > 1 ? "render" : "renders"}, and a component is its own view (CSS-2): ${cls.length + tgs.length > 1 ? "these rules style" : "the rule styles"} nothing — move ${cls.length + tgs.length > 1 ? "them" : "it"} into ${who.length > 1 ? "those components'" : `${who[0]}'s`} own <style>, or give ${who.length > 1 ? "them" : "it"} a class map (CSS-5)`, c.at]);
  }
  return out;
}
