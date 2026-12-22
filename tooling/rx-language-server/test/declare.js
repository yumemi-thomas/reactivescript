// `rx-declare` (bin/declare.js) on a small module with TypeScript types: each kind of export becomes the row it
// should, the hook gets its TODO, and the draft is a declaration rx-tsc accepts against the same types (TY-6).
//   node test/declare.js            VERBOSE=1 prints the draft
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const ws = path.join(__dirname, "../.test/declare");
fs.rmSync(ws, { recursive: true, force: true });
fs.mkdirSync(ws, { recursive: true });
fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(ws, "node_modules"), "dir");
fs.writeFileSync(path.join(ws, "lib.js"), [
  "export class NotFound extends Error {}",
  "export const createDebounced = (source, ms) => source;",
  "export const makeState = value => [value, update => update(value)];",
  "export const createToggle = initial => { let v = initial; return [() => v, x => { v = x; }]; };",
  "export const useTheme = () => \"dark\";",
  "export const Card = props => props.children;",
  "export const Toggle = props => null;",
  "export const onIdle = run => run;",
  "export const makeRequest = value => async () => value;",
  "export const makePair = () => [() => 1, async () => 2];",
  "export const openPanel = async () => ({ close() {}, current: () => 2 });",
  "export const find = async () => 1, save = async () => 2, createOrder = async () => {};",
  "export const dispatch = run => run();",
  "export const acceptJob = options => { void options.work(1); };",
  "export const watch = opts => opts;",
  "export const Panel = props => null;",
  "export const List = props => props.items.map(props.children);",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "lib.d.ts"), [
  "import type { JSX } from \"@solidjs/web\";",
  "export declare class NotFound extends Error {}",
  "export declare function createDebounced(source: () => string, ms: number): () => string;",
  "export declare function makeState<S>(initial: S): [S, (update: (state: S) => S | void) => void];",
  "export declare function createToggle(initial: boolean): [() => boolean, (v: boolean) => void];",
  "export declare function useTheme(): string;",
  "export declare function Card(props: { title: string; children?: JSX.Element }): JSX.Element;",
  "export declare function Toggle(props: { on: boolean; onToggle: (v: boolean) => void }): JSX.Element;",
  "export declare function makeRequest<T>(value: T): () => Promise<T>;",
  "export declare function makePair(): readonly [() => number, () => Promise<number>];",
  "interface Panel { close(): void; current(): number }",
  "export declare function openPanel(): Promise<Panel>;",
  "type Endpoint = () => Promise<number>;",
  "export declare const find: Endpoint, save: Endpoint;",
  "export declare function createOrder(): Promise<void>;",
  "export declare function dispatch<T>(run: () => Promise<T>): Promise<T>;",
  "export declare function acceptJob(options: { work: (id: number) => Promise<string> }): void;",
  "export declare function onIdle(run: () => void, delay?: number): void;",
  "export declare function watch(opts: { onChange?: (v: number) => void; key: string }): void;",
  "export declare function Panel(props: { mount?: Element | ShadowRoot }): JSX.Element;",
  "export declare function List(props: { items: string[]; children: (item: string, index: number) => JSX.Element }): JSX.Element;",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "main.rx"), [
  "import { createDebounced, Card } from \"./lib.js\"",
  "export default component App() {",
  "  q = createDebounced(\"milk\", 300)",
  "  <Card title=\"search\"><p>{q}</p></Card>",
  "}",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({
  compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
  include: ["main.rx"],
}, null, 2));

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(got).slice(0, 2000)}` : ""}`);
}

const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/declare.js"), "./lib.js", "--all", "--no-overlay", "--out", "lib.d.rx"], { cwd: ws, encoding: "utf8" });
const draft = fs.existsSync(path.join(ws, "lib.d.rx")) ? fs.readFileSync(path.join(ws, "lib.d.rx"), "utf8") : r.stderr;
if (process.env.VERBOSE) console.log(draft);
const has = line => draft.split("\n").includes(line);
check("an Error subclass is an error", has("export error NotFound"), draft);
check("a DOM mount target retains its ShadowRoot alternative", has("export component Panel(props: { mount?: Element | ShadowRoot | undefined })"), draft);
check("an accessor parameter and result are ref", has("export fn createDebounced(ref source: string, ms: number): ref string"), draft);
check("a replacement updater retains the return type that a void callback would discard",
  has("export fn makeState(initial: any): [unknown, (update: <T>(state: T) => T | void) => void]"), draft);
check("a tuple keeps its ref part and its setter (instantiates is inferred from the ref)", has("export fn createToggle(initial: boolean): [ref boolean, (...args: any[]) => void]"), draft);
check("equal promise signatures get separate read / command decisions. No trust is inferred",
  ["find", "save"].every(name => draft.includes("// TODO " + name + ": io by default. Keep `fn` for commands. Use `pure fn` only for a reviewed, repeatable read") &&
    draft.includes("export fn " + name + "(): Promise<number>")), draft);
check("a void promise needs rejection handling, with no suggestion to mark a command pure", !/TODO createOrder: .*pure/.test(draft) &&
  /TODO createOrder: .*rejects/.test(draft) && has("export fn createOrder(): Promise<void>"), draft);
check("a plain result gets no store TODO", !/TODO useTheme: is the result a store/.test(draft), draft);
check("a hook instantiates, is io until a person writes `pure` (a TODO suggests it), with a TODO for its context", has("export fn useTheme(): string instantiates") && /\/\/ TODO useTheme: pure\? its name is a primitive's/.test(draft) && /\/\/ TODO useTheme: which context does this hook read\?/.test(draft), draft);
check("a component's JSX children are a View", has("export component Card(props: { title: string; children?: View })"), draft);
check("a function-typed children prop is a render prop (MO-11k)", has("export component List(props: { items: string[]; children: (item: any, index: any) => View })"), draft);
check("async functions returned directly and in tuples stay callable",
  has("export fn makeRequest(value: any): () => Promise<unknown>") &&
  has("export fn makePair(): readonly [ref number, () => Promise<unknown>]"), draft);
check("a promise keeps the commands on a private result type",
  has("export fn openPanel(): Promise<{ close: () => void; current: () => number }>"), draft);
check("a promise callback stays callable and the generic result stays async",
  has("export fn dispatch(run: () => Promise<any>): Promise<unknown>"), draft);
check("a nested callback retains its promise result",
  has("export fn acceptJob(options: { work: (...args: any[]) => Promise<any> }): void"), draft);
check("a callback parameter is a function type; an optional one keeps its `?` (MO-8e)", has("export fn onIdle(run: (...args: any[]) => any, delay?: number): void"), draft);
check("a function type is drafted pure, with `handler` suggested for one named like an event (MO-10g)", /\/\/ TODO watch: onChange: called later, outside any computation\? mark it `handler/.test(draft) && !/handler \(/.test(draft.split("\n").filter(l => !l.startsWith("//")).join("\n")), draft);
check("a component's on… prop is drafted pure too, with `handler` only suggested (MO-10g)", /\/\/ TODO Toggle: onToggle: called later, outside any computation\? mark it `handler/.test(draft) && has("export component Toggle(props: { on: boolean; onToggle: (...args: any[]) => any })"), draft);

// the run pass (src/declare-run.js): which hook reads which context, which provider provides it
fs.writeFileSync(path.join(ws, "ctx.mjs"), [
  "import { createContext, useContext, createComponent } from \"solid-js\";",
  "export const ThemeContext = createContext();",
  "export const useTheme = () => { const t = useContext(ThemeContext); if (!t) throw new Error(\"no theme\"); return t; };",
  "export const useLazy = () => ({ read: () => { const t = useContext(ThemeContext); if (!t) throw new Error(\"no theme yet\"); return t; } });",
  "export const useBroken = () => { throw new Error(\"always\"); };",
  "export const useFree = () => 1;",
  "export const ThemeProvider = props => createComponent(ThemeContext, { value: \"dark\", get children() { return props.children; } });",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "ctx.d.mts"), [
  "import type { JSX } from \"@solidjs/web\";",
  "import type { Context } from \"solid-js\";",
  "export declare const ThemeContext: Context<string | undefined>;",
  "export declare function useTheme(): string;",
  "export declare function useLazy(): { read: () => string };",
  "export declare function useFree(): number;",
  "export declare function useBroken(): number;",
  "export declare function ThemeProvider(props: { children?: JSX.Element }): JSX.Element;",
  "",
].join("\n"));
const r2 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/declare.js"), "./ctx.mjs", "--run", "--no-evidence", "--no-overlay"], { cwd: ws, encoding: "utf8" });
const ran = r2.stdout;
if (process.env.VERBOSE) console.log(ran, r2.stderr);
const hasRan = line => ran.split("\n").some(l => l.split("   //")[0] === line);
check("running: the exported context is named from its export", hasRan("export context theme"), ran + r2.stderr);
check("running: a hook that throws with no provider uses it", hasRan("export fn useTheme(): string uses(theme)"), ran);
check("running: a provider that lets it run provides it", hasRan("export component ThemeProvider(props: { children?: View }) provides(theme)"), ran);
check("running: a hook that reads its context only when its result is read uses it too", /export fn useLazy\(\): .* uses\(theme\)/.test(ran), ran);
check("running: a hook that throws under every context gets no invented one", /TODO useBroken: run with no provider it throws, and under each of this module's contexts too/.test(ran) && !/useBroken\(\).*uses\(/.test(ran), ran);
check("running: a hook that never throws keeps a TODO, not a claim", /TODO useFree: run with no provider, and its result read, it does not throw/.test(ran), ran);

// MO-11q: a kit's compound parts on its root (`Dialog.Trigger`), which read the root's context; an `aria-label` prop, and a
// value export
fs.writeFileSync(path.join(ws, "kit.mjs"), [
  "import { createContext, useContext, createComponent } from \"solid-js\";",
  "const DialogContext = createContext();",
  "const part = name => props => { if (!useContext(DialogContext)) throw new Error(`<Dialog.${name}> outside <Dialog>`); return props.children; };",
  "const Trigger = part(\"Trigger\"), Content = part(\"Content\");",
  "export const Dialog = Object.assign(props => createComponent(DialogContext, { value: {}, get children() { return props.children; } }), { Trigger, Content });",
  "export { Trigger };",
  "export const normalizeProps = { button: x => x };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "kit.d.mts"), [
  "import type { JSX } from \"@solidjs/web\";",
  "type Part = (props: { \"aria-label\"?: string; children?: JSX.Element }) => JSX.Element;",
  "export declare const Dialog: ((props: { open?: boolean; children?: JSX.Element }) => JSX.Element) & { Trigger: Part; Content: Part };",
  "export declare const Trigger: Part;",
  "export declare const normalizeProps: { button: (x: object) => object };",
  "",
].join("\n"));
const r3 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/declare.js"), "./kit.mjs", "--run", "--no-evidence", "--no-overlay"], { cwd: ws, encoding: "utf8" });
const kit = r3.stdout;
if (process.env.VERBOSE) console.log(kit, r3.stderr);
const kitHas = line => kit.split("\n").includes(line);
check("a compound root is a component that provides its parts' context (MO-11q, by running)", kitHas("export component Dialog(props: { open?: boolean | undefined; children?: View }) provides(dialog)"), kit + r3.stderr);
check("its parts are dotted members that use it (MO-11q, by running)", kitHas("export component Dialog.Trigger(props: { children?: View }) uses(dialog)") && kitHas("export component Dialog.Content(props: { children?: View }) uses(dialog)"), kit);
check("the same part exported by its own name gets the same rows; a prop a .d.rx cannot name (`aria-label`) is left out", kitHas("export component Trigger(props: { children?: View }) uses(dialog)") && /^export context dialog   \/\/ drafted by running: compound parts/m.test(kit), kit);
check("a value is declared a value (MO-8g)", kitHas("export const normalizeProps: typeof import(\"./kit.mjs\").normalizeProps"), kit);

// a package that ships .jsx (its solid build) runs compiled by the project's Solid compiler; a context it does not export is
// named after its hook (`usePanelContext` → panel), or as `--context` says
fs.writeFileSync(path.join(ws, "jsxkit.jsx"), [
  "import { createContext, useContext } from \"solid-js\";",
  "const PanelContext = createContext();",
  "export const usePanelContext = () => { const c = useContext(PanelContext); if (!c) throw new Error(\"no panel\"); return c; };",
  "export const Panel = props => <PanelContext value={{}}><section>{props.children}</section></PanelContext>;",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "jsxkit.d.ts"), [
  "import type { JSX } from \"@solidjs/web\";",
  "export declare function usePanelContext(): object;",
  "export declare function Panel(props: { children?: JSX.Element }): JSX.Element;",
  "",
].join("\n"));
const r4 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/declare.js"), "./jsxkit.jsx", "--run", "--no-evidence", "--no-overlay"], { cwd: ws, encoding: "utf8" });
if (process.env.VERBOSE) console.log(r4.stdout, r4.stderr);
check("a .jsx module runs compiled; its hook's context is named after the hook", /^rx-declare: ran 1 hook: 1 read a context/m.test(r4.stderr) && r4.stdout.split("\n").includes("export fn usePanelContext(): object uses(panel)") && /^export context panel /m.test(r4.stdout), r4.stdout + r4.stderr);
const r5 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/declare.js"), "./jsxkit.jsx", "--context", "sidePanel", "--run", "--no-evidence", "--no-overlay"], { cwd: ws, encoding: "utf8" });
check("--context names it", r5.stdout.split("\n").includes("export fn usePanelContext(): object uses(sidePanel)"), r5.stdout + r5.stderr);

// a hook that warns, not throws, with no provider reads its context too
fs.writeFileSync(path.join(ws, "warns.mjs"), [
  "import { createContext, useContext } from \"solid-js\";",
  "export const RouterContext = createContext();",
  "export const useRouter = () => { const r = useContext(RouterContext); if (!r) console.warn(\"useRouter must be used inside a <RouterProvider>\"); return r; };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "warns.d.mts"), ["import type { Context } from \"solid-js\";", "export declare const RouterContext: Context<object | undefined>;", "export declare function useRouter(): object | undefined;", ""].join("\n"));
const r6 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/declare.js"), "./warns.mjs", "--run", "--no-evidence", "--no-overlay"], { cwd: ws, encoding: "utf8" });
check("running: a hook that warns with no provider uses the context it warns about", /^export fn useRouter\(\): .* uses\(router\)$/m.test(r6.stdout), r6.stdout + r6.stderr);

const t = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: ws, encoding: "utf8" });
check("the draft parses and passes rx-tsc against the module's own types (TY-6)", t.status === 0 && t.stdout.trim() === "", { status: t.status, out: t.stdout + t.stderr });

// The app's own JS module with no TypeScript declarations (its types inferred from its source): an overlay row (`...`)
// has no declarations to take its signature from (MO-8m, TY-6f) and the importer would read the module untyped (TS7016
// under noImplicitAny), so the draft writes full signatures, which stand in as its types (TY-4b). Found by the misuse
// benchmark's tracker (client.js, history.js) in its drafted modes. The control: the same module with an overlay row a
// person wrote is refused by TY-6 and leaves the import untyped.
{
  const u = path.join(ws, "untyped"); fs.mkdirSync(u, { recursive: true });
  fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(u, "node_modules"), "dir");
  fs.writeFileSync(path.join(u, "hist.js"), "export function makeLog(size) { const items = []; return { push(x) { items.push(x); if (items.length > size) items.shift(); }, size: () => items.length }; }\n");
  fs.writeFileSync(path.join(u, "main.rx"), 'import { makeLog } from "./hist.js"\nexport default component App() {\n  <button onClick={() => { makeLog(3) }}>add</button>\n}\n');
  fs.writeFileSync(path.join(u, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["main.rx"] }, null, 2));
  const d = spawnSync(process.execPath, [path.join(__dirname, "../bin/declare.js"), "./hist.js", "--out", "hist.d.rx", "--app", u], { cwd: u, encoding: "utf8" });
  const text = fs.existsSync(path.join(u, "hist.d.rx")) ? fs.readFileSync(path.join(u, "hist.d.rx"), "utf8") : d.stderr;
  const rows = text.split("\n").filter(l => l.startsWith("export "));
  check("an untyped local JS module is drafted with full signatures, not overlays (no TypeScript declarations to overlay)", d.status === 0 && rows.length === 1 && /^export fn makeLog\(size: [^)]*\)/.test(rows[0]) && !rows[0].includes("(...)"), text);
  const ok = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: u, encoding: "utf8" });
  check("...and rx-tsc accepts the program with it (no TS7016, no DECLARATION_MISMATCH)", ok.status === 0 && !/TS7016|DECLARATION_MISMATCH/.test(ok.stdout), { status: ok.status, out: ok.stdout + ok.stderr });
  fs.writeFileSync(path.join(u, "hist.d.rx"), "export fn makeLog(...)\n");
  const bad = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: u, encoding: "utf8" });
  check("control: an overlay row over the same untyped module is refused (DECLARATION_MISMATCH) and the import is untyped (TS7016)", bad.status !== 0 && /DECLARATION_MISMATCH/.test(bad.stdout) && /TS7016/.test(bad.stdout), { status: bad.status, out: bad.stdout });
}

// A draft rx-declare wrote for what the app imported then, and an app that now imports one more name: NOT_EXPORTED names
// the command that drafts it again (not "remove the `//@ generated` line", which would make every row of the draft a
// reviewed decision), and following it clears the refusal while the draft stays a draft. Found by the misuse benchmark
// (q35/q37/q38: a case's new import was judged against the control's draft). The control: the stale draft is refused.
{
  const u = path.join(ws, "redraft"); fs.mkdirSync(u, { recursive: true });
  fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(u, "node_modules"), "dir");
  fs.writeFileSync(path.join(u, "api.js"), "export function track(name) { console.log(name); }\nexport function label() { return 'x'; }\n");
  fs.writeFileSync(path.join(u, "api.d.ts"), "export declare function track(name: string): void;\nexport declare function label(): string;\n");
  fs.writeFileSync(path.join(u, "main.rx"), 'import { track } from "./api.js"\nexport default component App() {\n  <button onClick={() => { track("a") }}>add</button>\n}\n');
  fs.writeFileSync(path.join(u, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["main.rx"] }, null, 2));
  const draftIt = () => spawnSync(process.execPath, [path.join(__dirname, "../bin/declare.js"), "./api.js", "--out", "api.d.rx", "--app", u], { cwd: u, encoding: "utf8" });
  const first = draftIt();
  const before = fs.readFileSync(path.join(u, "api.d.rx"), "utf8");
  check("redraft: the first draft covers what the app imports (track), not label", first.status === 0 && /^export fn track\b/m.test(before) && !/^export fn label\b/m.test(before), before);
  fs.writeFileSync(path.join(u, "main.rx"), 'import { track, label } from "./api.js"\nexport default component App() {\n  <button onClick={() => { track(label()) }}>add</button>\n}\n');
  const stale = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: u, encoding: "utf8" });
  check("control: the app's new import against the stale draft is NOT_EXPORTED, naming `rx-declare ./api.js --out api.d.rx` and not the removal of the `//@ generated` line",
    stale.status !== 0 && /NOT_EXPORTED: api\.d\.rx declares no export label .*run `rx-declare \.\/api\.js --out api\.d\.rx` again/.test(stale.stdout) && !/line removed/.test(stale.stdout), { status: stale.status, out: stale.stdout });
  const again = draftIt();
  const after = fs.readFileSync(path.join(u, "api.d.rx"), "utf8");
  const ok = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: u, encoding: "utf8" });
  check("redraft: running it again drafts label too, still a draft (`//@ generated`), and the refusal is gone",
    again.status === 0 && /^export fn label\b/m.test(after) && /^\/\/@ generated \.\/api\.js \(rx-declare\)/.test(after) && !/NOT_EXPORTED/.test(ok.stdout), { after, out: ok.stdout });
}

// One module, one key (2026-12-15, review item 6): `--app` named through a link (macOS's /var is /private/var; a linked
// workspace) scopes the draft as the same folder named by its real path does. Before, the app's imports were keyed by the
// linked path and the module by the working folder's real one, so the draft found no importer and drafted every export,
// or (an app with two modules) lost the names one of them read. The control: the real path scopes it alike.
{
  const real = path.join(ws, "alias-real"); fs.mkdirSync(path.join(real, "pages"), { recursive: true });
  const link = path.join(ws, "alias-link"); fs.symlinkSync(real, link, "dir");
  fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(real, "node_modules"), "dir");
  fs.writeFileSync(path.join(real, "api.js"), "export function track(name) { console.log(name); }\nexport function label() { return 'x'; }\nexport function unused() { return 1; }\n");
  fs.writeFileSync(path.join(real, "api.d.ts"), "export type Role = 'admin' | 'user';\nexport declare function track(name: Role): void;\nexport declare function label(): string;\nexport declare function unused(): number;\n");
  fs.writeFileSync(path.join(real, "main.rx"), 'import { track } from "./api.js"\nimport Page from "./pages/page.rx"\nexport default component App() {\n  <button onClick={() => { track("admin") }}>add</button>\n  <Page />\n}\n');
  fs.writeFileSync(path.join(real, "pages/page.rx"), 'import { label } from "../api.js"\nexport default component Page() {\n  <p>{label()}</p>\n}\n');
  const draft = (cwd, ...app) => {
    const d = spawnSync(process.execPath, [path.join(__dirname, "../bin/declare.js"), "./api.js", "--out", "api.d.rx", ...app.flatMap(a => ["--app", a])], { cwd, encoding: "utf8" });
    const text = fs.existsSync(path.join(real, "api.d.rx")) ? fs.readFileSync(path.join(real, "api.d.rx"), "utf8") : "";
    fs.rmSync(path.join(real, "api.d.rx"), { force: true });
    return { status: d.status, text, err: d.stderr };
  };
  const scoped = r => r.status === 0 && /^export fn track\b/m.test(r.text) && /^export fn label\b/m.test(r.text) && !/^export fn unused\b/m.test(r.text) && !/drafting every export/.test(r.err);
  const ctl = draft(real, real);
  check("control: --app by the real path scopes the draft to what main.rx and pages/page.rx import (track, label; not unused)", scoped(ctl), ctl);
  const viaDir = draft(real, link);
  check("--app naming the folder through a link scopes the draft alike", scoped(viaDir), viaDir);
  const viaFile = draft(real, path.join(link, "main.rx"));
  check("--app naming the entry through a link follows its import of pages/page.rx and keeps label", scoped(viaFile), viaFile);
  const fromLink = draft(link, path.join(link, "main.rx"));
  check("run from the linked folder with a linked entry, the draft is scoped alike", scoped(fromLink), fromLink);
}

// rx-declare runs a package as a browser bundle imports it: an ESM-only package whose `exports` maps subpaths by a
// pattern (`"./*": { "import": "./dist/*.mjs" }`) is found, as the crate finds its declaration
{
  const pkg = path.join(ws, "node_modules-pat/node_modules/kit"); fs.mkdirSync(path.join(pkg, "dist/menu"), { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "kit", type: "module", exports: { ".": { import: "./dist/index.mjs" }, "./*": { import: "./dist/*.mjs" }, "./menu/*": { import: "./dist/menu/*.mjs" } } }));
  for (const f of ["dist/index.mjs", "dist/button.mjs", "dist/menu/item.mjs"]) fs.writeFileSync(path.join(pkg, f), "export const x = 1;\n");
  const { resolveModule } = require("../src/declare-run.js");
  const from = path.join(ws, "node_modules-pat");
  check("an exports pattern resolves (./* and the longer ./menu/*), as the crate's packageDeclaration does", resolveModule("kit/button", from) === path.join(pkg, "dist/button.mjs") && resolveModule("kit/menu/item", from) === path.join(pkg, "dist/menu/item.mjs") && resolveModule("kit", from) === path.join(pkg, "dist/index.mjs") && resolveModule("kit/nope", from) === null, [resolveModule("kit/button", from), resolveModule("kit/menu/item", from), resolveModule("kit", from)]);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
