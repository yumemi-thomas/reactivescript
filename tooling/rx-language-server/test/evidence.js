// rx-declare's app scope (src/usage.js) and evidence pass (src/evidence.js), on a small installed package `kit` whose
// code shows each contract once, beside a negative control that looks the same by name and is not:
//   - scope: what main.rx imports (aliases, `type`, a re-export, a default import), the types and parts those rows need,
//     `//@ covers`, `NOT IN`, and an unreadable clause falling back to the whole module;
//   - evidence: a context read guarded by a throw, by a helper (`invariant`) and by a warning → `uses`; a read with a
//     default or no guard → no `uses`; a local function named `useContext` → nothing; provision → a TODO, never a word;
//     Solid primitives → `instantiates`; callbacks from a DOM listener, a timer, after an `await` → "later"; from a memo →
//     "during"; through code it cannot follow → the name-only question; a thrown class → beside the rejects question;
//     nothing ever writes `pure`, `handler` or `provides` from reading;
//   - run (`--run`): a provider confirmed by running a reader under it; a warned read that runs without one is
//     "not confirmed" and keeps its `uses`.
//   node test/evidence.js            VERBOSE=1 prints the drafts
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { usageBySpec, scopeOf, parseClause } = require("../src/usage.js");

const repo = path.resolve(__dirname, "../../..");
const ws = path.join(__dirname, "../.test/evidence");
fs.rmSync(ws, { recursive: true, force: true });
const nm = path.join(ws, "node_modules");
fs.mkdirSync(path.join(nm, "@solidjs"), { recursive: true });
for (const p of ["solid-js", "@solidjs/web", "@solidjs/signals"]) if (fs.existsSync(path.join(repo, "ref/node_modules", p))) fs.symlinkSync(path.join(repo, "ref/node_modules", p), path.join(nm, p), "dir");
const write = (rel, lines) => { const f = path.join(ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.join("\n") + "\n"); };

// ---- the package --------------------------------------------------------------------------------------------------
write("node_modules/kit/package.json", [JSON.stringify({ name: "kit", version: "1.0.0", type: "module", exports: { ".": { types: "./index.d.ts", default: "./index.js" }, "./opaque": "./opaque.js" } })]);
write("node_modules/kit/opaque.js", ["export const later = f => globalThis.__kitQueue?.push(f);"]);
write("node_modules/kit/invariant.js", ["export function invariant(v, msg) { if (!v) throw new Error(msg); return v; }"]);
write("node_modules/kit/index.js", [
  "import { createContext, useContext, createSignal, createMemo, createComponent, onCleanup } from \"solid-js\";",
  "import { invariant } from \"./invariant.js\";",
  "import { later } from \"kit/opaque\";",
  "export class NotFound extends Error {}",
  "export const KitContext = createContext();",
  "const GuardContext = createContext();",
  "const WarnContext = createContext();",
  "const SoftContext = createContext(\"soft\");",
  "export const LooseContext = createContext();",
  "const LayerContext = createContext();",
  "function useKit() { const c = useContext(KitContext); if (!c) throw new Error(\"<Part> outside <Root>\"); return c; }",
  "export function Root(props) { const [open] = createSignal(false); return createComponent(KitContext, { value: { open }, get children() { return props.children; } }); }",
  "export function Part(props) { const kit = useKit(); return kit.open() ? \"open\" : \"shut\"; }",
  "export function Guarded(props) { invariant(useContext(GuardContext), \"no provider\"); return null; }",
  "export function Warned(props) { const w = useContext(WarnContext); if (!w) console.warn(\"<Warned> outside its provider\"); return null; }",
  "export function Soft(props) { return useContext(SoftContext); }",
  "export function Loose(props) { const l = useContext(LooseContext); return l?.x ?? null; }",
  // an internal layer the package provides to its own parts: no decision of the app's
  "function Layer(props) { return createComponent(LayerContext, { value: 1, get children() { return props.children; } }); }",
  "export function Panel(props) { return createComponent(Layer, { get children() { return props.children; } }); }",
  // negative control: a local function named like Solid's, which is not Solid's
  "function useContextLocal(x) { return x; }",
  "const own = { useContext: useContextLocal };",
  "export function Fake(props) { const v = own.useContext(KitContext); if (!v) throw new Error(\"never\"); return null; }",
  "export function Clicker(props) {",
  "  const el = document.createElement(\"button\");",
  "  el.addEventListener(\"click\", e => props.onPress(e));",
  "  const label = createMemo(() => props.onRender(1));",
  "  later(() => props.onMystery());",
  "  setTimeout(() => props.onDone(), 10);",
  "  return label;",
  "}",
  "export function makeCounter(n) { const [v, set] = createSignal(n); onCleanup(() => {}); return [v, set]; }",
  "export function makeTicker(n) { createMemo(() => n); onCleanup(() => {}); return n; }",
  "const LazyContext = createContext();",
  "export function Lazy(props) { if (props.when) { const c = useContext(LazyContext); if (!c) throw new Error(\"<Lazy when> outside its provider\"); } return null; }",
  "export function plain(x) { return x + 1; }",
  "export async function load(id) { const r = await Promise.resolve(id); if (!r) throw new NotFound(\"missing\"); return r; }",
  "export function track(opts) { Promise.resolve().then(() => opts.onSettle(1)); }",
  "export function useFake() { return 1; }",
  "export default Root;",
]);
write("node_modules/kit/index.d.ts", [
  "import type { JSX } from \"@solidjs/web\";",
  "import type { Context } from \"solid-js\";",
  "export declare class NotFound extends Error {}",
  "export interface KitState { open: () => boolean }",
  "export type Size = \"s\" | \"m\";",
  "export declare const KitContext: Context<KitState | undefined>;",
  "export declare const LooseContext: Context<{ x: number } | undefined>;",
  "export declare function Root(props: { size?: Size; children?: JSX.Element }): JSX.Element;",
  "export declare function Part(props: { size?: Size }): JSX.Element;",
  "export declare function Guarded(props: {}): JSX.Element;",
  "export declare function Warned(props: {}): JSX.Element;",
  "export declare function Soft(props: {}): JSX.Element;",
  "export declare function Loose(props: {}): JSX.Element;",
  "export declare function Panel(props: { children?: JSX.Element }): JSX.Element;",
  "export declare function Fake(props: {}): JSX.Element;",
  "export declare function Clicker(props: { onPress: (e: Event) => void; onRender: (n: number) => string; onMystery: () => void; onDone: () => void }): JSX.Element;",
  "export declare function makeCounter(n: number): [() => number, (v: number) => void];",
  "export declare function plain(x: number): number;",
  "export declare function makeTicker(n: number): number;",
  "export declare function Lazy(props: { when?: boolean }): JSX.Element;",
  "export declare function load(id: string): Promise<string>;",
  "export declare function track(opts: { onSettle: (n: number) => void }): void;",
  "export declare function useFake(): number;",
  "export declare const Frame: typeof Root;",
  "export default Root;",
]);
// Frame: the same declared signature as Root under another name (one decision, MO-8l consolidation)
fs.appendFileSync(path.join(nm, "kit/index.js"), "export const Frame = Root;\n");

// ---- the app ------------------------------------------------------------------------------------------------------
write("app/main.rx", [
  "import { Root, Part as KitPart, Clicker, type Size } from \"kit\"",
  "import { Shell } from \"./shell.rx\"",
  "export default component App() {",
  "  <Root><KitPart /></Root>",
  "}",
]);
write("app/shell.rx", [
  "import { makeCounter, load, Frame } from \"kit\"",
  "export { Guarded, Warned } from \"kit\"",
  "export component Shell() {",
  "  [n, setN] = makeCounter(1)",
  "  <p>{n}</p>",
  "}",
]);
write("other/main.rx", [
  "import Kit from \"kit\"",
  "import { Soft, Loose, Fake, Panel, track, plain, useFake } from \"kit\"",
  "export default component App() { <Soft /> }",
]);
write("weird/main.rx", ["import { Root, ...rest } from \"kit\"", "export default component App() { <Root /> }"]);

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) passed++; else { failed++; console.log(`FAIL ${name}${extra ? `\n  ${String(extra).split("\n").join("\n  ")}` : ""}`); } };
const draft = (args, cwd = ws) => {
  const r = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/declare.js"), "kit", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 26 });
  if (process.env.VERBOSE) console.log(`--- rx-declare kit ${args.join(" ")}\n${r.stdout}${r.stderr}`);
  return { text: r.stdout, err: r.stderr, status: r.status };
};
const rowOf = (text, name) => text.split("\n").find(l => new RegExp(`^export (fn|component|context|const|type|error) ${name.replace(".", "\\.")}\\b`).test(l));
const todos = (text, name) => text.split("\n").filter(l => l.startsWith(`// TODO ${name}:`) || l.startsWith(`// TODO ${name},`));

// ---- usage --------------------------------------------------------------------------------------------------------
{
  check("parseClause: alias and type", JSON.stringify(parseClause(" { a, b as c, type T } ")) === JSON.stringify({ names: [{ name: "a", alias: "a", type: false }, { name: "b", alias: "c", type: false }, { name: "T", alias: "T", type: true }] }));
  check("parseClause: default import", parseClause(" X ").names?.[0]?.name === "default");
  check("parseClause: a clause it cannot read is unknown, not guessed", !!parseClause(" { a, ...b } ").unknown);
  const u = usageBySpec([path.join(ws, "app/main.rx")]).get("kit");
  const names = [...u.names.keys()].sort();
  check("usage: follows .rx imports, reads aliases and re-exports", JSON.stringify(names) === JSON.stringify(["Clicker", "Frame", "Guarded", "Part", "Root", "Size", "Warned", "load", "makeCounter"]), names);
  const s = scopeOf(u);
  check("usage: a type import is a type", s.types.has("Size") && !s.names.has("Size"), JSON.stringify([...s.types]));
  check("usage: unreadable clause → no scope (whole module)", scopeOf(usageBySpec([path.join(ws, "weird/main.rx")]).get("kit")) === null);
}

// ---- scope --------------------------------------------------------------------------------------------------------
const app = draft(["--app", "app"]);
{
  const t = app.text;
  check("scope: exit 0", app.status === 0, app.err);
  check("scope: header names what the app imports", /for what this app imports: /.test(t) && /`--all` drafts every export/.test(t), t.split("\n").slice(0, 3).join("\n"));
  check("scope: //@ covers lists the requested names", /^\/\/@ covers .*\bClicker\b.*$/m.test(t) && /^\/\/@ covers .*\bmakeCounter\b/m.test(t), t);
  for (const n of ["Root", "Part", "Clicker", "makeCounter", "load", "Frame", "Guarded", "Warned"]) check(`scope: ${n} drafted`, !!rowOf(t, n), t);
  for (const n of ["Soft", "Loose", "Fake", "Panel", "track", "plain", "useFake"]) check(`scope: ${n} left out`, !rowOf(t, n));
  check("scope: a type the app imports is drafted", !!rowOf(t, "Size"));
  check("scope: the error class evidence shows a row throwing is pulled in", !!rowOf(t, "NotFound") && !/imports: [^(]*NotFound/.test(t), t);
  check("scope: a context only a left-out row reads is left out", !/^export context lazy\b/m.test(t), t);
  check("scope: overlay rows by default", /^export fn load\(\.\.\.\)/m.test(t), rowOf(t, "load"));
  check("scope: --no-overlay writes the signature", /^export fn load\(id: string\)/m.test(draft(["--app", "app", "--no-overlay", "--no-evidence"]).text));
  check("scope: Frame and Root share one decision", !todos(t, "Frame").some(l => /provides/.test(l)) || !todos(t, "Root").some(l => /provides/.test(l)), [...todos(t, "Root"), ...todos(t, "Frame")].join("\n"));
  const whole = draft(["--all"]);
  check("--all: every export", ["Soft", "Loose", "Fake", "Panel", "track", "plain"].every(n => rowOf(whole.text, n)) && /^\/\/@ covers \*$/m.test(whole.text), whole.text);
  const weird = draft(["--app", "weird"]);
  check("scope: unreadable clause drafts every export and says so", !!rowOf(weird.text, "plain") && /drafting every export/.test(weird.err), weird.err);
  const none = draft(["--app", "other/main.rx", "--no-evidence"]);
  check("scope: default import drafts the default's note", /default/.test(none.text), none.text);
}

// ---- evidence: what reading shows ---------------------------------------------------------------------------------
const all = draft(["--all"]);
{
  const t = all.text;
  check("evidence: a throw-guarded read through a helper hook → uses", /\buses\(kit\)/.test(rowOf(t, "Part") ?? ""), rowOf(t, "Part"));
  check("evidence: the uses line cites file and line", /Part: evidence: reads KitContext .*index\.js:\d+/.test(t), t);
  check("evidence: a read guarded by invariant() → uses", /\buses\(\w+\)/.test(rowOf(t, "Guarded") ?? ""), rowOf(t, "Guarded"));
  check("evidence: a warning-guarded read → uses", /\buses\(\w+\)/.test(rowOf(t, "Warned") ?? ""), rowOf(t, "Warned"));
  check("negative: a read of a context with a default → no uses, no question", !/uses/.test(rowOf(t, "Soft") ?? "") && !todos(t, "Soft").length, [rowOf(t, "Soft"), ...todos(t, "Soft")].join("\n"));
  check("negative: an unguarded exported read → no uses, a question", !/uses/.test(rowOf(t, "Loose") ?? "") && todos(t, "Loose").some(l => /nothing checks for a provider/.test(l)), [rowOf(t, "Loose"), ...todos(t, "Loose")].join("\n"));
  check("negative: a local function named useContext is not Solid's", !/uses/.test(rowOf(t, "Fake") ?? ""), rowOf(t, "Fake"));
  check("evidence: provision → a TODO with evidence, never provides from reading", todos(t, "Root").some(l => /evidence: renders KitContext/.test(l) && /add provides\(kit\)/.test(l)) && !/provides\(/.test(rowOf(t, "Root") ?? ""), todos(t, "Root").join("\n"));
  check("negative: an internal layer the package provides to its own parts asks nothing", !todos(t, "Panel").some(l => /provides/.test(l)) && !/^export context layer\b/m.test(t), todos(t, "Panel").join("\n"));
  check("evidence: Solid primitives → instantiates, with the evidence", /\binstantiates\b/.test(rowOf(t, "makeTicker") ?? "") && /makeTicker: evidence: instantiates: it creates createMemo/.test(t), rowOf(t, "makeTicker"));
  check("evidence: a read on a branch still counts (any path)", /\buses\(lazy\)/.test(rowOf(t, "Lazy") ?? ""), rowOf(t, "Lazy"));
  check("negative: no primitives → no instantiates, and never pure", !/instantiates|\bpure\b/.test(rowOf(t, "plain") ?? ""), rowOf(t, "plain"));
  check("negative: a use-prefixed name with no primitives is no evidence", !/useFake: evidence/.test(t));
  const c = todos(t, "Clicker").join("\n");
  check("evidence: DOM listener → later", /onPress \(.*"click" listener/.test(c), c);
  check("evidence: timer → later", /onDone \(.*setTimeout/.test(c), c);
  check("evidence: called in a memo → during, a note", /Clicker: evidence: onRender .*called while it computes/.test(t), t);
  check("negative: through code it cannot follow → the name-only question", /onMystery.*the name only suggests it/.test(c), c);
  check("evidence: never writes handler", !/handler/.test(rowOf(t, "Clicker") ?? ""), rowOf(t, "Clicker"));
  check("evidence: a promise continuation → later", todos(t, "track").some(l => /onSettle/.test(l) && /later/.test(l)), todos(t, "track").join("\n"));
  check("evidence: async and a thrown class beside the rejects question", /load\b.*NotFound/.test(t), t.split("\n").filter(l => /load/.test(l)).join("\n"));
  check("evidence: no pure word anywhere from reading", !/^export .*\bpure\b/m.test(t));
  const off = draft(["--all", "--no-evidence"]).text;
  check("--no-evidence: no uses from reading", !/uses\(kit\)/.test(rowOf(off, "Part") ?? "") && !/evidence:/.test(off), rowOf(off, "Part"));
  const stats = draft(["--all", "--stats"]).err.split("\n").find(l => l.startsWith("{"));
  check("--stats: JSON with todo counts", stats && typeof JSON.parse(stats).todo === "number", stats);
}

// ---- run: confirming what reading found ---------------------------------------------------------------------------
{
  const r = draft(["--all", "--run", "--stats"]);
  const t = r.text;
  const stats = JSON.parse(r.err.split("\n").find(l => l.startsWith("{")) ?? "{}");
  check("run: exit 0", r.status === 0, r.err);
  check("run: the provider is confirmed by running Part under Root", /provides\(kit\)/.test(rowOf(t, "Root") ?? ""), [rowOf(t, "Root"), r.err].join("\n"));
  check("run: the confirmed provision's TODO is gone", !todos(t, "Root").some(l => /provides\(kit\)/.test(l)), todos(t, "Root").join("\n"));
  check("run: a warning counts as the failure it reports", /Warned: throws with no provider/.test(r.err), r.err);
  check("negative: one run that does not fail weakens nothing: Lazy is not confirmed and keeps uses", /\buses\(lazy\)/.test(rowOf(t, "Lazy") ?? "") && /Lazy: not confirmed/.test(r.err), [rowOf(t, "Lazy"), r.err].join("\n"));
  check("run: checked counts in --stats", stats.run && stats.run.confirmed >= 1 && stats.run.unconfirmed >= 1, JSON.stringify(stats));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
