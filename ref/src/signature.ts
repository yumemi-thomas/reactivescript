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
// is checked at the application. `drops(["click"])` names the props it calls where what the call answers is dropped (a handler,
// a statement), so a rejecting action given there is REJECTION_DROPPED at the application (G7). Context keys are paths relative
// to the signature's own module.
import { mapNeed, needParts, quotedEnd, UNLESS } from "./parse.ts";
import { CHANGES } from "./uses.ts";
import * as V from "./value.ts";
import * as P from "./places.ts";
import type { ModSig, ExportSig, CompSig, TypeViews } from "./check.ts";
import { EMPTY_SHAPE, type Shape } from "./content.ts";

type Catch = Set<string> | "all";
const HOLD = "$hold";
const cls = (c: Catch) => c === "all" ? "*" : c.size ? [...c].sort().join(" | ") : "nothing";
const rows = (r: string[], fails: string[]) => [...["io", "fixed", "pending", "lane", "first", "absent", "client", "seeded"].filter(x => r.includes(x)), ...(fails.length ? [`fails(${[...fails].sort().join(" | ")})`] : [])].join(" ");
const dir = (p: string) => p.split("/").slice(0, -1).join("/");
/** A prop as a row names it: `...props` for a spread, and in quotes where its characters are the rows' own (`"a;b"`). */
const propText = (f: string) => f === "*" ? "...props" : /^(?!\.\.\.)(?:[\w$.-]|[^\0-\x7f\s])+$/u.test(f) ? f : JSON.stringify(f);
/** O-3: the props a component stores where they outlive it, and where. */
const retainsText = (file: string, st?: Record<string, string[]>) => {
  const xs = Object.entries(st ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([f, ts]) => ts.map(t => `${propText(f)}: ${t === "module" ? t : relKey(file, t)}`));
  return xs.length ? ` retains(${xs.join(", ")})` : "";
};
/** A context key relative to the module whose signature names it (`./theme.rx#theme`). */
function relKey(from: string, key: string): string {
  if (key === "$first") return "first";
  if (key === HOLD) return "loading";
  const [path, name] = [key.slice(0, key.lastIndexOf("#")), key.slice(key.lastIndexOf("#") + 1)];
  const a = dir(from).split("/").filter(Boolean), b = path.split("/").filter(Boolean); let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.length - i; const rel = (up ? "../".repeat(up) : "./") + b.slice(i).join("/");
  return `${path.startsWith("/") === from.startsWith("/") ? rel : path}#${name}`;
}
function absoluteKey(from: string, rel: string): string {
  if (rel === "first") return "$first";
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
    case "eq": { const r = rows([...(x.io ? ["io"] : []), ...(x.fixed ? ["fixed"] : []), ...x.rows], x.fails); return `export ${name}${r ? `: ${r}` : ""}`; }   // fixed (E-5a, 2026-12-14): an export that never changes
    case "fn": { const r = rows(x.rows, x.fails); return `export pure fn ${name}${x.tparams ?? ""}(${x.params.map(p => (p.ref ? "ref " : p.rest ? "..." : "") + p.name + (p.optional ? "?" : "") + (p.type ? `: ${p.type}` : "")).join(", ")})${r ? `: ${r}` : ""}${x.rejects.length ? ` rejects(${x.rejects.join(" | ")})` : ""}${x.instantiating ? " instantiates" : ""}${x.needs?.length ? ` uses(${x.needs.map(k => mapNeed(k, k => relKey(file, k))).join(", ")})` : ""}`; }
    case "server": return `export server ${x.io ? "" : "pure "}fn ${name}(${x.params.join(", ")})${x.rejects.length ? ` rejects(${[...x.rejects].sort().join(" | ")})` : ""}`;
    case "action": return `export action ${name}` + (x.params ? `(${x.params.join(", ")})` : "") + (x.rejects?.length ? ` rejects(${[...x.rejects].sort().join(" | ")})` : "");   // G7
    case "errclass": return `export error ${name}(${x.params.join(", ")})`;
    case "type": return `export type ${name}` + (x.views.render || x.views.plain || x.views.slots.length || x.views.component || x.views.data ? ` views(${JSON.stringify(x.views)})` : "");
    case "context": { const t = [x.source ? "source" : "", rows(x.rows, x.fails), x.type ?? ""].filter(Boolean).join(" "); return `export context ${name}${t ? `: ${t}` : ""}${x.dflt ? " = …" : ""}`; }
    case "comp": {
      const s = x.sig;
      const props = Object.entries(s.props).map(([f, v]) => {
        const parts: string[] = [];
        if (v.render) parts.push("view" + (v.optional ? "?" : "") + (v.plain ? "|static" : ""));
        if (v.syncResult) parts.push("syncResult");
        if (v.renders) parts.push("renders");                                                // MO-11o: it renders what the prop's value carries
        if (v.takes?.length) parts.push(`takes(${v.takes.map(([p, holds, fails]) => `${propText(p)}${holds ? " pending" : ""}${fails.length ? ` fails(${fails.join(" | ")})` : ""}`).join(", ")})`);   // MO-10f: the fields it reads as ones that hold or fail
        if (!v.rendered) parts.push("unrendered");
        else {
          if (!(v.f instanceof Set && v.f.size === 0)) parts.push(`catches(${cls(v.f)})`);
          if (!(v.p instanceof Set && v.p.size === 0)) parts.push(`provides(${v.p === "all" ? "*" : [...v.p].map(k => relKey(file, k)).join(", ")})`);
        }
        if (v.action) parts.push(`action ${v.action.name} catches(${cls(v.action.f)})${v.action.clicked ? " clicked" : ""}`);
        return `${propText(f)}${parts.length ? `: ${parts.join(" ")}` : ""}`;
      });
      const own = [...new Set(s.own.map(o => o.cls))];
      const paths = (ps?: string[][]) => ps?.map(([k, ...p]) => [k ? relKey(file, k) : "", ...p]) ?? [];
      return `export component ${name}(props: ${props.length ? `{ ${props.join("; ")} }` : "{}"})${s.made ? " made" : ""}${s.outlet ? " outlet" : ""}${own.length ? ` fails(${own.sort().join(" | ")})` : ""}${s.requires.length ? ` uses(${s.requires.map(k => relKey(file, k)).join(", ")})` : ""}${retainsText(file, s.stored)}${shapeText(s.shape)}${s.calls?.length || s.providedActions?.length || s.providedIo?.length ? ` calls(${JSON.stringify([paths(s.calls), paths(s.providedActions), ...(s.providedIo?.length ? [paths(s.providedIo)] : [])])})` : ""}${s.providedAwaits?.length ? ` awaits(${JSON.stringify(paths(s.providedAwaits))})` : ""}${s.forwards?.length ? ` forwards(${JSON.stringify(s.forwards.map(([f, t]) => [paths([f])[0], paths([t])[0]]))})` : ""}${s.changes?.length ? ` changes(${JSON.stringify(s.changes)})` : ""}${s.runs?.length ? ` runs(${JSON.stringify(s.runs)})` : ""}${s.gives?.length ? ` gives(${JSON.stringify(s.gives)})` : ""}${s.nowait?.length ? ` nowait(${JSON.stringify(paths(s.nowait))})` : ""}${s.pends?.length ? ` pends(${JSON.stringify(s.pends)})` : ""}${s.drops?.length ? ` drops(${JSON.stringify(s.drops)})` : ""}${s.drafts?.length ? ` drafts(${JSON.stringify(s.drafts)})` : ""}`;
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
    if (v.needs) v.needs = v.needs.map(k => mapNeed(k, key));   // MO-12e: the key, not its `unless`
    if (v.writes) v.writes = v.writes.map(key);
    if (v.sources) v.sources = v.sources.map(([k, ...p]) => [key(k), ...p]);
    if (v.stores) v.stores = v.stores.map(([at, [k, ...p]]) => [at, [k === V.CALLED ? k : key(k), ...p]]);
    if (v.fails) v.fails = v.fails.map(key);
    if (v.promise) v.promise = v.promise.map(key);
    if (v.rejects) v.rejects = v.rejects.map(key);                // G7: an alias's or a result's rejection classes move too
    if (v.reads) v.reads = v.reads.map(k => typeof k === "string" ? key(k) : "peek" in k ? { peek: key(k.peek) } : "watch" in k ? { watch: key(k.watch) } : k);
    const places = [...(v.args ?? [])];
    for (const r of v.reads ?? []) if (Array.isArray(r)) {
      if (r.length === 3) places.push(r);
      else { contexts(r[0]); r[1].forEach(a => { if (typeof a !== "number") contexts(a); }); }
    }
    for (const [, arg] of places) if (typeof arg === "object" && "context" in arg && !mapped.has(arg)) {
      mapped.add(arg);
      arg.context = key(arg.context);
    }
    for (const [, field] of v.fields ?? []) contexts(field);
    if (v.result) contexts(v.result);
    for (const [f, args, mode] of [...(v.runs ?? []), ...(v.adapters ?? []), ...(v.answers ?? [])]) {
      if (typeof mode === "object" && "catch" in mode && !mapped.has(mode)) {
        mapped.add(mode);
        mode.catch = mode.catch.map(key);
      }
      contexts(f);
      args.forEach(a => { if (typeof a !== "number") contexts(a); });
    }
  };
  if ("value" in x && x.value) contexts(x.value);
  if ("state" in x && x.state) x.state = P.mapKeys(x.state, k => k.startsWith(P.USE) ? P.USE + key(k.slice(P.USE.length)) : key(k));
  if (x.kind === "fn" || x.kind === "server") { if (x.asks) x.asks = x.asks.map(k => k === "*" ? k : key(k)); if (x.updates) x.updates = x.updates.map(key); }
  if (x.kind === "action" && x.writes) x.writes = x.writes.map(key);
  if (x.kind === "action" && x.stores) x.stores = x.stores.map(([at, [k, ...p]]) => [at, [key(k), ...p]]);
  if ("fails" in x) x.fails = x.fails.map(key);
  if ("rejects" in x && x.rejects) x.rejects = x.rejects.map(key);
  if (x.kind === "comp") {
    const at = (k: string) => k.startsWith(P.USE) ? P.USE + key(k.slice(P.USE.length)) : key(k);
    if (x.sig.changes) x.sig.changes = x.sig.changes.map(c => P.mapCrossing(c, at));
    for (const r of x.sig.runs ?? []) { r.updates?.forEach(u => { u[0] = key(u[0]); }); if (r.asks) r.asks = r.asks.map(k => k === "*" ? k : key(k)); }
    if (x.sig.gives) x.sig.gives = x.sig.gives.map(([k, s]) => [key(k), P.mapKeys(s, at)]);
    for (const o of x.sig.own) o.cls = key(o.cls);
    for (const p of Object.values(x.sig.props)) {
      p.f = catches(p.f);
      if (p.action) p.action.f = catches(p.action.f);
      for (const t of p.takes ?? []) t[2] = t[2].map(key);
    }
  }
}

/** Version 4 retains first load, forwarding, cleanup and write contracts; 5 (2026-12-17) the arguments an action calls before
 *  its call ends (`invokes`), and relays through a parameter's field: an older signature is silent on both; 6 (2026-12-18)
 *  \`invokes\` on a closure in a value row (\`export apply = (f) => f()\`, a record's field, a fn's result): a version 5
 *  signature is silent on it, and would read as calling nothing; 7 (2026-12-18) the field path a parameter is called at
 *  (\`invokes([[0,["k"]]])\`, a relay's \`[r,p,a,["send"]]\`); a version 6 signature, which calls the whole parameter there, is
 *  rebuilt (STALE_PACKAGE) like any other version; 8 (2026-12-18, follow-ups 2) what an action answers, as far as calling it
 *  goes (\`value({"result":…})\`, \`return o.k\`), and what an exported source may hold there (its writes' callables, opaque where
 *  given from elsewhere): a version 7 signature is silent on both; 9 (2026-12-18, follow-ups 3) whether an exported type is
 *  data (\`views({"data":true})\`) and the parameters a fn or action declares as data (\`data([1])\`): a version 8 signature is
 *  silent on both, and would read every imported type as possibly a function; 10 (2026-12-19) \`invokes\` says all a call runs
 *  of what it is given, with what calling that answers (\`"**"\`) and each argument of a rest parameter (\`"..."\`), in place of
 *  \`passes\` and \`hands\`; \`keeps\` and a relay's argument may be a part of a parameter (\`keeps([[0,["()"]]])\`); a value says
 *  which sources of an instance it reads (\`reads\`) and whether TypeScript's type of it may hold \`any\` (\`any\`), and a data
 *  type its fields or literals. */
// Version 12 requires the complete cyclic source summaries for C-3 and O-4.
// Version 13 says which list methods were taken as the built-in ones (`"list"` runs): version 12 is silent on them.
// Version 14 says where an action stores its arguments (`stores`) and which sources a value was read from (`sources`).
// Version 15 says both, and `calls`, where a source or a prop is declared as a record or a list too; and a call that may
// happen (`"may"`): by a JS function's answer, or by an action with its own parameters, with what such a call `stores`.
// A path may hold `GIVEN`: any part of the value there, for an answer whose type does not say which.
// Version 16 says which sources an action writes or guesses in its
// caller's change (`joins`): version 15 is silent on them. `strays` says that one that awaits also
// starts work it does not wait for. `state` says where in its module's sources an export stands, what it reads there and what a
// call writes there in its caller's change.
export const VERSION = "16";

// Version 12. Intern complete repeated nodes in postorder. Decode to a
// tree before localizing module keys, with a budget for every use of a
// row, including repeated ones. See signature.rs.
type NodeRow = [V.Value, [string, number][], number | null];
const utf8 = new TextEncoder();
function valueText(value: V.Value): string {
  const v = V.canonical(value), plain = JSON.stringify(v);
  if (plain.length < 128 || !plain.includes('"cycles"')) return plain;
  const bytes = utf8.encode(plain).length;
  if (bytes < 512 || bytes > 524288) return plain;
  const rows = new Map<string, number>();
  let left = V.CALL_LIMIT;
  function intern(v: V.Value, depth: number): number {
    if (depth > 32 || --left < 0) { left = -1; return -1; }
    const { fields, result, ...own } = v;
    const row = JSON.stringify([own, (fields ?? []).map(([k,f]) => [k, intern(f, depth + 1)]), result ? intern(result, depth + 1) : null]);
    if (!rows.has(row)) rows.set(row, rows.size);
    return rows.get(row)!;
  }
  intern(v, 0);
  const compact = "[" + [...rows.keys()].join(",") + "]";
  return left >= 0 && utf8.encode(compact).length < bytes ? compact : plain;
}

function readValue(raw: unknown, fail: (s: string) => never): V.Value {
  if (!Array.isArray(raw)) return V.decode(raw, fail);
  const invalid = () => fail("value signature");
  if (!raw.length || raw.length > V.CALL_LIMIT) return invalid();
  const rows: NodeRow[] = raw.map(row => {
    if (!Array.isArray(row) || row.length !== 3 || !Array.isArray(row[1])) return invalid();
    const own = V.decode(row[0], fail);
    if (own.fields || own.result || row[1].some(f => !Array.isArray(f) || f.length !== 2 || typeof f[0] !== "string")) return invalid();
    return [own, row[1], row[2]];
  });
  const costs = rows.map(r => utf8.encode(JSON.stringify(r)).length), seen = new Set<number>();
  let left = V.CALL_LIMIT, bytes = 1 << 20;
  function expand(i: number, end: number, depth: number): V.Value {
    if (!Number.isSafeInteger(i) || i < 0 || i >= end || depth > 32 || --left < 0 || (bytes -= costs[i]) < 0) return invalid();
    seen.add(i);
    const [own, fields, result] = rows[i], v = structuredClone(own);
    if (fields.length) v.fields = fields.map(([k,j]) => [k, expand(j, i, depth + 1)]);
    if (result !== null) v.result = expand(result, i, depth + 1);
    return v;
  }
  const value = expand(rows.length - 1, rows.length, 0);
  return seen.size === rows.length ? value : invalid();
}

export function printSignature(sig: ModSig): string {
  const out = [`// ${sig.file.split("/").pop()} — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=${VERSION}`];
  for (const [n, x] of sig.exports) {
    const views = sig.types?.get(n);
    if (views && x.kind !== "type") out.push(line(sig.file, n, { kind: "type", views }));
    const printed = structuredClone(x);
    const v = "value" in printed ? printed.value : undefined;
    const ops = x.kind === "comp" ? x.sig.borrows : x.kind === "fn" ? x.borrows : undefined;
    const borrow = ops?.length ? ` borrows(${JSON.stringify(ops)})` : "";
    mapErrors(printed, key => relKey(sig.file, key).replaceAll("%", "%25").replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29").replaceAll("|", "%7C"));
    // O-4a
    const kept = (x.kind === "fn" || x.kind === "action") && x.keeps?.length ? ` keeps(${JSON.stringify(x.keeps)})`
      : x.kind === "comp" && x.sig.lends && Object.keys(x.sig.lends).length ? ` lends(${JSON.stringify(Object.fromEntries(Object.entries(x.sig.lends).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))})` : "";
    // C-3, O-4b (2026-12-18, follow-ups 3): the parameters declared as data
    const data = (x.kind === "fn" || x.kind === "action") && x.data?.length ? ` data(${JSON.stringify(x.data)})` : "";
    // O-4b
    const relayed = (x.kind === "fn" || x.kind === "action") && x.relays?.length ? ` relays(${JSON.stringify(x.relays)})` : "";
    // C-3 (2026-12-17)
    const invoked = (x.kind === "fn" || x.kind === "action") && x.invokes?.length ? ` invokes(${JSON.stringify(x.invokes)})` : "";
    // AC-1h
    const writes = printed.kind === "action" && printed.writes?.length ? " writes(" + JSON.stringify(printed.writes) + ")" : "";
    // IO-2 (2026-12-21)
    const stored = printed.kind === "action" && printed.stores?.length ? ` stores(${JSON.stringify(printed.stores)})` : "";
    const waits = x.kind === "action" ? (x.awaits ? " awaits" : "") + (x.strays ? " strays" : "") + (x.joins?.length ? ` joins(${JSON.stringify(x.joins)})` : "") + (x.nowait?.length ? ` nowait(${JSON.stringify(x.nowait)})` : "") : "";
    // W-1a
    const changed = (x.kind === "fn" || x.kind === "action") && x.mutates?.length ? ` mutates(${JSON.stringify(x.mutates)})` : "";
    const lists = (x.kind === "fn" || x.kind === "action") && x.lists?.length ? ` lists(${JSON.stringify(x.lists)})` : "";
    const records = "records" in x && x.records?.length ? ` records(${JSON.stringify(x.records)})` : "";
    // R-f-6a
    const paths = (word: string, xs: [number, string[]][] | undefined) => xs?.length ? ` ${word}(${JSON.stringify(xs.map(([i, p]) => [i, ...p].join(".")))})` : "";
    const accepted = x.kind === "fn" || x.kind === "action" ? paths("accepts", x.accepts) + paths("answers", x.answers) : "";
    // AC-1d (2026-12-23)
    const state = "state" in printed && printed.state ? ` state(${JSON.stringify(printed.state)})` : "";
    // AC-4b (2026-12-23): the declared JS questions a call of it asks, `*` what is not read here, and those it may put out of date
    const page = (printed.kind === "fn" || printed.kind === "eq") && printed.page?.length ? ` page(${JSON.stringify(printed.page)})` : "";   // SF-3
    const asked = printed.kind === "fn" || printed.kind === "server" ? (printed.asks?.length ? ` asks(${JSON.stringify(printed.asks)})` : "") + (printed.updates?.length ? ` updates(${JSON.stringify(printed.updates)})` : "") : "";
    const text = line(sig.file, n, printed) + (v && !V.empty(v) ? ` value(${valueText(v)})` : "") + borrow + kept + data + relayed + invoked + writes + stored + waits + changed + lists + records + accepted + state + page + asked;
    // One physical row per export. Preserve significant newlines in TS types.
    out.push(/[\r\n]|\s\/\//.test(text) ? "export " + JSON.stringify(text.slice(7)).replaceAll("/", "\\/") : text);
    const origin = sig.origins?.get(n);
    if (origin && (x.kind === "errclass" || origin[0] !== sig.file + "#" + n)) out.push("origin " + JSON.stringify([n, relKey(sig.file, origin[0]), origin[1]]));
  }
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------- reading it back (MO-9)
export class SignatureError extends Error { name = "SignatureError"; }
const classesOf = (s: string): string[] => s.split("|").map(x => x.trim()).filter(x => x && x !== "nothing");
const catchOf = (s: string): Catch => s.trim() === "*" ? "all" : new Set(classesOf(s));
type Fail = (msg: string) => never;
function parseJSON(text: string, fail: Fail, what = "action paths"): unknown {
  try { return JSON.parse(text); } catch { fail(what); }
}
function checkedPaths(paths: unknown, fail: Fail): string[][] {
  if (!Array.isArray(paths) || !paths.every(p => Array.isArray(p) && p.every(k => typeof k === "string"))) fail("action paths");
  return paths;
}
/** SV-7d's words, `roots p div; closes-p; children-at div` (MO-9b; a JS component's, MO-11a). */
export function contentShapeOf(s: string | undefined): Shape {
  if (!s) return { ...EMPTY_SHAPE, roots: [], childrenAt: [] };
  const sh: Shape = { roots: [], closesP: false, a: false, form: false, childrenAt: [] };
  for (const p of s.split(";").map(x => x.trim()).filter(Boolean)) {
    const [w, ...rest] = p.split(/\s+/);
    if (rest.length && ["closes-p", "a", "form"].includes(w)) throw new SignatureError(`shape: ${p}`);
    if (w === "roots") sh.roots = rest; else if (w === "closes-p") sh.closesP = true; else if (w === "a") sh.a = true; else if (w === "form") sh.form = true;
    else if (w === "children-at") sh.childrenAt.push(rest); else throw new SignatureError(`shape: ${p}`);
  }
  return sh;
}

/** One token of an export: a name, a literal, spaces, or a character that stands alone; `shut`, for a bracket, is where the one
 *  that closes it stands. */
interface Tok { s: string; at: number; shut?: number }
const OPEN = "([{<", SHUT = ")]}>";
/** A printed relative path is one token through its #. Don't span two clauses when the first
 *  lacks a key: an open after an unmatched close starts another clause. */
function pathEnd(src: string, at: number): number | null {
  if (!src.startsWith("./", at) && !src.startsWith("../", at)) return null;
  if (!/[(:|,/]$/.test(src.slice(0, at).trimEnd())) return null;
  const end = src.indexOf("#", at);
  if (end < 0 || !src.endsWith(".rx", end)) return null;
  let depth = 0;
  for (let i = at; i < end; i++) {
    if (src[i] === "(") { if (depth < 0) return null; depth++; }
    if (src[i] === ")") depth--;
  }
  return end + 1;
}
/** Literals and paths are whole, so what one spells is never a bracket or a word. */
function lex(src: string): Tok[] {
  const out: Tok[] = [], open: Record<string, Tok[]> = { "(": [], "[": [], "{": [] };
  for (let at = 0; at < src.length; ) {
    const path = /[\p{Alphabetic}\p{N}_$.-]$/u.test(src.slice(Math.max(0, at - 2), at));
    const end = "\"'`".includes(src[at]) && !path ? quotedEnd(src, at, []) : pathEnd(src, at);
    const t: Tok = { s: src.slice(at, end ?? at + /^(?:[\w$]+|\s+|\/\/[^\n]*\n|\/\*.*?(?:\*\/|$)|=>|:=|.)/su.exec(src.slice(at))![0].length), at };
    if (Object.hasOwn(open, t.s)) open[t.s].push(t); else if (t.s.length === 1 && ")]}".includes(t.s)) { const o = open[OPEN[SHUT.indexOf(t.s)]].pop(); if (o) o.shut = at; }
    out.push(t); at += t.s.length;
  }
  return out;
}
const text = (ts: Tok[]) => ts.map(t => t.s).join("");
const blank = (t: Tok | undefined) => t !== undefined && t.s.trim() === "";
/** Tokens read from the left: each part where it stands, and what is left over is an error. */
class Tokens {
  ts: Tok[]; i = 0;
  constructor(ts: Tok[]) { this.ts = ts; }
  get next(): string { while (blank(this.ts[this.i])) this.i++; return this.ts[this.i]?.s ?? ""; }
  get done() { return this.next === ""; }
  eat(s: string) { const yes = this.next === s; if (yes) this.i++; return yes; }
  name(): string | undefined { return /^[A-Za-z_$]/.test(this.next) && /^[\w$]+$/.test(this.next) ? this.ts[this.i++].s : undefined; }
  /** The bracket here, and what it holds. */
  group(open: string): Tokens | undefined {
    if (this.next !== open) return undefined;
    const { shut } = this.ts[this.i], end = this.ts.findIndex(t => t.at === shut); if (end < 0) return undefined;
    const held = this.ts.slice(this.i + 1, end); this.i = end + 1; return new Tokens(held);
  }
  /** `word(…)`: what it holds. */
  row(word: string): Tokens | undefined {
    const at = this.i; if (!this.eat(word)) return undefined;
    const held = this.group("("); if (!held) this.i = at; return held;
  }
  /** Up to the first token at the top that `stops`, where `<` is a bracket (TypeScript's); a literal that never closes
   *  takes the rest. */
  typed(stops: (t: string) => boolean): Tok[] {
    const from = this.i; let depth = 0;
    for (; this.i < this.ts.length; this.i++) { const { s } = this.ts[this.i]; if (/^["'`]$/.test(s)) { this.i = this.ts.length; break; } if (depth === 0 && stops(s)) break; if (s.length === 1) depth += OPEN.includes(s) ? 1 : SHUT.includes(s) ? -1 : 0; }
    return this.ts.slice(from, this.i);
  }
  /** The bracket here with what it holds, as TypeScript. */
  bracket(): Tok[] | undefined {
    if (!this.next || !OPEN.includes(this.next)) return undefined;
    const from = this.i++; this.typed(s => s.length === 1 && SHUT.includes(s));
    return this.i < this.ts.length ? this.ts.slice(from, ++this.i) : undefined;
  }
  /** Everything up to the next of `stops`, outside `(…)`. */
  upto(stops: (t: string) => boolean): string {
    let out = ""; while (this.i < this.ts.length && !stops(this.ts[this.i].s)) { const t = this.ts[this.i]; const held = t.s === "(" ? this.group("(") : undefined; out += held ? `(${text(held.ts)})` : t.s; if (!held) this.i++; }
    return out;
  }
  /** The rows a type starts with, R-13: `fails(…)` once. */
  rows(): { rows: string[]; fails: string[] } {
    const rows: string[] = []; let fails: string[] | undefined;
    for (;;) {
      const word = this.next, after = this.ts[this.i + 1];
      if (["io", "fixed", "pending", "lane", "first", "absent", "client", "seeded"].includes(word) && (!after || blank(after) || ["=", ":", ":="].includes(after.s))) { rows.push(word); this.i++; continue; }
      const f = fails ? undefined : this.row("fails"); if (!f) return { rows, fails: fails ?? [] };
      fails = classesOf(text(f.ts));
    }
  }
  /** A prop, or a path of fields below one (`propText`). */
  prop(fail: Fail): string {
    if (this.next.startsWith('"')) return parseJSON(this.ts[this.i++].s, fail, "a prop's name") as string;
    let name = ""; while (this.i < this.ts.length && !blank(this.ts[this.i]) && !/^[:;,(){}]/.test(this.ts[this.i].s)) name += this.ts[this.i++].s;
    return name === "...props" ? "*" : name || fail("a prop's name");
  }
  /** A context's key (`./theme.rx#theme`, `loading`) or a list's other word (`module`), up to a comma: a path goes on to its
   *  `#name`, whatever the folders in it are called. */
  key(fail: Fail): string {
    let key = ""; for (; this.i < this.ts.length; this.i++) { const { s } = this.ts[this.i]; if (s === "," && (!key.includes("/") || key.includes("#"))) break; key += s; }
    key = key.trim(); return key.includes("#") || ["loading", "first", "module"].includes(key) ? key : fail("a context's key");
  }
  each<T>(one: (r: Tokens) => T, fail: Fail): T[] {
    const out: T[] = []; while (!this.done) { out.push(one(this)); if (!this.eat(",")) break; }
    if (!this.done) fail("a list"); return out;
  }
  keys(fail: Fail): string[] { return this.each(r => r.key(fail), fail); }
  /** The names of an action's, an error's or a server fn's parameters, with the `?` of one that may be left out. */
  names(fail: Fail): string[] { return this.each(r => (r.name() ?? fail("a list")) + (r.eat("?") ? "?" : ""), fail); }
  near(): string { return this.done ? "at the end" : `near '${[...text(this.ts.slice(this.i))].slice(0, 20).join("")}'`; }
}

type Kind = "type" | "action" | "error" | "source" | "context" | "component" | "server" | "server pure" | "pure" | "eq";
const KINDS: string[] = ["type", "action", "error", "source", "context", "component"];
const WHOSE: Record<Kind, string> = { type: "a type's", action: "an action's", error: "an error's", source: "a source's", context: "a context's", component: "a component's", server: "a server fn's", "server pure": "a server fn's", pure: "a fn's", eq: "an equation's" };
/** What an export is, and its name. A value may have a kind's name (`export source: pending`), and one that has rows a word's
 *  (`export source value({…})`). */
function kindOf(r: Tokens): [Kind, string] | undefined {
  const word = r.name(), after = r.i; if (word === undefined) return undefined;
  let kind: Kind | undefined = KINDS.includes(word) ? word as Kind : undefined;
  if (word === "pure" && r.eat("fn")) kind = "pure";
  if (word === "server") { const pure = r.eat("pure"); if (r.eat("fn")) kind = pure ? "server pure" : "server"; }
  const name = kind && r.name();
  if (kind && name && !(r.ts[r.i]?.s === "(" && /^[{[]$/.test(r.ts[r.i + 1]?.s ?? ""))) return [kind, name];
  r.i = after; return ["eq", word];
}

/** AC-4b: a component's run, as `runs` says it. */
const propRun = (x: unknown): boolean => {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const { calls, updates, asks, used, ...more } = x as Record<string, unknown>, some = (xs: unknown, ok: (x: unknown) => boolean) => Array.isArray(xs) && xs.length > 0 && xs.every(ok), text = (x: unknown) => typeof x === "string" && x !== "", row = (x: unknown) => typeof x === "string" && x.includes("#");
  return !Object.keys(more).length && some(calls, text) && (updates === undefined || some(updates, u => Array.isArray(u) && u.length === 2 && row(u[0]) && text(u[1]))) && (asks === undefined || some(asks, k => k === "*" || row(k))) && (used === undefined || used === true);
};
/** The rows that may stand after a declaration and who may have them, ` word(<json>)` (and an action's bare ` awaits` and ` strays`, true).
 *  `actions`, an older printer's for `value`, is read still (MO-9b). */
const ROWS: Record<string, Kind[]> = {
  records: ["source", "eq", "pure"], lists: ["pure", "action"], writes: ["action"], stores: ["action"], invokes: ["pure", "action"], data: ["pure", "action"], answers: ["pure", "action"], accepts: ["pure", "action"], relays: ["pure", "action"], keeps: ["pure", "action"], mutates: ["pure", "action"], nowait: ["action", "component"], joins: ["action"], strays: ["action"], awaits: ["action", "component"],
  page: ["eq", "pure"], asks: ["pure", "server", "server pure"], updates: ["pure", "server", "server pure"], state: ["eq", "pure", "action", "context"], borrows: ["pure", "component"], value: ["source", "eq", "pure", "action", "context"], actions: ["eq", "context"], lends: ["component"], drops: ["component"], pends: ["component"], drafts: ["component"], forwards: ["component"], calls: ["component"], changes: ["component"], runs: ["component"], gives: ["component"],
};
/** Takes them out of what follows the name: a row stands outside every bracket, so one that a type spells stays in it. */
function rowsOf(r: Tokens, kind: Kind, fail: Fail): Map<string, unknown> {
  const rows = new Map<string, unknown>(), rest = r.ts.slice(0, r.i); let depth = 0;
  for (let i = r.i; i < r.ts.length; i++) {
    const t = r.ts[i], word = r.ts[i + 1], after = r.ts[i + 2];
    if (t.s.length === 1 && "([{".includes(t.s)) depth++; else if (t.s.length === 1 && ")]}".includes(t.s)) depth--;
    const bare = (word?.s === "awaits" || word?.s === "strays") && (!after || blank(after));
    if (depth || !blank(t) || !word || !Object.hasOwn(ROWS, word.s) || !bare && after?.s !== "(") { rest.push(t); continue; }
    let data: unknown = true;
    if (!bare) {
      const close = r.ts.findIndex(x => x.at === after.shut); if (close < 0) fail("a row's value");
      data = parseJSON(text(r.ts.slice(i + 3, close)), fail, "a row's value"); i = close;
    } else i++;
    if (rows.has(word.s)) fail("a row written twice");
    rows.set(word.s, data);
    if (t.s.length > 1) rest.push({ s: t.s.slice(1), at: t.at });
  }
  for (const word of rows.keys()) if (!ROWS[word].includes(kind) || (word === "awaits" || word === "strays") && (rows.get(word) === true) !== (kind === "action")) fail("not an export");
  r.ts = rest; return rows;
}
/** Each export's rows as printed, by name: what an importer of it depends on. The crate's `export_rows`. */
export function signatureRows(src: string): Map<string, string> {
  const lines = src.split("\n"), out = new Map<string, string>();
  const json = (s: string): unknown => { try { return JSON.parse(s); } catch { return undefined; } };
  const links = lines.filter(l => l.startsWith("// rx-link ")).flatMap(l => { const x = json(l.slice(11)); return Array.isArray(x) && Array.isArray(x[1]) ? [x as [string, string[]]] : []; });
  for (const raw of lines) {
    const t = rowLine(raw); let name: string, s: string;
    if (t.startsWith("origin ")) { const data = json(t.slice(7)); if (!Array.isArray(data)) continue; name = data[0]; s = "origin " + data[1]; }
    else if (t.startsWith("export ")) {
      s = t.slice(7).trim(); if (s.startsWith('"')) { const quoted = json(s); if (typeof quoted === "string") s = quoted; }
      const x = kindOf(new Tokens(lex(s))); if (!x) continue; name = x[1];
    } else continue;
    for (const [id, specs] of links) s = s.replaceAll(id, () => specs.join(">") + ":");
    out.set(name, (out.get(name) ?? "") + s + "\n");
  }
  return out;
}
/** A line without its comment: ` //` outside a literal, or a line that starts with it. */
function rowLine(raw: string): string {
  if (!raw.includes("//")) return raw.trim();
  const ts = lex(raw), cut = ts.findIndex((t, i) => t.s === "/" && ts[i + 1]?.s === "/" && (i === 0 || blank(ts[i - 1])));
  return text(cut < 0 ? ts : ts.slice(0, cut)).trim();
}
/** A prop's words, up to the `;` after it. */
function propSig(r: Tokens, key: (k: string) => string, refuse: Fail): CompSig["props"][string] {
  const v: CompSig["props"][string] = { f: new Set(), p: new Set(), rendered: true }; let f: Catch | undefined, p: Catch | undefined;
  const fail: Fail = msg => refuse(`${msg} ${r.near()}`);
  const held = (): Tokens => r.group("(") ?? fail("a prop's words");
  const seen = new Set<string>();
  while (!r.done && r.next !== ";") {
    const at = r.i, word = r.upto(t => blank({ s: t, at: 0 }) || t === ";" || t === "(");
    const clause = word.startsWith("view") ? "view" : word;
    if (seen.has(clause)) { r.i = at; fail("a prop's words"); }
    seen.add(clause);
    if (/^view\??(\|static)?$/.test(word)) { v.render = true; v.optional = word.includes("?"); v.plain = word.endsWith("static"); }
    else if (word === "syncResult") v.syncResult = true;
    else if (word === "renders") v.renders = true;
    else if (word === "unrendered") v.rendered = false;
    else if (word === "catches") f = catchOf(text(held().ts));
    else if (word === "provides") { const ks = held(); p = text(ks.ts).trim() === "*" ? "all" : new Set(ks.keys(fail).map(key)); }
    else if (word === "takes") v.takes = held().each(t => [t.prop(fail), t.eat("pending"), classesOf(text(t.row("fails")?.ts ?? []))], fail);   // `takes(data pending fails(Error), result.more pending)`
    else if (word === "action") {   // one with no name of its own is described: `action inferred here (AC-1b: it writes and awaits) catches(…)`
      const said = r.upto(t => t === "catches" || t === ";"), name = said.trim().replace(/\s+/g, " "), c = r.row("catches");
      if (!name || !c || /["'`]$/.test(said)) fail("a prop's words");
      v.action = { f: catchOf(text(c!.ts)), name, ...(r.eat("clicked") && { clicked: true as const }) };   // R-f-6: read as the click runs, and not where it does not say so
    } else { r.i = at; fail("a prop's words"); }
  }
  if (!v.rendered) { v.f = "all"; v.p = "all"; }
  if (f) v.f = f; if (p) v.p = p;
  return v;
}

/** A `.d.rx` printed for (or written as) an `.rx` module's signature, read in place of the module. `file` is the `.rx`
 *  module's path: context keys are its, and relative keys resolve against it. */
export function parseSignature(src: string, file: string, links?: Map<string, string>): ModSig {
  const header = src.split("\n", 1)[0];
  const generated = header.startsWith("// ") && header.includes("signature (09-modules MO-3)");
  const version = generated && /rx-signature=(\S+)/.exec(header)?.[1];
  if (version && version !== VERSION) throw new SignatureError(`${file}: its signature was printed by another version of the compiler (rx-signature=${version}, this one reads ${VERSION}): rebuild the package with rxc build --lib, or install the compiler it was built with`);
  const absKey = (from: string, key: string) => {
    if (links) {
      for (const [prefix, target] of links) if (key.startsWith(prefix)) {
        const rest = key.slice(prefix.length);
        return rest.startsWith("#") ? target + rest : absoluteKey(target, "./" + rest);
      }
      const missing = /^rxdep[0-9]+\//.exec(key);
      if (missing) throw new SignatureError(file + ": missing package link " + missing[0]);
    }
    return absoluteKey(from, key);
  };
  const origins = new Map<string, [string, number]>();
  const exports = new Map<string, ExportSig>();
  const types = new Map<string, TypeViews>();
  src.split("\n").forEach((raw, i) => {
    const t = rowLine(raw); if (!t) return;
    const fail: Fail = msg => { throw new SignatureError(`${file.replace(/\.rx$/, ".d.rx")}:${i + 1}: ${msg}: ${t}`); };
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
      const quoted = parseJSON(s, fail, "invalid quoted export");
      if (typeof quoted !== "string") fail("invalid quoted export");
      s = quoted as string;
    }
    const r = new Tokens(lex(s)), [kind, name] = kindOf(r) ?? fail("not an export");
    // The entire generic belongs to TypeScript, even when it spells a row.
    const generics = kind === "pure" && r.next === "<" ? text(r.bracket() ?? fail("a fn's type parameters")) : undefined;
    const rows = rowsOf(r, kind, fail), pure = kind === "pure", action = kind === "action";
    const spare = () => fail(`${WHOSE[kind]} rows ${r.near()}`);
    const position = (i: unknown) => Number.isSafeInteger(i) && (i as number) >= 0;
    const list = <T>(word: string, what: string, ok: (x: unknown) => boolean, empty = false): T[] | undefined => {
      const xs = rows.get(word); if (xs === undefined) return undefined;
      if (!Array.isArray(xs) || !empty && !xs.length || !xs.every(ok)) fail(what);
      return xs as T[];
    };
    const paths = (word: string) => list<string>(word, "accepted arguments", p => typeof p === "string" && /^\d+(\.[^.]+)*$/.test(p))?.map((p): [number, string[]] => { const [i, ...path] = p.split("."); return [Number(i), path]; });
    const answers = paths("answers"), accepts = paths("accepts");
    const lists = list<"return" | number>("lists", "list ownership", p => !action && p === "return" || position(p));
    const nowait = action ? list<number>("nowait", "nowait positions", position) : undefined, awaits = action && rows.has("awaits"), strays = action && rows.has("strays"), joins = action ? list<string>("joins", "shared sources", p => typeof p === "string") : undefined;
    const fieldPath = (p: unknown) => Array.isArray(p) && p.every(k => typeof k === "string");
    // a whole parameter is its position, a part of it `[0, ["k"]]` (2026-12-18); a relay's receiver path stands last
    const records = list<string[]>("records", "record paths", fieldPath);
    const at = (t: unknown): boolean => position(t) || Array.isArray(t) && t.length === 2 && position(t[0]) && fieldPath(t[1]);
    const mkAt = (t: V.At): V.At => V.mkAt(V.atIx(t), V.atPath(t));
    const relays = list<V.Relay>("relays", "relayed arguments", t => Array.isArray(t) && (t.length === 3 || t.length === 4 && fieldPath(t[3])) && position(t[0]) && position(t[1]) && at(t[2]))
      ?.map(t => V.mkRelay(V.relayAt(t), t[1], mkAt(t[2])));
    let mutates = list<V.At>("mutates", "changed arguments", at)?.map(mkAt);
    const keeps = list<V.At>("keeps", "kept arguments", at, true)?.map(mkAt), invokes = list<V.At>("invokes", "called arguments", at)?.map(mkAt);
    const data = list<number>("data", "data arguments", position);
    const lends = rows.get("lends") as Record<string, number[]> | undefined;
    if (rows.has("lends") && (!lends || typeof lends !== "object" || !Object.values(lends).every(xs => Array.isArray(xs) && xs.every(position)))) fail("lent arguments");
    const borrows = rows.has("borrows") ? checkedPaths(rows.get("borrows"), fail) : undefined;
    if (borrows?.some(([prop, first, ...rest]) => !prop || (!first?.startsWith(".") && !(pure && first === "()")) || rest.some((k, i) => !k.startsWith(".") && k !== "()" && !(k === "!" && i === rest.length - 1)))) fail("borrow operations");
    const old = rows.has("actions") ? checkedPaths(rows.get("actions"), fail) : [];
    const value: V.Value = old.length ? V.legacy(old) : rows.has("value") ? readValue(rows.get("value"), fail) : {};
    const state = rows.has("state") ? P.readState(rows.get("state")) ?? fail("places in the module's state") : undefined;
    const rowed = (word: string, star: boolean) => list<string>(word, "declared questions", k => typeof k === "string" && (star && k === "*" || k.includes("#")));
    const asks = rowed("asks", true), updates = rowed("updates", false), asked = { ...(asks && { asks }), ...(updates && { updates }) };
    const page = list<string>("page", "what of its page it reaches", k => typeof k === "string" && k !== "");
    let x: ExportSig;
    if (kind === "type") {
      let views: TypeViews = { render: false, plain: false, slots: [] };
      const written = r.row("views");
      if (written) {
        views = parseJSON(text(written.ts), fail, "type views") as TypeViews;
        if (!views || typeof views.render !== "boolean" || typeof views.plain !== "boolean" || !Array.isArray(views.slots) ||
          !views.slots.every(p => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1]?.optional === "boolean" && typeof p[1]?.plain === "boolean")
          || !(views.data === undefined || Array.isArray(views.data) && views.data.every(k => typeof k === "string"))) fail("type views");
      } else if (["=", "=>", "<"].includes(r.next)) r.i = r.ts.length;   // a type written out is TypeScript's
      if (types.has(name)) fail("duplicate type export");
      types.set(name, views);
      if (!r.done) spare();
      if (!exports.has(name)) exports.set(name, { kind: "type", views });
      return;
    } else if (kind === "action") {
      const wrong: Fail = () => fail("action parameters"), params = r.group("(")?.names(wrong);
      if (params?.some((p, i) => i > 0 && params[i - 1].endsWith("?") && !p.endsWith("?"))) wrong("");
      const rejects = classesOf(text(r.row("rejects")?.ts ?? []));   // G7
      const writes = list<string>("writes", "written sources", x => typeof x === "string" && (x === V.ANY_WRITE || x.includes("#")));   // `*`: any source (a function it was given from elsewhere, C-3)
      const stores = list<[V.At, string[]]>("stores", "stored arguments", x => Array.isArray(x) && x.length === 2 && at(x[0]) && fieldPath(x[1]) && x[1].length > 0)?.map(([t, p]): [V.At, string[]] => [mkAt(t), p]);
      x = { kind: "action", ...(mutates?.length && { mutates }), ...(lists && { lists }), ...(writes?.length && { writes }), ...(stores?.length && { stores }), params, ...(!V.empty(value) && { value }), ...(keeps?.length ? { keeps } : {}), ...(relays?.length ? { relays } : {}), ...(invokes?.length ? { invokes } : {}), ...(data?.length ? { data } : {}), ...(awaits ? { awaits: true } : {}), ...(strays ? { strays: true } : {}), ...(joins?.length ? { joins } : {}), ...(nowait ? { nowait } : {}), ...(rejects.length ? { rejects } : {}), ...(accepts ? { accepts } : {}), ...(answers ? { answers } : {}) };
    } else if (kind === "error") x = { kind: "errclass", params: r.group("(")?.names(() => fail("an error's parameters")) ?? [] };
    else if (kind === "source") {
      const { rows, fails } = r.eat(":") ? r.rows() : { rows: [], fails: [] };
      const question = r.next === "=";
      if (!question && r.next !== ":=") spare();
      r.i++; if (!r.eat("…")) spare();
      x = { kind: "source", ...(records && { records }), value, question, rows, fails };
    } else if (kind === "server" || kind === "server pure") {
      const wrong: Fail = () => fail("a server fn's parameters"), params = r.group("(") ?? wrong("");
      x = { kind: "server", io: kind === "server", params: params.names(wrong), rejects: classesOf(text(r.row("rejects")?.ts ?? [])), ...asked };
    } else if (kind === "pure") {
      const inner = r.next === "(" ? r.bracket() : undefined; if (!inner) fail("a fn's parameters");
      const list = new Tokens(inner!.slice(1, -1)), written: Tokens[] = [];
      while (list.i < list.ts.length) { const p = list.typed(s => s === ","); list.i++; if (text(p).trim()) written.push(new Tokens(p)); }
      const params = written.map((p, i) => {
        const ref = p.eat("ref") && !p.done && p.next !== "?" && p.next !== ":"; if (!ref) p.i = 0;   // a parameter may be called `ref`
        const dots = [1, 2, 3].filter(() => p.eat(".")).length, rest = dots === 3; if (dots % 3) fail("a fn's parameters");
        const name = p.name() ?? fail("a fn's parameters"), optional = p.eat("?"), type = p.eat(":") ? text(p.ts.slice(p.i)).trim() : undefined;
        if (type === undefined ? !p.done : !type) fail("a fn's parameters");
        if (rest && (ref || optional || i + 1 !== written.length)) fail("a final value rest parameter");
        return { name, ref, ...(rest && { rest: true }), ...(optional && { optional: true }), ...(type === undefined ? {} : { type }) };
      });
      const { rows, fails } = r.eat(":") ? r.rows() : { rows: [], fails: [] };
      let rejects: string[] | undefined, needs: string[] | undefined, instantiating = false;
      for (;;) {   // in any order, each once
        const held = !rejects && r.row("rejects"); if (held) { rejects = classesOf(text(held.ts)); continue; }
        const uses = !needs && r.row("uses"); if (uses) { needs = uses.keys(fail).map(k => { const [key, p] = needParts(k); return absKey(file, key.trim()) + (p === undefined ? "" : UNLESS + p.trim()); }); continue; }
        if (!instantiating && r.eat("instantiates")) { instantiating = true; continue; }
        break;
      }
      if (rows.includes("fixed") && (!version || instantiating) || !r.done) spare();
      if (generated && !version && !mutates) {
        const changed = new Set<number>();
        for (const [name, ...ops] of borrows ?? []) {
          const i = params.findIndex(p => p.name === name);
          if (i < 0) continue;
          for (let k = 0; k < ops.length; k++) if (ops[k + 1] === "()" && CHANGES.has(ops[k].slice(1))) {
            if (k < 2 || ![".slice", ".toSorted", ".toReversed", ".toSpliced", ".concat", ".map", ".filter"].includes(ops[k - 2])) changed.add(i);
          }
        }
        for (const [target] of value?.runs ?? []) for (const [d, i, path] of target.args ?? [])
          if (!d && typeof i === "number" && CHANGES.has(path.at(-1) ?? "") && !path.at(-2)?.startsWith(V.COPY)) changed.add(i);
        if (params.length && !borrows?.length && V.empty(value) && !relays?.length) fail("legacy signature lacks mutation information, rebuild the package with rxc build --lib");
        mutates = [...changed].sort((a, b) => a - b);
      }
      x = { kind: "fn", ...(page && { page }), ...asked, ...(records && { records }), ...(lists && { lists }), tparams: generics, needs, borrows: borrows ?? [], params, instantiating, rows, fails, rejects: rejects ?? [], value, ...(keeps?.length ? { keeps } : {}), ...(relays?.length ? { relays } : {}), ...(invokes?.length ? { invokes } : {}), ...(data?.length ? { data } : {}), ...(mutates?.length ? { mutates } : {}), ...(accepts ? { accepts } : {}), ...(answers ? { answers } : {}) };
    } else if (kind === "context") {
      let last = r.ts.length; while (last > r.i && blank(r.ts[last - 1])) last--;   // `= …` stands last: no type ends so
      let given = false;
      if (r.ts[last - 1]?.s === "…") { let k = last - 2; while (blank(r.ts[k])) k--; if (k >= r.i && r.ts[k].s === "=") { given = true; r.ts = r.ts.slice(0, k); } }
      const typed = r.eat(":"), source = typed && r.eat("source"), { rows, fails } = typed ? r.rows() : { rows: [], fails: [] };
      let type = ""; if (typed) { type = text(r.ts.slice(r.i)).trim(); r.i = r.ts.length; }
      x = { kind: "context", key: `${file}#${name}`, source, dflt: given, rows, fails, ...(type ? { type } : {}), value };
    } else if (kind === "component") {
      const sig: CompSig = { own: [], requires: [], props: Object.create(null), shape: undefined };
      const wrong = () => fail("a component's props"), head = r.group("(") ?? wrong();
      if (!head.eat("props") || !head.eat(":")) wrong();
      const fields = head.group("{") ?? wrong(); if (!head.done) wrong();
      while (!fields.done) {
        const at = fields.i, f = fields.prop(fail);
        if (Object.hasOwn(sig.props, f)) { fields.i = at; fail(`duplicate prop ${fields.near()}`); }
        sig.props[f] = fields.eat(":") ? propSig(fields, k => absKey(file, k), fail) : { f: new Set(), p: new Set(), rendered: true };
        if (!fields.eat(";") && !fields.done) fail(`a prop's words ${fields.near()}`);
      }
      // the rows whose paths start at a context's key: one the component provides or requires (`open`: or its own, empty)
      const keyed = (xs: unknown, what: string, open: boolean) => checkedPaths(xs, fail).map(([k, ...p]) => { if (k === undefined || !open && !k) fail(what); return [k ? absKey(file, k) : "", ...p]; });
      sig.drops = list("drops", "drops props", x => typeof x === "string" && x !== "");   // G7: the props whose answer it drops
      sig.pends = list("pends", "pends props", x => Array.isArray(x) && x.length >= 2 && x[0] && x[1] && x.every(y => typeof y === "string"));   // G6
      const text1 = (x: unknown): x is string => typeof x === "string" && x !== "";
      sig.drafts = list("drafts", "drafts", x => Array.isArray(x) && (x.length === 3 || x.length === 4 && text1(x[3])) && text1(x[0]) && typeof x[1] === "string" && Array.isArray(x[2]) && x[2].length > 0 && x[2].every(u => Array.isArray(u) && u.length > 0 && u.every(text1)));   // RG-2e
      // AC-1h: what it leaves unawaited, the provisions it makes that await, a provided member that is what it was given
      if (rows.has("nowait")) sig.nowait = keyed(list("nowait", "nowait paths", () => true), "nowait paths", true);
      if (rows.has("awaits")) sig.providedAwaits = keyed(list("awaits", "awaits paths", () => true), "awaits paths", false);
      sig.forwards = list<[string[], string[]]>("forwards", "forwards", x => Array.isArray(x) && x.length === 2)?.map(([f, t]) => [keyed([f], "forwards", false)[0], keyed([t], "forwards", true)[0]]);
      sig.changes = list("changes", "changes across props", x => P.readCrossing(x) !== null);   // AC-1d
      sig.gives = list<[string, unknown]>("gives", "provided places", x => Array.isArray(x) && x.length === 2 && typeof x[0] === "string" && x[0].includes("#") && P.readState(x[1]) !== null)?.map(([k, s]) => [k, P.readState(s)!]);
      sig.runs = list("runs", "what its runs call", propRun);   // AC-4b
      for (const k of ["drops", "drafts", "pends", "forwards", "changes", "runs", "gives"] as const) if (sig[k] === undefined) delete sig[k];
      if (r.eat("made")) sig.made = true;       // MO-11j: a JS factory's component, applied as JSX's <X />
      if (r.eat("outlet")) sig.outlet = true;   // MO-11p: its view applies an outlet
      const held: Record<string, Tokens> = {};
      for (let w; (w = ["fails", "uses", "retains", "shape"].find(w => !held[w] && r.next === w)); ) { const x = r.row(w); if (!x) break; held[w] = x; }   // in any order, each once
      if (held.fails) sig.own = classesOf(text(held.fails.ts)).map(c => ({ cls: c, what: `${name}'s root`, at: file.split("/").pop() }));
      if (held.uses) sig.requires = held.uses.keys(fail).map(k => absKey(file, k));
      if (held.retains) {   // O-3
        const lost: Fail = () => fail("retained props"); sig.stored = {};
        for (const [f, t] of held.retains.each(r => [r.prop(lost), r.eat(":") ? r.key(lost) : lost("")], lost)) (sig.stored[f] ??= []).push(t === "module" ? t : absKey(file, t));
      }
      try { sig.shape = contentShapeOf(held.shape && text(held.shape.ts)); } catch (e) { fail((e as Error).message); }
      if (rows.has("calls")) {
        const lists = rows.get("calls");
        if (!Array.isArray(lists) || ![2, 3].includes(lists.length)) fail("call paths");
        const [calls, provided, io] = (lists as unknown[]).map(xs => keyed(xs, "call paths", true));
        if (calls.length) sig.calls = calls;
        if (provided.length) sig.providedActions = provided;
        if (io?.length) sig.providedIo = io;
      }
      if (borrows) sig.borrows = borrows;
      if (lends) sig.lends = lends;
      x = { kind: "comp", sig };
    } else {
      const { rows, fails } = r.eat(":") ? r.rows() : { rows: [], fails: [] };
      x = { kind: "eq", ...(page && { page }), ...(records && { records }), rows: rows.filter(x => x !== "io" && x !== "fixed"), fails, io: rows.includes("io"), ...(rows.includes("fixed") ? { fixed: true } : {}), value };
    }
    if (!r.done) spare();
    if (state && (x.kind === "eq" || x.kind === "fn" || x.kind === "action" || x.kind === "context")) x.state = state;
    exports.set(name, x);
  });
  for (const x of exports.values()) mapErrors(x, key => absKey(file, key.replaceAll("%7C", "|").replaceAll("%29", ")").replaceAll("%28", "(").replaceAll("%20", " ").replaceAll("%25", "%")));
  return { file, exports, types, origins };
}
