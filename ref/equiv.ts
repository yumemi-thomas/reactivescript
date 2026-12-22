// Equivalent expressions carry the same safety facts (2026-12-15). A matrix of semantics-preserving rewrites of a value —
// an item, a field, a copy's item, a helper's or a callback's answer, a choice, an alias — and of valid near neighbours —
// a real copy, an override by a later write, a shadowing parameter, a value the checker cannot see into, a handled call —
// for each rule whose facts the value summary (MO-3, value.rs / src/value.ts) carries: R-f-6 (a JS row's declared
// rejection), W-1a (a JS module's value, a source) and MO-11t (a controlled prop as the last write gives it). Every case is
// checked by both checkers: the verdict must be the one the matrix expects, and the crate must agree with ref/ exactly
// (diagnostics, signatures, model), as crate.ts checks the scenarios.
// Usage: node --experimental-strip-types ref/equiv.ts [filter]     (VERBOSE=1 lists each; NO_BUILD=1 skips cargo build;
//        RXC=<binary> checks another crate build — its verdicts only, as a before/after control: parity is not asked of it;
//        SKIP=<text> leaves out the cases whose id has it, e.g. SKIP="deep chain" for a build whose summary grows with depth)
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { printSignature } from "./src/signature.ts";
import { isRestriction, restricted } from "./restrictions.ts";
import { conform } from "./conform.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const filter = process.argv.slice(2).find(a => !a.startsWith("--"));
const verbose = !!process.env.VERBOSE;

const modules: Record<string, string> = {
  "/app/api.d.rx": [
    "export error Refused",
    "export fn save(name: string): Promise<void> rejects(Refused)",
    "export fn quiet(name: string): Promise<void>",
    "export pure fn ident(xs: string[]): string[]",
    "export const roles: string[]",
  ].join("\n"),
  "/app/kit.d.rx": "export component Switch(props: { checked?: boolean; defaultChecked?: boolean; onChange?: handler (v: boolean) => void; label?: string }) controls(checked by onChange default defaultChecked)",
};

/** A rewrite of the value `x` denotes: `pre` declarations of the component (an alias), `let` statements of a handler
 *  (a local), and the expression. */
type Form = { name: string; e: (x: string) => string; pre?: (x: string) => string; local?: (x: string) => string };
// the same value: what each rule refuses of `x` it must refuse of these
const same: Form[] = [
  { name: "direct", e: x => x },
  { name: "item", e: x => `[${x}][0]` },
  { name: "item at", e: x => `[${x}].at(0)` },
  { name: "field", e: x => `({ k: ${x} }).k` },
  { name: "field of a spread", e: x => `({ ...{ k: ${x} } }).k` },
  { name: "field written last", e: x => `({ k: other, k: ${x} }).k` },
  { name: "item of a copy", e: x => `[${x}].slice()[0]` },
  { name: "item of a spread copy", e: x => `[...[${x}]][0]` },
  { name: "identity map", e: x => `[${x}].map(y => y)[0]` },
  { name: "found", e: x => `[${x}].find(() => true)` },
  { name: "choice", e: x => `(on ? ${x} : ${x})` },
  { name: "or", e: x => `(${x} || ${x})` },
  { name: "helper", e: x => `same(${x})` },
  { name: "called closure", e: x => `(() => ${x})()` },
  { name: "equation alias", e: () => "a", pre: x => `a = ${x}` },
  { name: "nested alias", e: () => "b.k", pre: x => `a = ${x}\n  b = { k: a }` },
  // (2026-12-15, item 3) the very item or field, however it is selected, copied around or written last
  { name: "last item by a negative index", e: x => `[other, ${x}].at(-1)` },
  { name: "item of a cut", e: x => `[other, ${x}].slice(1)[0]` },
  { name: "mapped item by place", e: x => `[other, ${x}].map(y => y)[1]` },
  { name: "item of a copying helper", e: x => `copy([${x}])[0]` },
  { name: "field of a copying helper", e: x => `rec({ k: ${x} }).k` },
  { name: "field a spread writes last", e: x => `({ k: other, ...{ k: ${x} } }).k` },
  { name: "a closure's record, written last", e: x => `(() => ({ k: other, ...{ k: ${x} } }))().k` },
  { name: "field a helper does not override", e: x => `over({ j: ${x} }).j` },
];
// the helpers the forms call: a copy of a list, of a record, and a record whose `k` is written after the copy (`n`: a
// value of the rule's kind that is not the place)
const helpers = (n: string) => `fn same(y) => y\nfn copy(y) => [...y]\nfn rec(y) => ({ ...y })\nfn over(y) => ({ ...y, k: ${n} })`;
// a statement's local: only where a handler holds the expression
const local: Form = { name: "local", e: () => "l", local: x => `let l = ${x}; ` };

type Case = { id: string; program: string; want: string | null };
const cases: Case[] = [];
const skip = process.env.SKIP;
const add = (id: string, program: string, want: string | null) => { if ((!filter || id.includes(filter)) && !(skip && id.includes(skip))) cases.push({ id, program, want }); };

// ---- R-f-6: a JS command whose row declares `rejects(…)`, its promise dropped by a handler's statement --------------
{
  const app = (pre: string, body: string, extra = "") => `import { save, quiet } from "./api.js"
${helpers("quiet")}
export default component App() {
  source note := ""
  source on := true
  other = quiet
  ${pre}${extra}
  <button onClick={() => { ${body} }}>save</button>
  <p>{note}</p>
}`;
  for (const f of [...same, local]) {
    const x = (v: string) => f.e(v);
    add(`R-f-6 dropped: ${f.name}`, app(f.pre?.("save") ?? "", `${f.local?.("save") ?? ""}${x("save")}("a"); note := "saved"`), "REJECTION_DROPPED");
    // handled: awaited in an action's try — the same value, its failure caught
    add(`R-f-6 handled: ${f.name}`, app(f.pre?.("save") ?? "", "go()", `\n  action go() { try { ${f.local?.("save") ?? ""}await ${x("save")}("a"); note := "saved" } catch (e) { note := e.message } }`), null);
    // a command whose row declares nothing: its promise may be dropped
    add(`R-f-6 undeclared: ${f.name}`, app(f.pre?.("quiet") ?? "", `${f.local?.("quiet") ?? ""}${x("quiet")}("a"); note := "sent"`), null);
  }
  // near neighbours that are not the command: a later write of the name, another item, a callback that answers another
  for (const [name, e] of [
    ["overridden field", `({ k: save, k: quiet }).k`],
    ["overridden spread field", `({ ...{ k: save }, k: quiet }).k`],
    ["another item", `[quiet, save][0]`],
    ["mapped to another", `[save].map(f => quiet)[0]`],
    ["shadowing parameter", `((save) => save)(quiet)`],
    // (2026-12-15, item 3) another item by place, a name a later spread writes, a helper's override
    ["the other item by a negative index", `[save, quiet].at(-1)`],
    ["the other item of a cut", `[save, quiet].slice(1)[0]`],
    ["the other mapped item", `[save, quiet].map(y => y)[1]`],
    ["field a later spread writes", `({ k: save, ...{ k: quiet } }).k`],
    ["a closure's record, written over", `(() => ({ k: save, ...{ k: quiet } }))().k`],
    ["field a helper overrides", `over({ k: save }).k`],
    ["field a named record's spread writes", `({ k: save, ...later }).k`],
  ]) add(`R-f-6 neighbour: ${name}`, app(name.includes("named record") ? "later = { k: quiet }" : "", `${e}("a"); note := "sent"`), null);
}

// ---- W-1a: a JS module's value changed in place while the view computes ---------------------------------------------
{
  const view = (pre: string, e: string) => `import { roles, ident } from "./api.js"
${helpers(`["x"]`)}
export default component App() {
  source on := true
  other = ["x"]
  ${pre}
  <p>{${e}.reverse().join(", ")}</p>
}`;
  const handler = (pre: string, body: string) => `import { roles } from "./api.js"
${helpers(`["x"]`)}
export default component App() {
  source on := true
  source shown := ""
  other = ["x"]
  ${pre}
  <button onClick={() => { ${body} }}>{shown}</button>
}`;
  for (const f of same) {
    add(`W-1a module value in the view: ${f.name}`, view(f.pre?.("roles") ?? "", f.e("roles")), "MUTATION_IN_PLACE");
    // a handler may change a JS module's value it owns the meaning of (W-1a refuses it only while a computation runs)
    if (!f.pre) add(`W-1a module value in a handler: ${f.name}`, handler("", `shown := ${f.e("roles")}.reverse().join(", ")`), null);
  }
  for (const [name, e] of [
    ["spread copy", `[...roles]`],
    ["slice copy", `roles.slice()`],
    ["mapped copy", `roles.map(y => y)`],
    ["filtered copy", `roles.filter(() => true)`],
    ["reversed copy", `roles.toReversed()`],
    ["overridden field", `({ k: roles, k: ["x"] }).k`],
    ["overridden spread field", `({ ...{ k: roles }, k: ["x"] }).k`],
    ["shadowing parameter", `((roles) => roles)(["x"])`],
    ["unknown JS answer", `ident(roles)`],
    // (2026-12-15, item 3) a copy made by a helper or a closure, in a callback, a field a later spread writes, another item
    ["copying helper", `copy(roles)`],
    ["copying closure", `((y) => [...y])(roles)`],
    ["copy in a callback", `[roles].map(y => y.slice())[0]`],
    ["field a later spread writes", `({ k: roles, ...{ k: ["x"] } }).k`],
    ["field a helper overrides", `over({ k: roles }).k`],
    ["the other item by a negative index", `[roles, ["x"]].at(-1)`],
    ["the other item of a cut", `[roles, ["x"]].slice(1)[0]`],
    ["the other mapped item", `[roles, ["x"]].map(y => y)[1]`],
  ]) add(`W-1a module value neighbour: ${name}`, view("", e), null);
  // what is still the place: the shared items of a copy, a field a spread after it may not write
  for (const [name, e] of [
    ["field written before a spread of the same name", `({ k: ["x"], ...{ k: roles } }).k`],
    ["a record copy's field", `rec({ k: roles }).k`],
    ["the item a copying helper keeps", `copy([roles])[0]`],
    ["field a choice may not write", `({ k: roles, ...(on ? { k: ["x"] } : {}) }).k`],
  ]) add(`W-1a module value kept: ${name}`, view("", e), "MUTATION_IN_PLACE");
}

// ---- W-1a: a source's value changed in place, in a handler ----------------------------------------------------------
{
  const app = (pre: string, body: string) => `${helpers(`["x"]`)}
export default component App() {
  source src: string[] := ["a", "b"]
  source on := true
  other = ["x"]
  ${pre}
  <button onClick={() => { ${body} }}>{src.join(", ")}</button>
}`;
  for (const f of [...same, local]) add(`W-1a source: ${f.name}`, app(f.pre?.("src") ?? "", `${f.local?.("src") ?? ""}${f.e("src")}.reverse()`), "MUTATION_IN_PLACE");
  for (const [name, e] of [
    ["spread copy", `[...src]`],
    ["slice copy", `src.slice()`],
    ["mapped copy", `src.map(y => y)`],
    ["record spread copy", `({ ...{ k: src } }).k.slice()`],
    ["overridden field", `({ k: src, k: ["x"] }).k`],
    ["overridden spread field", `({ ...{ k: src }, k: ["x"] }).k`],
    ["copying helper", `copy(src)`],
    ["field a later spread writes", `({ k: src, ...{ k: ["x"] } }).k`],
    ["the other item by a negative index", `[src, ["x"]].at(-1)`],
  ]) add(`W-1a source neighbour: ${name}`, app("", `${e}.reverse()`), null);
}

// ---- (2026-12-15, item 3) across modules: what an imported `.rx` function answers, from a sibling and an installed package --
{
  const lib = `import { roles, save, quiet } from "./api.js"
export fn getRoles() => roles
export fn getCfg() => ({ list: roles })
export fn copyRoles() => [...roles]
export fn copy(y) => [...y]
export fn same(y) => y
export fn over(y) => ({ ...y, k: quiet })
export fn pick() => ({ k: save, ...{ k: quiet } })
export fn pickSave() => ({ k: quiet, ...{ k: save } })
source items: string[] := ["a"]
export fn getItems() => items
export action add(x: string) { items := v => [...v, x] }`;
  modules["/app/lib.rx"] = lib;
  modules["/app/node_modules/kit2/package.json"] = JSON.stringify({ name: "kit2", exports: { ".": { reactivescript: "./index.rx" } } });
  modules["/app/node_modules/kit2/index.rx"] = lib.replace("./api.js", "./data.js");
  modules["/app/node_modules/kit2/data.d.rx"] = modules["/app/api.d.rx"];
  for (const [where, from] of [["sibling", "./lib.rx"], ["installed", "kit2"]]) {
    const view = (e: string) => `import { roles } from "./api.js"
import { getRoles, getCfg, copyRoles, copy, same, getItems } from "${from}"
export default component App() {
  <p>{${e}.reverse().join(", ")}</p>
}`;
    const handler = (body: string) => `import { save, quiet } from "./api.js"
import { getRoles, getItems, over, pick, pickSave } from "${from}"
export default component App() {
  source note := ""
  <button onClick={() => { ${body}; note := "x" }}>{note}</button>
}`;
    for (const [name, e, want] of [
      ["a helper's answer, the JS module's value", `getRoles()`, "MUTATION_IN_PLACE"],
      ["a field of a helper's answer", `getCfg().list`, "MUTATION_IN_PLACE"],
      ["a helper's answer given back", `same(getRoles())`, "MUTATION_IN_PLACE"],
      ["a helper's answer, its source", `getItems()`, "MUTATION_IN_PLACE"],
      ["the argument given back", `same(roles)`, "MUTATION_IN_PLACE"],
      ["a helper's copy", `copyRoles()`, null],
      ["a copying helper's answer", `copy(roles)`, null],
      ["a copy of a helper's answer", `copy(getRoles())`, null],
    ] as const) add(`across modules (${where}) view: ${name}`, view(e), want);
    for (const [name, body, want] of [
      ["a JS module's value a helper gives, changed by a handler", `getRoles().reverse()`, null],
      ["a source a helper gives, changed by a handler", `getItems().reverse()`, "MUTATION_IN_PLACE"],
      ["a field a helper writes over", `over({ k: save }).k("a")`, null],
      ["a field a helper's spread writes last", `pick().k("a")`, null],
      ["the command a helper's spread writes last", `pickSave().k("a")`, "REJECTION_DROPPED"],
    ] as const) add(`across modules (${where}) handler: ${name}`, handler(body), want);
  }
}

// ---- (2026-12-15, item 2) a chain of copies and choices, deep: the facts stay exact and the summary stays one per place --
// (a handler's locals: an equation is changed in place by no one, whatever it holds)
{
  const deep = (depth: number, step: (i: number, p: string) => string, use: string) => `export default component App() {
  source src: string[] := ["a"]
  source on := 3
  <button onClick={() => { let a0 = { ...{ name: src } }; ${Array.from({ length: depth }, (_, i) => `let a${i + 1} = ${step(i + 1, `a${i}`)}; `).join("")}${use.replaceAll("$", `a${depth}`)}.reverse() }}>{src.join(", ")}</button>
}`;
  const choice = (i: number, p: string) => `on > ${i} ? { ...${p}, k${i}: [] } : ${p}`;
  const both = (i: number, p: string) => `on > ${i} ? { ...${p}, k${i}: [] } : { ...${p}, j${i}: [] }`;
  const over = (i: number, p: string) => `on > ${i} ? { ...${p}, name: ["x"] } : { ...${p}, name: ["y"] }`;
  add("deep chain: a choice of copies, the shared field changed", deep(40, choice, "$.name"), "MUTATION_IN_PLACE");
  add("deep chain: both arms copies, the shared field changed", deep(40, both, "$.name"), "MUTATION_IN_PLACE");
  add("deep chain: a choice of copies, a field one arm adds", deep(40, choice, "$.k7"), null);
  add("deep chain: a field every arm writes", deep(40, over, "$.name"), null);
  add("deep chain: a field one arm writes", deep(40, (i, p) => i === 20 ? `on > 20 ? { ...${p}, name: [] } : ${p}` : choice(i, p), "$.name"), "MUTATION_IN_PLACE");
}

// ---- both checkers --------------------------------------------------------------------------------------------------
type Req = { id: string; entry: string; files: Record<string, string>; spa: boolean };
const reqs: Req[] = cases.map(c => {
  const files: Record<string, string> = { ...modules, "/app/main.rx": c.program };
  const used: Record<string, string> = {};
  try { loadModules("/app/main.rx", p => { const s = files[p]; if (s !== undefined) used[p] = s; return s; }); } catch { /* what was read */ }
  return { id: c.id, entry: "/app/main.rx", files: used, spa: true };
});
const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => v instanceof Map ? Object.fromEntries(v) : v instanceof Set ? [...v] : v));
function refOf(r: Req) {
  const set = loadModules(r.entry, p => r.files[p]);
  const checked = checkModules(set, r.spa);
  return plain({
    order: set.order,
    asts: Object.fromEntries(set.order.map(p => [p, set.programs.get(p)])),
    diags: checked.diags,
    advice: checked.advice,
    sigs: Object.fromEntries(set.order.map(p => [p, printSignature(checked.sigs.get(p)!)])),
    models: Object.fromEntries(checked.models),
  });
}
function diff(a: any, b: any, at = ""): string | null {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object" || Array.isArray(a) !== Array.isArray(b))
    return `${at || "/"}: ref ${JSON.stringify(a)?.slice(0, 200)} ≠ crate ${JSON.stringify(b)?.slice(0, 200)}`;
  const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of keys) { const d = diff(a[k as any], b[k as any], `${at}/${k}`); if (d) return d; }
  return null;
}
const other = process.env.RXC;
if (!process.env.NO_BUILD && !other) execFileSync("cargo", ["build", "--release", "--quiet", "--bin", "rxc"], { cwd: join(root, "compiler"), stdio: "inherit" });
const got = new Map((await conform(other ?? join(root, "compiler/target/release/rxc"), reqs, "equiv", 300)).map(x => [x.id, x]));
let bad = 0, written = 0;
// The rule's own verdict: a refusal of how the program is written (restrictions.ts) is counted apart (`written`). Where the
// rule refuses a fault, that fault's code is asked for, whatever else is said.
const verdict = (ds: { code: string; rule?: string }[]) => { const own = [...new Set(ds.filter(d => !isRestriction(d)).map(d => d.code))]; return own.length ? own.join(",") : "accepted"; };
for (const [i, c] of cases.entries()) {
  const r = reqs[i];
  let want; try { want = refOf(r); } catch (e) { bad++; console.log(`FAIL ${c.id}: ref threw ${(e as Error).message}`); continue; }
  const { id: _, spans: _s, ...have } = got.get(r.id) ?? {};
  const expected = c.want ?? "accepted";
  if (!c.want && restricted(want.diags)) written++;
  const problems = [
    verdict(want.diags) !== expected && `ref: ${verdict(want.diags)}, expected ${expected}`,
    verdict(have.diags ?? []) !== expected && `crate: ${verdict(have.diags ?? [])}, expected ${expected}`,
    !other && diff(want, have) && `parity: ${diff(want, have)}`,
  ].filter(x => other ? typeof x === "string" && x.startsWith("crate") : x);
  if (problems.length) { bad++; console.log(`FAIL ${c.id}\n  ${problems.join("\n  ")}${verbose ? `\n${c.program}` : ""}`); }
  else if (verbose) console.log(`ok   ${c.id}: ${expected}`);
}
console.log(`${cases.length - bad}/${cases.length} rewrites: the verdict each rule expects, the same from the crate and ref/ (${written} valid ones refused for how they are written)`);
process.exit(bad ? 1 : 0);
