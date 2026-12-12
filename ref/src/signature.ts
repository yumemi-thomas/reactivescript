// MO-3 / MO-9: a module's signature as `.d.rx` text, and that text read back. A signature is what an importer is checked
// against (CN-4b), so the text is the whole of it: an importer checked against a printed `.d.rx` gets the verdicts it gets
// against the module's body (`ref/run.ts` checks this for every scenario with modules). One export per line:
//
//   export source products: pending fails(Error) = …        a question (ST-5); `:= …` a plain source
//   export discount: pending fails(Error)                   an equation; `io` when bound to an io value
//   export pure fn qtyOf(id) rejects(Offline) instantiates  a fn (`ref` params; RG-6); `rejects(…)` absent: none
//   export server fn add(id) rejects(Error)                 12 SF-1 (`server pure fn` when no io)
//   export action setCoupon
//   export error NotFound(id)
//   export type Product
//   export context theme: source pending Theme = …          rows, then the written type; `= …` a default
//   export component Panel(props: { title; children: catches(Error) provides(./theme.rx#theme) }) fails(Error) uses(./theme.rx#theme, loading) shape(roots section; children-at section)
//
// A prop field: bare (rendered, discharges nothing), `renders` (the component renders what the prop's value carries, MO-11o:
// `catches` and `provides` are then what is above that), `catches(A | B)` / `catches(*)`, `provides(…)` (children), `unrendered`
// (only an action reads it), `action save catches(…)` (an action reads it). `uses(loading)` is SV-7b's need for a `loading`
// above a reader of a client question. `retains(onPick: module, onFocus: ./form.rx#fields)` names the props the component
// stores where they outlive it (O-3) — in its module's sources, or through a provision above it — so a closure passed for one
// is checked at the application. Context keys are paths relative to the signature's own module.
import * as V from "./value.ts";
import type { ModSig, ExportSig, CompSig, TypeViews } from "./check.ts";
import { EMPTY_SHAPE, type Shape } from "./content.ts";

type Catch = Set<string> | "all";
const HOLD = "$hold";
const cls = (c: Catch) => c === "all" ? "*" : c.size ? [...c].sort().join(" | ") : "nothing";
const rows = (r: string[], fails: string[]) => [...["io", "pending", "lane"].filter(x => r.includes(x)), ...(fails.length ? [`fails(${[...fails].sort().join(" | ")})`] : [])].join(" ");
const dir = (p: string) => p.split("/").slice(0, -1).join("/");
/** O-3: the props a component stores where they outlive it, and where. */
const retainsText = (file: string, st?: Record<string, string[]>) => {
  const xs = Object.entries(st ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([f, ts]) => ts.map(t => `${f === "*" ? "...props" : f}: ${t === "module" ? t : relKey(file, t)}`));
  return xs.length ? ` retains(${xs.join(", ")})` : "";
};
/** A context key relative to the module whose signature names it (`./theme.rx#theme`). */
function relKey(from: string, key: string): string {
  if (key === HOLD) return "loading";
  const [path, name] = [key.slice(0, key.lastIndexOf("#")), key.slice(key.lastIndexOf("#") + 1)];
  const a = dir(from).split("/").filter(Boolean), b = path.split("/").filter(Boolean); let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.length - i; const rel = (up ? "../".repeat(up) : "./") + b.slice(i).join("/");
  return `${path.startsWith("/") === from.startsWith("/") ? rel : path}#${name}`;
}
function absoluteKey(from: string, rel: string): string {
  if (rel === "loading") return HOLD;
  const [path, name] = [rel.slice(0, rel.lastIndexOf("#")), rel.slice(rel.lastIndexOf("#") + 1)];
  if (!path.startsWith(".")) return rel;
  const parts = dir(from).split("/"); const lead = from.startsWith("/") ? "/" : "";
  const out = parts.filter(Boolean);
  for (const seg of path.split("/")) { if (seg === "." || seg === "") continue; if (seg === "..") out.pop(); else out.push(seg); }
  return `${lead}${out.join("/")}#${name}`;
}
function shapeText(s: Shape | undefined): string {
  if (!s) return "";
  const parts = [...(s.roots.length ? [`roots ${s.roots.join(" ")}`] : []), ...(s.closesP ? ["closes-p"] : []), ...(s.a ? ["a"] : []), ...(s.form ? ["form"] : []), ...s.childrenAt.map(c => `children-at ${c.join(" ")}`)];
  return parts.length ? ` shape(${parts.join("; ")})` : "";
}

function line(file: string, name: string, x: ExportSig): string {
  switch (x.kind) {
    case "source": { const r = rows(x.rows, x.fails); return `export source ${name}${r ? `: ${r}` : ""} ${x.question ? "=" : ":="} …`; }
    case "eq": { const r = rows(x.io ? ["io", ...x.rows] : x.rows, x.fails); return `export ${name}${r ? `: ${r}` : ""}`; }
    case "fn": { const r = rows(x.rows, x.fails); return `export pure fn ${name}${x.tparams ?? ""}(${x.params.map(p => (p.ref ? "ref " : p.rest ? "..." : "") + p.name + (p.optional ? "?" : "") + (p.type ? `: ${p.type}` : "")).join(", ")})${r ? `: ${r}` : ""}${x.rejects.length ? ` rejects(${x.rejects.join(" | ")})` : ""}${x.instantiating ? " instantiates" : ""}${x.needs?.length ? ` uses(${x.needs.map(k => relKey(file, k)).join(", ")})` : ""}`; }
    case "server": return `export server ${x.io ? "" : "pure "}fn ${name}(${x.params.join(", ")})${x.rejects.length ? ` rejects(${[...x.rejects].sort().join(" | ")})` : ""}`;
    case "action": return `export action ${name}` + (x.params ? `(${x.params.join(", ")})` : "");
    case "errclass": return `export error ${name}(${x.params.join(", ")})`;
    case "type": return `export type ${name}` + (x.views.render || x.views.plain || x.views.slots.length ? ` views(${JSON.stringify(x.views)})` : "");
    case "context": { const t = [x.source ? "source" : "", rows(x.rows, x.fails), x.type ?? ""].filter(Boolean).join(" "); return `export context ${name}${t ? `: ${t}` : ""}${x.dflt ? " = …" : ""}`; }
    case "comp": {
      const s = x.sig;
      const props = Object.entries(s.props).map(([f, v]) => {
        const parts: string[] = [];
        if (v.render) parts.push("view" + (v.optional ? "?" : "") + (v.plain ? "|static" : ""));
        if (v.renders) parts.push("renders");                                                // MO-11o: it renders what the prop's value carries
        if (v.takes?.length) parts.push(`takes(${v.takes.map(([p, holds, fails]) => `${p}${holds ? " pending" : ""}${fails.length ? ` fails(${fails.join(" | ")})` : ""}`).join(", ")})`);   // MO-10f: the fields it reads as ones that hold or fail
        if (!v.rendered) parts.push("unrendered");
        else {
          if (!(v.f instanceof Set && v.f.size === 0)) parts.push(`catches(${cls(v.f)})`);
          if (!(v.p instanceof Set && v.p.size === 0)) parts.push(`provides(${v.p === "all" ? "*" : [...v.p].map(k => relKey(file, k)).join(", ")})`);
        }
        if (v.action) parts.push(`action ${v.action.name} catches(${cls(v.action.f)})`);
        return `${f === "*" ? "...props" : f}${parts.length ? `: ${parts.join(" ")}` : ""}`;
      });
      const own = [...new Set(s.own.map(o => o.cls))];
      const paths = (ps?: string[][]) => ps?.map(([k, ...p]) => [k ? relKey(file, k) : "", ...p]) ?? [];
      return `export component ${name}(props: ${props.length ? `{ ${props.join("; ")} }` : "{}"})${s.made ? " made" : ""}${own.length ? ` fails(${own.sort().join(" | ")})` : ""}${s.requires.length ? ` uses(${s.requires.map(k => relKey(file, k)).join(", ")})` : ""}${retainsText(file, s.stored)}${shapeText(s.shape)}${s.calls?.length || s.providedActions?.length || s.providedIo?.length ? ` calls(${JSON.stringify([paths(s.calls), paths(s.providedActions), ...(s.providedIo?.length ? [paths(s.providedIo)] : [])])})` : ""}`;
    }
  }
}

// Error identities in failure rows move with a signature, like context keys.
function mapErrors(x: ExportSig, map: (key: string) => string) {
  const key = (s: string) => s.includes("#") ? map(s) : s;
  const catches = (c: Catch) => c === "all" ? c : new Set([...c].map(key));
  // A single callback target can occur in both runs and answers.
  const mapped = new WeakSet<object>();
  const contexts = (v: V.Value) => {
    if (mapped.has(v)) return;
    mapped.add(v);
    if (v.needs) v.needs = v.needs.map(key);
    for (const [, arg] of v.args ?? []) if (typeof arg === "object" && "context" in arg && !mapped.has(arg)) {
      mapped.add(arg);
      arg.context = key(arg.context);
    }
    for (const [, field] of v.fields ?? []) contexts(field);
    if (v.result) contexts(v.result);
    for (const [f, args] of [...(v.runs ?? []), ...(v.answers ?? [])]) {
      contexts(f);
      args.forEach(contexts);
    }
  };
  if ("value" in x && x.value) contexts(x.value);
  if ("fails" in x) x.fails = x.fails.map(key);
  if ("rejects" in x) x.rejects = x.rejects.map(key);
  if (x.kind === "comp") {
    for (const o of x.sig.own) o.cls = key(o.cls);
    for (const p of Object.values(x.sig.props)) {
      p.f = catches(p.f);
      if (p.action) p.action.f = catches(p.action.f);
      for (const t of p.takes ?? []) t[2] = t[2].map(key);
    }
  }
}

export function printSignature(sig: ModSig): string {
  const out = [`// ${sig.file.split("/").pop()} — signature (09-modules MO-3). Sources are read-only to importers (MO-2).`];
  for (const [n, x] of sig.exports) {
    const printed = structuredClone(x);
    const v = "value" in printed ? printed.value : undefined;
    const ops = x.kind === "comp" ? x.sig.borrows : x.kind === "fn" ? x.borrows : undefined;
    const borrow = ops?.length ? ` borrows(${JSON.stringify(ops)})` : "";
    mapErrors(printed, key => relKey(sig.file, key).replaceAll("%", "%25").replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29").replaceAll("|", "%7C"));
    const text = line(sig.file, n, printed) + (v && !V.empty(v) ? ` value(${JSON.stringify(v)})` : "") + borrow;
    // One physical row per export. Preserve significant newlines in TS types.
    out.push(/[\r\n]|\s\/\//.test(text) ? "export " + JSON.stringify(text.slice(7)).replaceAll("/", "\\/") : text);
    const origin = sig.origins?.get(n);
    if (origin && (x.kind === "errclass" || origin[0] !== sig.file + "#" + n)) out.push("origin " + JSON.stringify([n, relKey(sig.file, origin[0]), origin[1]]));
  }
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------- reading it back (MO-9)
export class SignatureError extends Error { name = "SignatureError"; }
const ROW = /^(io|pending|lane|fails\(([^)]*)\))$/;
const classesOf = (s: string): string[] => s.split("|").map(x => x.trim()).filter(x => x && x !== "nothing");
const catchOf = (s: string): Catch => s.trim() === "*" ? "all" : new Set(classesOf(s));
/** Split on `sep` outside parentheses and braces. */
function split(s: string, sep: string): string[] {
  const out: string[] = []; let depth = 0, cur = "";
  for (const ch of s) { if ("({[<".includes(ch)) depth++; if (")}]>".includes(ch) && !(ch === ">" && cur.endsWith("="))) depth--; if (ch === sep && depth === 0) { out.push(cur); cur = ""; } else cur += ch; }
  if (cur.trim()) out.push(cur); return out.map(x => x.trim()).filter(Boolean);
}
function readActions(text: string, fail: (s: string) => never): [ReturnType<typeof rowWords>, string[][]] {
  const m = /(?:^| )actions\((.*)\)$/.exec(text);
  const r = rowWords(m ? text.slice(0, m.index) : text);
  if (r.rest) fail("an equation's rows");
  if (!m) return [r, []];
  return [r, parsePaths(m[1], fail)];
}
function parsePaths(text: string, fail: (s: string) => never): string[][] {
  return checkedPaths(parseJSON(text, fail), fail);
}
function parseJSON(text: string, fail: (s: string) => never): unknown {
  try { return JSON.parse(text); } catch { fail("action paths"); }
}
function checkedPaths(paths: unknown, fail: (s: string) => never): string[][] {
  if (!Array.isArray(paths) || !paths.every(p => Array.isArray(p) && p.every(k => typeof k === "string"))) fail("action paths");
  return paths;
}
/** Leading row words; the rest of the text (a context's type). */
function rowWords(s: string): { rows: string[]; fails: string[]; rest: string } {
  const words = split(s, " "); const rows: string[] = []; let fails: string[] = []; let i = 0;
  for (; i < words.length; i++) { const m = ROW.exec(words[i]); if (!m) break; if (m[2] !== undefined) fails = classesOf(m[2]); else rows.push(m[1]); }
  return { rows, fails, rest: words.slice(i).join(" ") };
}
/** SV-7d's words, `roots p div; closes-p; children-at div` (MO-9b; a JS component's, MO-11a). */
export function contentShapeOf(s: string | undefined): Shape {
  if (!s) return { ...EMPTY_SHAPE, roots: [], childrenAt: [] };
  const sh: Shape = { roots: [], closesP: false, a: false, form: false, childrenAt: [] };
  for (const p of s.split(";").map(x => x.trim()).filter(Boolean)) {
    const [w, ...rest] = p.split(/\s+/);
    if (w === "roots") sh.roots = rest; else if (w === "closes-p") sh.closesP = true; else if (w === "a") sh.a = true; else if (w === "form") sh.form = true;
    else if (w === "children-at") sh.childrenAt.push(rest); else throw new SignatureError(`shape: ${p}`);
  }
  return sh;
}

/** A `.d.rx` printed for (or written as) an `.rx` module's signature, read in place of the module. `file` is the `.rx`
 *  module's path: context keys are its, and relative keys resolve against it. */
export function parseSignature(src: string, file: string, links = new Map<string, string>()): ModSig {
  const absKey = (from: string, key: string) => {
    for (const [prefix, target] of links) if (key.startsWith(prefix)) return absoluteKey(target, "./" + key.slice(prefix.length));
    return absoluteKey(from, key);
  };
  const origins = new Map<string, [string, number]>();
  const exports = new Map<string, ExportSig>();
  src.split("\n").forEach((raw, i) => {
    const t = raw.replace(/\s\/\/.*$/, "").replace(/^\/\/.*$/, "").trim(); if (!t) return;
    const fail = (msg: string): never => { throw new SignatureError(`${file.replace(/\.rx$/, ".d.rx")}:${i + 1}: ${msg}: ${t}`); };
    let m: RegExpExecArray | null;
    if (t.startsWith("origin ")) {
      let data;
      try { data = JSON.parse(t.slice(7)); } catch { fail("invalid origin"); }
      if (!Array.isArray(data) || data.length !== 3 || typeof data[1] !== "string" || !data[1].includes("#") || !Number.isSafeInteger(data[2]) || data[2] < 0) fail("invalid origin");
      const [name, rel, line] = data;
      const x = exports.get(name);
      if (!x || origins.has(name)) fail("invalid origin");
      const key = absKey(file, rel);
      origins.set(name, [key, line]);
      if (x!.kind === "context") x!.key = key;
      return;
    }
    if (!t.startsWith("export ")) fail("a signature declares exports");
    let s = t.slice(7).trim();
    if (s.startsWith('"')) {
      const quoted = parseJSON(s, fail);
      if (typeof quoted !== "string") fail("invalid quoted export");
      s = quoted as string;
    }
    const borrow = (s.startsWith("component ") || s.startsWith("pure fn ")) && / borrows\((\[.*\])\)$/.exec(s);
    if (borrow) s = s.slice(0, borrow.index);
    let borrows: string[][] | undefined;
    if (borrow) {
      const ops = parsePaths(borrow[1], fail);
      if (ops.some(([prop, first, ...rest]) => !prop || (!first?.startsWith(".") && !(s.startsWith("pure fn ") && first === "()")) || rest.some((k, i) => !k.startsWith(".") && k !== "()" && !(k === "!" && i === rest.length - 1)))) fail("borrow operations");
      borrows = ops;
    }
    const suffix = / value\((\{.*\})\)$/.exec(s);
    let value: V.Value = {};
    if (suffix) {
      value = V.decode(parseJSON(suffix[1], fail), fail);
      s = s.slice(0, suffix.index);
    }
    if ((m = /^type\s+([A-Za-z_$][\w$]*)/.exec(s))) {
      const tail = s.slice(m[0].length).trim();
      let views: TypeViews = { render: false, plain: false, slots: [] };
      if (tail.startsWith("views(")) {
        if (!tail.endsWith(")")) fail("type views");
        views = parseJSON(tail.slice(6, -1), fail) as TypeViews;
        if (!views || typeof views.render !== "boolean" || typeof views.plain !== "boolean" || !Array.isArray(views.slots) ||
          !views.slots.every(p => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1]?.optional === "boolean" && typeof p[1]?.plain === "boolean")) fail("type views");
      }
      exports.set(m[1], { kind: "type", views }); return;
    }
    if ((m = /^action\s+([A-Za-z_$][\w$]*)(?:\(([^)]*)\))?$/.exec(s))) {
      const params = m[2] === undefined ? undefined : m[2] === "" ? [] : m[2].split(",").map(p => p.trim());
      if (params?.some((p, i) => !/^[A-Za-z_$][\w$]*\??$/.test(p) || (i > 0 && params[i - 1].endsWith("?") && !p.endsWith("?")))) fail("action parameters");
      exports.set(m[1], { kind: "action", params }); return;
    }
    if ((m = /^error\s+([A-Za-z_$][\w$]*)\s*(?:\(([^)]*)\))?$/.exec(s))) { exports.set(m[1], { kind: "errclass", params: (m[2] ?? "").split(",").map(x => x.trim()).filter(Boolean) }); return; }
    if ((m = /^source\s+([A-Za-z_$][\w$]*)\s*(?::(?!=)\s*(.*?))?\s*(:?=)\s*…$/.exec(s))) { const r = rowWords(m[2] ?? ""); if (r.rest) fail("a source's rows"); exports.set(m[1], { kind: "source", value, question: m[3] === "=", rows: r.rows, fails: r.fails }); return; }
    if ((m = /^server\s+(pure\s+)?fn\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:rejects\(([^)]*)\))?$/.exec(s))) { exports.set(m[2], { kind: "server", io: !m[1], params: m[3].split(",").map(x => x.trim()).filter(Boolean), rejects: classesOf(m[4] ?? "") }); return; }
    if ((m = /^pure\s+fn\s+([A-Za-z_$][\w$]*)\s*(<.*?>)?\s*\((.*?)\)\s*(?::\s*((?:(?:io|pending|lane|fails\([^)]*\))\s*)*))?\s*(?:rejects\(([^)]*)\))?\s*(instantiates)?(?:\s+uses\(([^)]*)\))?$/s.exec(s))) {
      const params = split(m[3], ",").map((p0, i, all) => {
        const ref = /^ref\s/.test(p0);
        const p = ref ? p0.slice(4).trim() : p0;
        const rest = p.startsWith("...");
        const c = p.indexOf(":");
        const name = (c < 0 ? p : p.slice(0, c)).slice(rest ? 3 : 0).trim();
        if (rest && (ref || name.endsWith("?") || i + 1 !== all.length)) fail("a final value rest parameter");
        return { name: name.replace(/\?$/, ""), ref, ...(rest && { rest: true }), ...(name.endsWith("?") && { optional: true }), ...(c < 0 ? {} : { type: p.slice(c + 1).trim() }) };
      });
      const r = rowWords(m[4] ?? ""); if (r.rest) fail("a fn's rows");
      exports.set(m[1], { kind: "fn", tparams: m[2], needs: m[7]?.split(",").map(k => absKey(file, k.trim())), borrows: borrows ?? [], params, instantiating: !!m[6], rows: r.rows, fails: r.fails, rejects: classesOf(m[5] ?? ""), value }); return;
    }
    if ((m = /^context\s+([A-Za-z_$][\w$]*)\s*(?::\s*(.*?))?\s*(=\s*…)?(?: actions\((.*)\))?$/s.exec(s))) {
      let body = (m[2] ?? "").trim(); const source = /^source\b/.test(body); if (source) body = body.slice(6).trim();
      const r = rowWords(body);
      exports.set(m[1], { kind: "context", key: `${file}#${m[1]}`, source, dflt: !!m[3], rows: r.rows, fails: r.fails, ...(r.rest ? { type: r.rest } : {}), value: m[4] ? V.legacy(parsePaths(m[4], fail)) : value }); return;
    }
    if ((m = /^component\s+([A-Za-z_$][\w$]*)\s*\(props:\s*(\{.*?\}|\{\})\)(.*)$/.exec(s))) {
      const sig: CompSig = { own: [], requires: [], props: {}, shape: undefined };
      for (const f of split(m[2].slice(1, -1), ";")) {
        const [fname0, spec = ""] = f.includes(":") ? [f.slice(0, f.indexOf(":")).trim(), f.slice(f.indexOf(":") + 1).trim()] : [f.trim(), ""];
        const fname = fname0 === "...props" ? "*" : fname0;
        const v: CompSig["props"][string] = { f: new Set(), p: new Set(), rendered: true };
        const view = /^view(\?)?(\|static)?(?=\s|$)/.exec(spec);
        if (view) { v.render = true; v.optional = !!view[1]; v.plain = !!view[2]; }
        const a = /\baction\s+([A-Za-z_$][\w$]*)\s+catches\(([^)]*)\)/.exec(spec); if (a) v.action = { f: catchOf(a[2]), name: a[1] };
        let rest = a ? spec.replace(a[0], "") : spec;
        const tk = /(^|[^A-Za-z0-9_])takes\(((?:[^()]|\([^()]*\))*)\)/.exec(rest);          // `takes(data pending fails(Error), result.more pending)`
        if (tk) {
          v.takes = split(tk[2], ",").flatMap(part => { const path = part.trim().split(/\s+/)[0] ?? ""; const fl = /fails\(([^)]*)\)/.exec(part); return path ? [[path, /(^|\s)pending(\s|$)/.test(part.trim()), fl ? fl[1].split("|").map(c => c.trim()).filter(Boolean) : []] as [string, boolean, string[]]] : []; });
          rest = rest.replace(tk[0], tk[1]);
        }
        if (/\bunrendered\b/.test(rest)) { v.rendered = false; v.f = "all"; v.p = "all"; }
        if (/\brenders\b/.test(rest.replace(/\([^)]*\)/g, ""))) v.renders = true;
        const c = /\bcatches\(([^)]*)\)/.exec(rest); if (c) v.f = catchOf(c[1]);
        const p = /\bprovides\(([^)]*)\)/.exec(rest); if (p) v.p = p[1].trim() === "*" ? "all" : new Set(p[1].split(",").map(k => absKey(file, k.trim())).filter(Boolean));
        sig.props[fname] = v;
      }
      const index = m[3].indexOf(" calls(");
      const tail = index < 0 ? m[3] : m[3].slice(0, index);
      if (/^\s*made\b/.test(tail)) sig.made = true;   // MO-11j: a JS factory's component, applied as JSX's <X />
      const fl = /\bfails\(([^)]*)\)/.exec(tail); if (fl) sig.own = classesOf(fl[1]).map(c => ({ cls: c, what: `${m![1]}'s root`, at: file.split("/").pop() }));
      const us = /\buses\(([^)]*)\)/.exec(tail); if (us) sig.requires = us[1].split(",").map(k => absKey(file, k.trim()));
      const so = /\bretains\(([^)]*)\)/.exec(tail); if (so) { sig.stored = {}; for (const x of split(so[1], ",")) { const i = x.indexOf(":"); const f0 = x.slice(0, i).trim(); const f = f0 === "...props" ? "*" : f0; const t = x.slice(i + 1).trim(); (sig.stored[f] ??= []).push(t === "module" ? t : absKey(file, t)); } }   // O-3
      sig.shape = contentShapeOf(/\bshape\(([^)]*)\)/.exec(tail)?.[1]);
      if (index >= 0) {
        const raw = m[3].slice(index + 7);
        if (!raw.endsWith(")")) fail("call paths");
        const lists = parseJSON(raw.slice(0, -1), fail);
        if (!Array.isArray(lists) || ![2, 3].includes(lists.length)) fail("call paths");
        const [calls, provided, io] = (lists as unknown[]).map(xs => checkedPaths(xs, fail).map(([k, ...p]) => {
          if (k === undefined) fail("call paths");
          return [k ? absKey(file, k) : "", ...p];
        }));
        if (calls.length) sig.calls = calls;
        if (provided.length) sig.providedActions = provided;
        if (io?.length) sig.providedIo = io;
      }
      if (borrows) sig.borrows = borrows;
      exports.set(m[1], { kind: "comp", sig }); return;
    }
    if ((m = /^([A-Za-z_$][\w$]*)\s*(?::\s*(.*))?$/.exec(s))) { const [r, actions] = readActions(m[2] ?? "", fail); exports.set(m[1], { kind: "eq", rows: r.rows.filter(x => x !== "io"), fails: r.fails, io: r.rows.includes("io"), value: actions.length ? V.legacy(actions) : value }); return; }
    fail("not an export");
  });
  for (const x of exports.values()) mapErrors(x, key => absKey(file, key.replaceAll("%7C", "|").replaceAll("%29", ")").replaceAll("%28", "(").replaceAll("%20", " ").replaceAll("%25", "%")));
  return { file, exports, origins };
}
