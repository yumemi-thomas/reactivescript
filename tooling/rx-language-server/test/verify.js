// `rx-verify` (bin/verify.js) on a small module: a hook that really reads a context passes, one that does not is a
// mismatch, as are an export the module lacks and an "error" that is not an Error subclass.
//   node test/verify.js
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const ws = path.join(__dirname, "../.test/verify");
fs.rmSync(ws, { recursive: true, force: true });
fs.mkdirSync(ws, { recursive: true });
fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(ws, "node_modules"), "dir");
fs.writeFileSync(path.join(ws, "lib.mjs"), [
  "import { createContext, useContext } from \"solid-js\";",
  "const Theme = createContext();",
  "export const useTheme = () => { const t = useContext(Theme); if (!t) throw new Error(\"no theme\"); return t; };",
  "export const useClock = () => Date.now();",
  "export class NotFound extends Error {}",
  "export class Plain {}",
  "// what a store-backed hook does: a field read waits on an async memo, and throws its error",
  "export const useLoad = opts => { const d = createMemo(() => opts().load()); return { get data() { return d(); }, get size() { return 1; } }; };",
  "export const useEager = opts => { const d = createMemo(() => opts().load()); return { get data() { return 1; }, get size() { return d(); } }; };",
  "export const useLater = opts => { const o = getOwner(); return { run: () => runWithOwner(o, () => { const t = useContext(Theme); if (!t) throw new Error(\"no theme\"); return opts().x + t; }) }; };",
  "export const useWrongly = opts => ({ run: () => opts().x });",
  "export { Theme };",
  "export const usePair = () => { const [g] = createSignal(1); return [g, v => {}]; };",
  "export const useBadRef = () => [1, () => {}];",
  "export const double = n => n * 2;",
  "export const roll = () => Math.random();",
  "export const ThemeProvider = props => createComponent(Theme, { value: \"x\", get children() { return props.children; } });",
  "export const FakeProvider = props => props.children;",
  "",
].join("\n").replace("import { createContext, useContext }", "import { createContext, useContext, createMemo, getOwner, runWithOwner, createSignal, createComponent }"));
fs.writeFileSync(path.join(ws, "lib.probe.mjs"), [
  "import { createComponent } from \"solid-js\";",
  "import { Theme } from \"./lib.mjs\";",
  "export const provide = children => createComponent(Theme, { value: \"dark\", get children() { return children(); } });",
  "export const probes = {",
  "  useLoad: { args: () => [() => ({ load: async () => [1] })], fail: () => [() => ({ load: async () => { throw new Error(\"down\"); } })] },",
  "  useEager: { args: () => [() => ({ load: async () => 2 })] },",
  "  useLater: { args: () => [() => ({ x: \"a\" })], run: r => r.run() },",
  "  useWrongly: { args: () => [() => ({ x: \"a\" })], run: r => r.nope() },",
  "  double: { args: () => [3] },",
  "};",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "lib.d.rx"), [
  "export context theme",
  "export pure fn useTheme(): string uses(theme)",
  "export pure fn useClock(): number uses(theme)",
  "export pure fn useMissing(): number",
  "export error NotFound",
  "export error Plain",
  "export pure fn useLoad(ref opts: { load: () => Promise<any> }): { data: pending fails(Error) any; size: number }",
  "export pure fn useEager(ref opts: { load: () => Promise<any> }): { data: any; size: number }",
  "export pure fn useLater(ref opts: { x: string }): any uses(theme)",
  "export pure fn useWrongly(ref opts: { x: string }): any uses(theme)",
  "export pure fn usePair(): [ref number, (v: number) => void]",
  "export pure fn useBadRef(): [ref number, () => void]",
  "export pure fn double(n: number): number",
  "export pure fn roll(): number",
  "export component ThemeProvider(props: { children?: View }) provides(theme)",
  "export component FakeProvider(props: { children?: View }) provides(theme)",
  "",
].join("\n"));

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(got).slice(0, 2000)}` : ""}`);
}
const r = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "lib.d.rx"], { cwd: ws, encoding: "utf8" });
const out = r.stdout + r.stderr;
check("a hook that throws with no provider holds its uses(…)", /lib\.d\.rx:2 ok\s+useTheme: uses\(…\) holds/.test(out), out);
check("a hook that does not is a mismatch", /lib\.d\.rx:3 MISMATCH\s+useClock: declared uses\(…\), but called with no provider it neither throws nor warns/.test(out), out);
check("an export the module lacks is a mismatch", /lib\.d\.rx:4 MISMATCH\s+useMissing: lib\.mjs exports nothing by that name/.test(out), out);
check("an error class is checked to be an Error subclass", /lib\.d\.rx:5 ok\s+NotFound/.test(out) && /lib\.d\.rx:6 MISMATCH\s+Plain: declared an error/.test(out), out);
check("a probe's fields: a held, failing field read as declared", /lib\.d\.rx:7 ok\s+useLoad: its fields read as declared \(data held, then answered\)/.test(out), out);
check("a probe's failing arguments fail with the declared class", /lib\.d\.rx:7 ok\s+useLoad: under the failing arguments it fails with Error/.test(out), out);
check("a field that holds without holds is a mismatch", /lib\.d\.rx:8 MISMATCH\s+useEager: size holds/.test(out), out);
check("a hook that reads its context only when used: the probe's run finds it", /lib\.d\.rx:9 ok\s+useLater: uses\(…\) holds/.test(out), out);
check("a probe whose run throws under its providers too is not evidence", /lib\.d\.rx:10 unverified useWrongly: the probe's run throws under its providers too/.test(out), out);
check("a tuple's ref part is read as an accessor", /lib\.d\.rx:11 ok\s+usePair: its fields read as declared/.test(out), out);
check("a ref part that is not an accessor is a mismatch", /lib\.d\.rx:12 MISMATCH\s+useBadRef: 0 is declared ref, but is not an accessor/.test(out), out);
check("pure: two calls answering alike is not contradicted, and not verified either", /lib\.d\.rx:13 unverified\s+double: pure not contradicted/.test(out), out);
check("pure that answers differently is a mismatch", /lib\.d\.rx:14 MISMATCH\s+roll: declared pure, but two calls/.test(out), out);
check("provides: a hook of the file runs under the component", /lib\.d\.rx:15 ok\s+ThemeProvider: provides\(theme\) holds: useTheme runs under it/.test(out), out);
check("a component that provides nothing is a mismatch", /lib\.d\.rx:16 MISMATCH\s+FakeProvider: declared provides\(theme\), but useTheme, which uses it, still fails under it/.test(out), out);
check("mismatches fail the run", r.status === 1, r.status);

// MO-10i (2026-12-13): what a fn writes into what it is given. A `.rx` source's value is read-only to JS (Solid refuses the
// write in development and drops it in production), so a `pure` fn, or a `draft` fn's other parameters, must not be written.
// Only plain records and arrays are watched; a class instance is the fn's to change, and is not.
fs.writeFileSync(path.join(ws, "args.mjs"), [
  "export const sortCopy = xs => [...xs].sort((a, b) => a - b);",
  "export const sortInPlace = xs => xs.sort((a, b) => a - b);",
  "export const rename = o => { o.name = o.name.trim(); return o.name; };",
  "export class Box { v = 1 }",
  "export const bump = b => { b.v++; return 0; };",
  "export const fillOk = (out, src) => { out.push(...src); };",
  "export const fillDrain = (out, src) => { out.push(...src); src.length = 0; };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "args.probe.mjs"), [
  "import { Box } from \"./args.mjs\";",
  "export const probes = {",
  "  sortCopy: { args: () => [[3, 1, 2]] },",
  "  sortInPlace: { args: () => [[3, 1, 2]] },",
  "  rename: { args: () => [{ name: \" a \" }] },",
  "  bump: { args: () => [new Box()] },",
  "  fillOk: { args: () => [[], [1, 2]] },",
  "  fillDrain: { args: () => [[], [1, 2]] },",
  "};",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "args.d.rx"), [
  "export pure fn sortCopy(xs: number[]): number[]",
  "export pure fn sortInPlace(xs: number[]): number[]",
  "export pure fn rename(o: { name: string }): string",
  "export pure fn bump(b: any): number",
  "export fn fillOk(draft out: number[], src: number[]): void",
  "export fn fillDrain(draft out: number[], src: number[]): void",
  "",
].join("\n"));
const ra = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "args.d.rx"], { cwd: ws, encoding: "utf8" });
const outA = ra.stdout + ra.stderr;
check("args: a pure fn that copies before changing is not contradicted", /args\.d\.rx:1 unverified\s+sortCopy: pure not contradicted: two calls with the same arguments answer alike and write nothing into what they are given/.test(outA), outA);
check("args: a pure fn that sorts what it is given in place is a mismatch", /args\.d\.rx:2 MISMATCH\s+sortInPlace: declared pure, but it writes into what it is given \(xs\[0\]/.test(outA), outA);
check("args: a write into a field of a record argument is named by its parameter", /args\.d\.rx:3 MISMATCH\s+rename: declared pure, but it writes into what it is given \(o\.name\)/.test(outA), outA);
check("args: a class instance is not watched (the fn's to change), so it is not contradicted", /args\.d\.rx:4 unverified\s+bump: pure not contradicted/.test(outA), outA);
check("args: a draft fn that writes only its draft holds", /args\.d\.rx:5 ok\s+fillOk: it changes its `draft` parameter in place during the call/.test(outA), outA);
check("args: a draft fn that also empties another parameter is a mismatch", /args\.d\.rx:6 MISMATCH\s+fillDrain: it writes into a parameter not declared `draft` \(src\.length\)/.test(outA), outA);

// MO-11r, MO-10i: placement rows against a scene, and drafts. A small router that renders a child route at its parent's
// outlet; a "flat" one, declared the same, that renders every route side by side; a store whose setter hands its draft,
// and one that hands a copy.
const router = (flat) => [
  "import { createContext, useContext, createComponent } from \"solid-js\";",
  "const Level = createContext();",
  "export const createRootRoute = o => ({ comp: o.component, children: [] });",
  "export const createRoute = o => { const r = { comp: o.component, children: [] }; o.getParentRoute().children.push(r); return r; };",
  flat
    ? "export const RouterProvider = props => [createComponent(props.router.comp, {}), ...props.router.children.map(c => createComponent(c.comp, {}))];"
    : "export const RouterProvider = props => createComponent(Level, { value: props.router, get children() { return createComponent(props.router.comp, {}); } });",
  flat
    ? "export const Outlet = () => null;"
    : "export const Outlet = () => { const r = useContext(Level); const c = r.children[0]; return c ? createComponent(Level, { value: c, get children() { return createComponent(c.comp, {}); } }) : null; };",
  "",
].join("\n");
const routerDecl = [
  "export context router",
  "export pure fn createRootRoute(options: { component?: Component }): any renders(later)",
  "export pure fn createRoute(options: { getParentRoute: () => any; component?: Component }): any renders(later) nests(component under getParentRoute)",
  "export component RouterProvider(props: { router: renders any }) provides(router)",
  "export component Outlet(props: {}) uses(router) outlet",
  "",
].join("\n");
const scene = [
  "export const scene = (lib, h) => {",
  "  const Root = h.component(\"Root\", () => h.s.createComponent(lib.Outlet, {}));",
  "  const Person = h.component(\"Person\");",
  "  const root = lib.createRootRoute({ component: Root });",
  "  lib.createRoute({ getParentRoute: () => root, component: Person });",
  "  return () => h.s.createComponent(lib.RouterProvider, { router: root });",
  "};",
  "",
].join("\n");
for (const [name, flat] of [["nested", false], ["flat", true]]) {
  fs.writeFileSync(path.join(ws, `${name}.mjs`), router(flat));
  fs.writeFileSync(path.join(ws, `${name}.d.rx`), routerDecl);
  fs.writeFileSync(path.join(ws, `${name}.probe.mjs`), scene);
}
fs.writeFileSync(path.join(ws, "store.mjs"), [
  "import { createStore } from \"solid-js\";",
  "export const makeStore = init => createStore(init);",
  "export const copyStore = init => { const [s, set] = createStore(init); return [s, fn => fn({ ...s })]; };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "store.d.rx"), [
  "export pure fn makeStore(init: any): [any, (update: (draft state: any) => any) => void]",
  "export pure fn copyStore(init: any): [any, (update: (draft state: any) => any) => void]",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "unscened.mjs"), router(false));
fs.writeFileSync(path.join(ws, "unscened.d.rx"), routerDecl);
fs.writeFileSync(path.join(ws, "kit.mjs"), [
  "import { createContext, useContext, createComponent } from \"solid-js\";",
  "const Ctx = createContext();",
  "const Trigger = props => { if (!useContext(Ctx)) throw new Error(\"<Dialog.Trigger> outside <Dialog>\"); return props.children; };",
  "const Title = props => props.children;   // declared uses(dialog), but reads nothing",
  "export const Dialog = Object.assign(props => createComponent(Ctx, { value: {}, get children() { return props.children; } }), { Trigger, Title });",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "kit.d.rx"), [
  "export context dialog",
  "export component Dialog(props: { children?: View }) provides(dialog)",
  "export component Dialog.Trigger(props: { children?: View }) uses(dialog)",
  "export component Dialog.Title(props: { children?: View }) uses(dialog)",
  "",
].join("\n"));
const r2 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "nested.d.rx", "flat.d.rx", "store.d.rx", "unscened.d.rx", "kit.d.rx"], { cwd: ws, encoding: "utf8" });
const out2 = r2.stdout + r2.stderr;
if (process.env.VERBOSE) console.log(out2);
check("placement: a child route renders inside its parent's component, at its outlet (nests … under, by a scene)", /nested\.d\.rx:3 ok\s+createRoute: placement holds: Person inside Root, at its outlet/.test(out2), out2);
check("placement: renders(later) — the carried components render inside the component whose prop renders them", /nested\.d\.rx:2 ok\s+createRootRoute: placement holds: Root inside RouterProvider/.test(out2), out2);
check("placement: a library that renders the child beside its parent is a mismatch", /flat\.d\.rx:3 MISMATCH\s+createRoute: Person renders outside its parent's Root/.test(out2), out2);
check("draft: a setter that hands its draft holds", /store\.d\.rx:1 ok\s+makeStore: draft holds/.test(out2), out2);
check("draft: one that hands a copy is a mismatch", /store\.d\.rx:2 MISMATCH\s+copyStore: declared a draft callback, but a write to what it is handed is not kept/.test(out2), out2);
check("a compound part that fails alone and renders inside its root holds its uses(…) (MO-11q)", /kit\.d\.rx:3 ok\s+Dialog\.Trigger: uses\(…\) holds: it fails alone and renders inside Dialog/.test(out2), out2);
check("a part declared uses(…) that reads nothing is a mismatch", /kit\.d\.rx:4 MISMATCH\s+Dialog\.Title: declared uses\(dialog\), but rendered with no provider it neither fails nor warns/.test(out2), out2);
check("the root's provides(…) is checked through a part that uses it alone: it fails without it and renders under it", /kit\.d\.rx:2 ok\s+Dialog: provides\(dialog\) holds: Dialog\.Trigger, which uses it alone, fails without it and renders under it/.test(out2), out2);
check("placement with no scene is not verified, and says so", /unscened\.d\.rx:3 unverified createRoute: where it renders what it is given is not run: give a scene/.test(out2), out2);

// MO-10g: a callback row checked by running — the library calls it outside tracking (a handler), inside a computation
// (a mismatch: the parameter would be `ref`), or never under the probe (unverified).
// MO-8j: `--record` writes what running showed; strict mode refuses the rows not recorded as verified, unless `trusted`.
fs.writeFileSync(path.join(ws, "cb.mjs"), [
  "import { createMemo } from \"solid-js\";",
  "export const onTick = cb => { queueMicrotask(() => cb(1)); };",
  "export const watchIn = cb => { const m = createMemo(() => cb(2)); m(); };",
  "export const never = cb => {};",
  "export const later = n => n;",
  "export const watchTracked = cb => { const m = createMemo(() => cb(2)); m(); };",
  "export const watchPure = cb => { const m = createMemo(() => cb(2)); m(); };",
  "export const eager = cb => { cb(3); };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "cb.probe.mjs"), [
  "export const probes = {",
  "  onTick: { args: () => [n => {}] },",
  "  watchIn: { args: () => [n => n] },",
  "  never: { args: () => [n => {}] },",
  "  watchTracked: { args: () => [n => n] },",
  "  watchPure: { args: () => [n => n] },",
  "  eager: { args: () => [n => {}] },",
  "};",
  "",
].join("\n"));
const cbDecl = [
  "export fn onTick(cb: handler (n: number) => void): void",
  "export fn watchIn(cb: handler (n: number) => number): void",
  "export fn never(cb: (n: number) => void): void",
  "export fn later(n: number): number trusted",
  "export fn watchTracked(cb: tracked (n: number) => number): void",
  "export fn watchPure(cb: (n: number) => number): void",
  "export fn eager(cb: handler (n: number) => void): void",
  "",
].join("\n");
fs.writeFileSync(path.join(ws, "cb.d.rx"), cbDecl);
fs.rmSync(path.join(ws, "cb.verified.json"), { force: true });
const { checkStrict } = require("../src/strict.js");
const before = checkStrict(path.join(ws, "cb.d.rx"));
check("strict: with no record, every row but the trusted one is refused", before.length === 6 && before.every(u => /nothing verified it/.test(u.message)) && !before.some(u => u.name === "later"), before);
const r3 = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "cb.d.rx"], { cwd: ws, encoding: "utf8" });
const out3 = r3.stdout + r3.stderr;
if (process.env.VERBOSE) console.log(out3);
check("callback: called outside tracking holds, as a handler", /cb\.d\.rx:1 ok\s+onTick: callback cb holds/.test(out3), out3);
check("callback: declared handler and called inside a computation is a mismatch (MO-10g)", /cb\.d\.rx:2 MISMATCH\s+watchIn: cb is declared handler, but the library calls it inside a computation/.test(out3), out3);
check("callback: an unmarked function type is pure, which holds inside a computation too", /cb\.d\.rx:6 ok\s+watchPure: cb is pure, as declared/.test(out3), out3);
check("callback: declared tracked and called inside a computation holds (MO-10j)", /cb\.d\.rx:5 ok\s+watchTracked: cb is tracked, as declared/.test(out3), out3);
check("callback: a handler called synchronously during the call that hands it over is a mismatch (AC-1h)", /cb\.d\.rx:7 MISMATCH\s+eager: cb is declared handler, but the library calls it synchronously during the call/.test(out3), out3);
check("callback: never called under the probe is unverified", /cb\.d\.rx:3 unverified never: callback cb never called/.test(out3), out3);
check("--record writes the record beside the declaration", fs.existsSync(path.join(ws, "cb.verified.json")) && /recorded/.test(out3), out3);
const after = checkStrict(path.join(ws, "cb.d.rx"));
check("strict: a verified row passes; a mismatched or unverified one is refused, saying why", after.length === 3 && /mismatch/.test(after.find(u => u.name === "watchIn")?.message) && /could not check/.test(after.find(u => u.name === "never")?.message), after);
fs.writeFileSync(path.join(ws, "cb.d.rx"), cbDecl.replace("onTick(cb: handler (n: number) => void)", "onTick(cb: handler (n: number) => number)"));
const edited = checkStrict(path.join(ws, "cb.d.rx"));
check("strict: a row edited since the record is not verified any more", edited.some(u => u.name === "onTick" && /changed since/.test(u.message)), edited);

// O-4a: a callback the library still holds once the call, its result and its owner are gone is kept, which the row
// must say (`keeps(cb)`); one it calls and lets go, or frees when its owner is disposed, is not
fs.writeFileSync(path.join(ws, "keep.mjs"), [
  "import { onCleanup } from \"solid-js\";",
  "const list = [];",
  "export const register = cb => { list.push(cb); };",
  "export const registerKept = cb => { list.push(cb); };",
  "export const run = cb => { cb(1); };",
  "export const scoped = cb => { const t = setInterval(() => cb(1), 1000); onCleanup(() => clearInterval(t)); };",
  "export const unscoped = cb => { setInterval(() => cb(1), 1000); };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "keep.probe.mjs"), [
  "export const probes = {",
  "  register: { args: () => [n => {}] },",
  "  registerKept: { args: () => [n => {}] },",
  "  run: { args: () => [n => {}] },",
  "  scoped: { args: () => [n => {}] },",
  "  unscoped: { args: () => [n => {}] },",
  "};",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "keep.d.rx"), [
  "export fn register(cb: handler (n: number) => void): void",
  "export fn registerKept(cb: handler (n: number) => void): void keeps(cb)",
  "export fn run(cb: handler (n: number) => void): void",
  "export fn scoped(cb: handler (n: number) => void): void",
  "export fn unscoped(cb: handler (n: number) => void): void",
  "",
].join("\n"));
const rk = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "keep.d.rx"], { cwd: ws, encoding: "utf8" });
const outk = rk.stdout + rk.stderr;
if (process.env.VERBOSE) console.log(outk);
check("keeps: a callback the library stores, undeclared, is a mismatch (O-4a)", /keep\.d\.rx:1 MISMATCH\s+register: the library keeps cb after the call/.test(outk), outk);
check("keeps: declared, and held after the call, holds", /keep\.d\.rx:2 ok\s+registerKept: keeps\(cb\) holds/.test(outk), outk);
check("keeps: a callback called and let go is not kept", /keep\.d\.rx:3 ok\s+run: cb is not kept/.test(outk), outk);
check("keeps: a callback freed when its owner is disposed is not kept", /keep\.d\.rx:4 ok\s+scoped: cb is not kept/.test(outk), outk);
check("keeps: a timer never cleared keeps it", /keep\.d\.rx:5 MISMATCH\s+unscoped: the library keeps cb after the call/.test(outk), outk);
check("keeps: a mismatch fails the run", rk.status === 1, rk.status);

// MO-10a: a pure fn declared `instantiates` is run for it: nothing global written, and nothing the call starts outliving
// its owner. Two calls may share their answer (a loop counted by reference); each way to break the claim is a mismatch.
fs.writeFileSync(path.join(ws, "make.mjs"), [
  "import { onCleanup, createSignal } from \"solid-js\";",
  "const shared = { n: 0 };",
  "const cache = [];",
  "const bus = new EventTarget();",
  "export const fresh = () => { const [n, setN] = createSignal(0); return { n, inc: () => setN(n() + 1) }; };",
  "export const owned = () => { const t = setInterval(() => {}, 1000); const on = () => {}; bus.addEventListener(\"resize\", on); onCleanup(() => { clearInterval(t); bus.removeEventListener(\"resize\", on); }); return { t }; };",
  "export const deferred = () => { const o = { ready: false }; setTimeout(() => { o.ready = true; }, 0); return o; };",
  "export const singleton = () => shared;",
  "export const leaky = () => { setInterval(() => {}, 1000); return {}; };",
  "export const listening = () => { const on = () => {}; bus.addEventListener(\"resize\", on); return { on }; };",
  "export const global = () => { globalThis.__rxProbeLeak = 1; return {}; };",
  "export const cached = () => { const o = {}; cache.push(o); return o; };",
  "export const needs = x => ({ x: x.y });",
  "export const stopper = () => () => {};",
  // hosts that look for a browser, find none in Node, and so never run what they would register there
  "export const windowed = () => { if (typeof window === \"undefined\") return {}; window.addEventListener(\"resize\", () => {}); return {}; };",
  "export const observed = () => { if (!globalThis.ResizeObserver) return {}; new ResizeObserver(() => {}).observe(document.body); return {}; };",
  "export const vibrating = () => { if (!(\"vibrate\" in navigator)) return {}; setInterval(() => navigator.vibrate(1), 1000); return {}; };",
  "export const framed = () => { const raf = globalThis.requestAnimationFrame ?? (f => setTimeout(f, 16)); raf(() => {}); return {}; };",
  // a host that leaks with no browser in sight is still a mismatch, and one that reads what Node has is still shown
  "export const leakyWindowed = () => { setInterval(() => {}, 1000); return typeof window === \"undefined\" ? {} : {}; };",
  "export const language = () => ({ lang: navigator.language });",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "make.d.rx"), [
  "export pure fn fresh(): { n: () => number } instantiates",
  "export pure fn owned(): { t: unknown } instantiates",
  "export pure fn deferred(): { ready: boolean } instantiates",
  "export pure fn singleton(): { n: number } instantiates",
  "export pure fn leaky(): {} instantiates",
  "export pure fn listening(): { on: (e: Event) => void } instantiates",
  "export pure fn global(): {} instantiates",
  "export pure fn cached(): {} instantiates",
  "export pure fn needs(x: { y: number }): { x: number } instantiates",
  "export pure fn stopper(): () => void instantiates",
  "export pure fn windowed(): {} instantiates",
  "export pure fn observed(): {} instantiates",
  "export pure fn vibrating(): {} instantiates",
  "export pure fn framed(): {} instantiates",
  "export pure fn leakyWindowed(): {} instantiates",
  "export pure fn language(): { lang: string } instantiates",
  "",
].join("\n"));
const rm = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "make.d.rx"], { cwd: ws, encoding: "utf8" });
const outm = rm.stdout + rm.stderr;
if (process.env.VERBOSE) console.log(outm);
check("instantiates: an instance with nothing outliving the owner holds", /make\.d\.rx:1 ok\s+fresh: instantiates holds/.test(outm), outm);
check("instantiates: a timer and a listener cleaned up with the owner hold", /make\.d\.rx:2 ok\s+owned: instantiates holds/.test(outm), outm);
check("instantiates: a one-shot timer that has fired holds nothing", /make\.d\.rx:3 ok\s+deferred: instantiates holds/.test(outm), outm);
check("instantiates: one answer shared by every caller holds (MO-10a asks for the region, not a new object)", /make\.d\.rx:4 ok\s+singleton: instantiates holds/.test(outm), outm);
check("instantiates: an interval never cleared is a mismatch", /make\.d\.rx:5 MISMATCH\s+leaky: declared `instantiates`, but once its owner is disposed the call still holds a setInterval/.test(outm), outm);
check("instantiates: a listener never removed is a mismatch", /make\.d\.rx:6 MISMATCH\s+listening: declared `instantiates`, but once its owner is disposed the call still holds a "resize" listener/.test(outm), outm);
check("instantiates: a global written is a mismatch", /make\.d\.rx:7 MISMATCH\s+global: declared pure, but the call adds __rxProbeLeak/.test(outm), outm);
check("instantiates: an answer the module caches holds (no registration outlives the owner)", /make\.d\.rx:8 ok\s+cached: instantiates holds/.test(outm), outm);
check("instantiates: one that needs arguments no probe gives is not run", !/make\.d\.rx:9 (ok|MISMATCH)\s+needs: instantiates/.test(outm), outm);
check("instantiates: an answer that is a cleanup function is not credited by running the call (its later call is a claim too)", !/make\.d\.rx:10 ok\s+stopper: instantiates/.test(outm), outm);
// Node is not a browser: a host that looked for one and took its other path showed nothing about its browser path
// (BROWSER-2026-12-13 §3). Each of these passed as "holds" before.
for (const [line, name, looked] of [[11, "windowed", "window"], [12, "observed", "ResizeObserver"], [13, "vibrating", "navigator.vibrate"], [14, "framed", "requestAnimationFrame"]]) {
  check(`instantiates: a host that looks for ${looked}, absent in Node, is not credited`,
    new RegExp(`make\\.d\\.rx:${line} unverified\\s+${name}: instantiates not shown: the call looked for ${looked.replace(".", "\\.")}, which Node does not have`).test(outm), outm);
}
check("instantiates: a leak still fails though the host also looked for a browser", /make\.d\.rx:15 MISMATCH\s+leakyWindowed: declared `instantiates`, but once its owner is disposed the call still holds a setInterval/.test(outm), outm);
check("instantiates: reading what Node's navigator has is not a lookup for a browser", /make\.d\.rx:16 ok\s+language: instantiates holds/.test(outm), outm);
// A guard evaluated as the module loads is outside the call: the import is recorded too.
fs.writeFileSync(path.join(ws, "loaded.mjs"), [
  "const observes = typeof IntersectionObserver !== \"undefined\";",
  "export const watch = () => { if (observes) new IntersectionObserver(() => {}).observe(document.body); return {}; };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "loaded.d.rx"), "export pure fn watch(): {} instantiates\n");
const rl = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "loaded.d.rx"], { cwd: ws, encoding: "utf8" });
const outl = rl.stdout + rl.stderr;
check("instantiates: a module that looked for a browser feature as it loaded is not credited",
  /loaded\.d\.rx:1 unverified\s+watch: instantiates not shown: the call looked for IntersectionObserver \(as the module loaded\)/.test(outl), outl);
check("instantiates: Node's globals are restored after the probe", !/make\.d\.rx:\d+ MISMATCH\s+\w+: declared pure, but the call adds (window|document)/.test(outm), outm);

// strict mode reads rows through the parser: a `//` inside a string is part of the row, a type that only mentions
// "trusted" is not trust, a row spans its lines, and a record holds only for the library and probe it was made against
const { writeRecord } = require("../src/strict.js");
const ux = path.join(ws, "urls.d.rx");
const uxDecl = [
  "export fn link(to: \"https://a.example/one\"): string   // a comment, not the row",
  "export fn word(): \"trusted\"",
  "export fn spaced(): \"a  b\"",
  "export component Card(props: {",
  "  title: string",
  "})",
  "",
].join("\n");
fs.writeFileSync(path.join(ws, "urls.mjs"), "export const link = to => to; export const word = () => \"trusted\"; export const Card = p => p.title;\n");
fs.writeFileSync(path.join(ws, "urls.probe.mjs"), "export const probes = {};\n");
fs.writeFileSync(ux, uxDecl);
fs.rmSync(path.join(ws, "urls.verified.json"), { force: true });
const fresh = checkStrict(ux);
check("strict: a return type that only mentions \"trusted\" is not trust", fresh.some(u => u.name === "word" && /nothing verified it/.test(u.message)), fresh);
writeRecord(ux, [{ line: 1, status: "ok", what: "link" }, { line: 2, status: "ok", what: "word" }, { line: 3, status: "ok", what: "spaced" }, { line: 5, status: "ok", what: "Card" }]);
check("strict: recorded rows pass", checkStrict(ux).length === 0, checkStrict(ux));
fs.writeFileSync(ux, uxDecl.replace("a comment, not the row", "another comment"));
check("strict: a comment is not part of the row", checkStrict(ux).length === 0, checkStrict(ux));
fs.writeFileSync(ux, uxDecl.replace("https://a.example/one", "https://a.example/two"));
const url = checkStrict(ux);
check("strict: a `//` inside a string literal is part of the row (an edit there loses the record)", url.some(u => u.name === "link" && /changed since/.test(u.message)) && !url.some(u => u.name === "word"), url);
fs.writeFileSync(ux, uxDecl.replace("\"a  b\"", "\"a b\""));
const spaces = checkStrict(ux);
check("strict: whitespace inside a string literal is part of the row (\"a  b\" to \"a b\" loses the record)", spaces.length === 1 && spaces[0].name === "spaced" && /changed since/.test(spaces[0].message), spaces);
fs.writeFileSync(ux, uxDecl.replace("export fn spaced():", "export   fn spaced():  "));
check("strict: whitespace outside string literals is not", checkStrict(ux).length === 0, checkStrict(ux));
fs.writeFileSync(ux, uxDecl.replace("title: string", "title: number"));
const multi = checkStrict(ux);
check("strict: a row spans its lines (an edit on a props line loses the record)", multi.some(u => u.name === "Card" && /changed since/.test(u.message)), multi);
fs.writeFileSync(ux, uxDecl);
fs.writeFileSync(path.join(ws, "urls.probe.mjs"), "export const probes = { link: { args: () => [\"x\"] } };\n");
const probeMoved = checkStrict(ux);
check("strict: a record made with another probe does not count", probeMoved.length === 4 && probeMoved.every(u => /probe changed since/.test(u.message)), probeMoved);
fs.writeFileSync(path.join(ws, "urls.probe.mjs"), "export const probes = {};\n");
fs.writeFileSync(path.join(ws, "urls.mjs"), "export const link = to => to + \"!\"; export const word = () => \"trusted\"; export const Card = p => p.title;\n");
const modMoved = checkStrict(ux);
check("strict: a record made against another version of the module does not count", modMoved.length === 4 && modMoved.every(u => /module urls\.mjs changed since/.test(u.message)), modMoved);

// MO-8j: rx-verify reads the rows the crate reads, and a record needs every claim answered: a provider whose props record
// is broken over lines, with `provides(theme)` on the last, and nothing in the file that uses theme, is not verified —
// on one line or on three, the same
const boxRun = decl => {
  fs.writeFileSync(path.join(ws, "box.mjs"), "export const Box = p => p.label;\n");
  fs.writeFileSync(path.join(ws, "box.d.rx"), decl);
  fs.rmSync(path.join(ws, "box.verified.json"), { force: true });
  const r = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "box.d.rx"], { cwd: ws, encoding: "utf8" });
  return { out: r.stdout + r.stderr, strict: checkStrict(path.join(ws, "box.d.rx")) };
};
const oneLine = boxRun("export context theme\nexport component Box(props: { label: string }) provides(theme)\n");
const threeLines = boxRun("export context theme\nexport component Box(props: {\n  label: string\n}) provides(theme)\n");
check("a provides(…) on a row's later line is read: unverified, as on one line", /box\.d\.rx:2 unverified Box: provides\(theme\) not run/.test(oneLine.out) && /box\.d\.rx:2 unverified Box: provides\(theme\) not run/.test(threeLines.out) && !/ok\s+— Box/.test(threeLines.out), threeLines.out);
check("...and strict refuses it either way (no `ok` for a row with a claim nothing ran)", oneLine.strict.some(u => u.name === "Box") && threeLines.strict.some(u => u.name === "Box" && /could not check it/.test(u.message)), threeLines.strict);
// a claim no check of rx-verify's answers (here `forwards`) is recorded as not verified, not passed over
fs.writeFileSync(path.join(ws, "fw.mjs"), "export const wrap = c => c;\n");
fs.writeFileSync(path.join(ws, "fw.d.rx"), "export fn wrap(c: Component): Component forwards\n");
const fw = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "fw.d.rx"], { cwd: ws, encoding: "utf8" });
check("a claim nothing in rx-verify runs is unverified, and strict refuses the row", /fw\.d\.rx:1 unverified wrap: where it renders/.test(fw.stdout) && checkStrict(path.join(ws, "fw.d.rx")).some(u => u.name === "wrap"), fw.stdout + fw.stderr);
// a record an older rx-verify wrote (no version: its checks missed claims) no longer counts
const recFile = path.join(ws, "cb.verified.json");
const rec = JSON.parse(fs.readFileSync(recFile, "utf8"));
fs.writeFileSync(path.join(ws, "cb.d.rx"), fs.readFileSync(path.join(ws, "cb.d.rx"), "utf8"));
const okBefore = checkStrict(path.join(ws, "cb.d.rx")).length;
delete rec.version; fs.writeFileSync(recFile, JSON.stringify(rec));
const old = checkStrict(path.join(ws, "cb.d.rx"));
check("strict: a record from an older rx-verify does not count (its passes may be false)", old.length > okBefore && old.every(u => /older rx-verify|changed since|could not|mismatch/.test(u.message)) && old.some(u => /older rx-verify/.test(u.message)), old);

// RFC 28, 29: each named context and each callback position is a claim of its own. `Both` declares provides(a, b) and
// provides only `a`, and the file's one hook uses only `a`: `provides(a)` holds, `b` is unverified, and strict refuses the
// row. `Lone`'s `ref` prop is a handler: that its export is a function says nothing of how it calls it
fs.writeFileSync(path.join(ws, "both.mjs"), [
  "import { createContext, useContext, createComponent } from \"solid-js\";",
  "const A = createContext();",
  "export const useA = () => { const v = useContext(A); if (!v) throw new Error(\"no a\"); return v; };",
  "export const Both = props => createComponent(A, { value: \"x\", get children() { return props.children; } });",
  "export const Lone = props => null;",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "both.d.rx"), [
  "export context a",
  "export context b",
  "export pure fn useA(): string uses(a)",
  "export component Both(props: { children?: View }) provides(a, b)",
  "export component Lone(props: { ref?: handler (el: number) => void })",
  "",
].join("\n"));
fs.rmSync(path.join(ws, "both.verified.json"), { force: true });
const both = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "both.d.rx"], { cwd: ws, encoding: "utf8" });
const bothStrict = checkStrict(path.join(ws, "both.d.rx"));
check("provides(a, b): a hook that uses only a answers provides(a) alone; b is unverified", /both\.d\.rx:4 ok\s+Both: provides\(a\) holds: useA runs under it/.test(both.stdout) && /both\.d\.rx:4 unverified Both: provides\(b\) not run/.test(both.stdout) && !/provides\(…\) holds/.test(both.stdout), both.stdout + both.stderr);
check("...and strict refuses the row (no `ok` record for provides(a, b))", bothStrict.some(u => u.name === "Both" && /could not check it/.test(u.message)), bothStrict);
check("a component's handler prop it never calls: unverified, and strict refuses it", /both\.d\.rx:5 unverified Lone: prop ref never called/.test(both.stdout) && bothStrict.some(u => u.name === "Lone" && /could not check it/.test(u.message)), { out: both.stdout, bothStrict });
const bothRec = JSON.parse(fs.readFileSync(path.join(ws, "both.verified.json"), "utf8"));
check("...in a version-5 record", bothRec.version === 5 && !Object.values(bothRec.rows).some(r => r.line === 5 && r.status === "ok"), bothRec);

// RFC 28 (revised after review): provides(b) is not shown by a hook declared uses(a, b) that reads only a, nor by a part
// that still fails under the provider; only actual provision verifies it
fs.writeFileSync(path.join(ws, "prov.mjs"), [
  "import { createContext, useContext, createComponent } from \"solid-js\";",
  "const A = createContext(); const B = createContext();",
  "export const useAB = () => { const v = useContext(A); if (!v) throw new Error(\"no a\"); return v; };",
  "export const Both = props => createComponent(A, { value: \"x\", get children() { return props.children; } });",
  "export const Part = props => { if (!useContext(B)) throw new Error(\"no b\"); return null; };",
  "export const OnlyA = props => createComponent(A, { value: \"x\", get children() { return props.children; } });",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "prov.d.rx"), [
  "export context a",
  "export context b",
  "export pure fn useAB(): string uses(a, b)",
  "export component Both(props: { children?: View }) provides(a, b)",
  "export component Part(props: {}) uses(b)",
  "",
].join("\n"));
const prov = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "prov.d.rx"], { cwd: ws, encoding: "utf8" });
check("a hook declared uses(a, b) answers neither provides(a) nor provides(b)", /prov\.d\.rx:4 unverified Both: provides\(a\) not run/.test(prov.stdout) && !/provides\(a\) holds|provides\(b\) holds/.test(prov.stdout), prov.stdout + prov.stderr);
check("a part that uses b alone and still fails under the component: provides(b) is a mismatch, not ok", /prov\.d\.rx:4 MISMATCH\s+Both: declared provides\(b\), but Part, which uses it, still fails under it/.test(prov.stdout), prov.stdout + prov.stderr);

// RFC 29 (revised after review): a component's function-typed props are run — the probe's props, each wrapped in a spy:
// a handler called later holds, one called inside a computation is a mismatch, a tracked one called inside one holds,
// and strict mode then accepts the row without `trusted`
fs.writeFileSync(path.join(ws, "props.mjs"), [
  "import { createEffect, createMemo } from \"solid-js\";",
  "export const Later = props => { queueMicrotask(() => props.onPress()); return null; };",
  "export const Now = props => { createMemo(() => props.onPress()); return null; };",
  "export const Each = props => { createEffect(() => props.each(), () => {}); return null; };",
  "export const Pick = props => { props.pick(1); return null; };",
  'export const Broken = props => { props.onPress(); throw new Error("mount aborted"); };',
  "export const Eager = props => { props.onPress(); return null; };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "props.d.rx"), [
  "export component Later(props: { onPress: handler () => void })",
  "export component Now(props: { onPress: handler () => void })",
  "export component Each(props: { each: tracked () => number })",
  "export component Pick(props: { pick: (n: number) => number })",
  "export component Broken(props: { onPress: handler () => void })",
  "export component Eager(props: { onPress: handler () => void })",
  "",
].join("\n"));
fs.rmSync(path.join(ws, "props.verified.json"), { force: true });
const pr = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "props.d.rx"], { cwd: ws, encoding: "utf8" });
check("a handler prop the component calls later holds", /props\.d\.rx:1 ok\s+Later: prop onPress holds/.test(pr.stdout), pr.stdout + pr.stderr);
check("a handler prop it calls synchronously as it mounts is a mismatch (AC-1h)", /props\.d\.rx:6 MISMATCH\s+Eager: prop onPress is declared handler, but the component calls it synchronously as it mounts/.test(pr.stdout), pr.stdout + pr.stderr);
check("a handler prop it calls inside a computation is a mismatch", /props\.d\.rx:2 MISMATCH\s+Now: prop onPress is declared handler, but the component calls it inside a computation/.test(pr.stdout), pr.stdout + pr.stderr);
check("a tracked prop it calls inside one holds; an unmarked one is pure however it is called", /props\.d\.rx:3 ok\s+Each: prop each is tracked, as declared/.test(pr.stdout) && /props\.d\.rx:4 ok\s+Pick: prop pick is pure/.test(pr.stdout), pr.stdout + pr.stderr);
const prStrict = checkStrict(path.join(ws, "props.d.rx"));
check("a prop callback fired before a component throws cannot verify its row",
  /Broken: callback probe failed: mount aborted/.test(pr.stdout) && prStrict.some(u => u.name === "Broken"), pr.stdout + pr.stderr);
check("strict mode accepts successful rows without `trusted` and refuses mismatches", !prStrict.some(u => ["Later", "Each", "Pick"].includes(u.name)) && prStrict.some(u => u.name === "Now"), prStrict);

// Calling the spy is insufficient if the probe then detects a bad lifetime.
fs.writeFileSync(path.join(ws, "lifetime.mjs"), "export function listen(cb) { cb(); return () => {} }");
fs.writeFileSync(path.join(ws, "lifetime.d.rx"), "export fn listen(cb: handler () => void): () => void");
fs.writeFileSync(path.join(ws, "lifetime.probe.mjs"),
  'export const probes = { listen: { args: () => [() => {}], act() { throw new Error("still subscribed") } } }');
const lifetime = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "lifetime.d.rx"], { cwd: ws, encoding: "utf8" });
check("callback verification fails if an assertion after delivery throws",
  lifetime.status === 1 && /callback probe failed: still subscribed/.test(lifetime.stdout) &&
  checkStrict(path.join(ws, "lifetime.d.rx")).some(u => u.name === "listen"), lifetime.stdout + lifetime.stderr);

// A hook can deliver the callback and then fail inside the mounted boundary.
fs.writeFileSync(path.join(ws, "lifetime.mjs"), 'export function listen(cb) { cb(); throw new Error("failed to install") }');
fs.writeFileSync(path.join(ws, "lifetime.probe.mjs"), 'export const probes = { listen: { args: () => [() => {}] } }');
const failedMount = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "lifetime.d.rx"], { cwd: ws, encoding: "utf8" });
check("a callback fired before a mount failure is not evidence",
  failedMount.status === 1 && /callback probe failed: failed to install/.test(failedMount.stdout) &&
  checkStrict(path.join(ws, "lifetime.d.rx")).some(u => u.name === "listen"), failedMount.stdout + failedMount.stderr);

// Compiler-inferred positions require their own evidence. Calling a sibling
// cannot verify a missing callback, even through a generic named record.
const aliased = path.join(ws, "aliased.d.rx");
fs.writeFileSync(aliased, [
  "export type Callback = (n: number) => number",
  "export interface Options<T> { nested: { read: T; missing: T } }",
  "export fn partial(opts: Options<Callback>): number",
  "export fn complete(opts: Options<Callback>): number",
  "export fn direct<F extends (n: number) => number>(run: F): number",
  "export fn tuple(input: [number, Callback]): number",
  "export fn many(input: Callback[]): number",
  "export fn useCallback(ref cb: Callback): number",
  "export fn readOnly(ref cb: Callback): void",
].join("\n"));
fs.writeFileSync(path.join(ws, "aliased.mjs"), [
  "export function partial(opts) { return opts.nested.read(1) }",
  "export function complete(opts) { return opts.nested.read(1) + opts.nested.missing(2) }",
  "export function direct(run) { return run(1) }",
  "export function tuple(input) { return input[1](input[0]) }",
  "export function many(input) { return input[0](1) }",
  "export function useCallback(cb) { return cb()(2) }",
  "export function readOnly(cb) { cb() }",
].join("\n"));
fs.writeFileSync(path.join(ws, "aliased.probe.mjs"), [
  "const nested = Object.freeze({ value: 3, read(n) { if (this.value !== 3) throw Error('lost receiver'); return n }, missing: n => n });",
  "const args = () => [{ nested, get unused() { throw Error('read unrelated getter') } }];",
  "export const probes = { partial: { args }, complete: { args }, direct: { args: () => [n => n] }, tuple: { args: () => [[1, n => n]] }, many: { args: () => [[n => n]] }, useCallback: { args: () => [() => n => n] }, readOnly: { args: () => [() => n => n] } };",
].join("\n"));
const aliases = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", aliased], { cwd: ws, encoding: "utf8" });
check("nested callback evidence preserves receivers and checks every field", aliases.status === 0 &&
  /partial: callback opts.nested.missing never called/.test(aliases.stdout) &&
  /complete: opts.nested.missing is pure/.test(aliases.stdout), aliases.stdout + aliases.stderr);
check("bounded parameters and tuples are checked, wildcard coverage stays open",
  checkStrict(aliased).map(d => d.name).join(",") === "partial,many,readOnly", aliases.stdout + aliases.stderr);
const { auditRows: auditAliases } = require("../src/strict.js");
fs.writeFileSync(aliased, fs.readFileSync(aliased, "utf8").replace("missing: T", "changed: T"));
check("a change inside a generic contract expires only its dependents",
  auditAliases(aliased).map(d => d.status).join(",") === "stale,stale,verified,verified,unverified,verified,unverified", auditAliases(aliased));

// MO-11t (2026-12-14, after review): `controls(…)` is a claim rx-verify runs, each controlled prop its own: a probe says
// what the prop may hold, what a user does and what the component shows. A component that keeps the given value and
// calls the callback holds; one that changes it itself, one that follows a later default, and one that never calls the
// callback do not; a row with no probe stays unverified, and strict refuses it until verified or `trusted`.
fs.writeFileSync(path.join(ws, "ctl.mjs"), [
  "import { createSignal, untrack } from \"solid-js\";",
  "export const handles = {};",
  "const make = (name, { own = false, live = false, call = true, asks } = {}) => props => {",
  "  const [mine, setMine] = createSignal(untrack(() => props.defaultChecked) ?? false);",
  "  const cur = () => !own && props.checked !== undefined ? props.checked : live && props.defaultChecked !== undefined && !touched ? props.defaultChecked : mine();",
  "  let touched = false;",
  "  handles[name] = { read: cur, toggle: () => { const n = !cur(); touched = true; if (own || props.checked === undefined) setMine(n); if (call) props.onChange?.(asks === undefined ? n : asks); } };",
  "  return null;",
  "};",
  "export const Good = make(\"Good\");",
  "export const Own = make(\"Own\", { own: true });",
  "export const Live = make(\"Live\", { live: true });",
  "export const Silent = make(\"Silent\", { call: false });",
  "export const Unprobed = make(\"Unprobed\");",
  "export const Fixed = make(\"Fixed\", { asks: false });",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "ctl.probe.mjs"), [
  "import { handles } from \"./ctl.mjs\";",
  "const ctl = name => ({ act: () => handles[name].toggle(), controls: { checked: { given: false, other: true, act: () => handles[name].toggle(), read: () => handles[name].read() } } });",
  "export const probes = { Good: ctl(\"Good\"), Own: ctl(\"Own\"), Live: ctl(\"Live\"), Silent: ctl(\"Silent\"), Fixed: ctl(\"Fixed\") };",
  "",
].join("\n"));
fs.writeFileSync(path.join(ws, "ctl.d.rx"), ["Good", "Own", "Live", "Silent", "Unprobed", "Fixed"].map(n =>
  `export component ${n}(props: { checked?: boolean; defaultChecked?: boolean; onChange?: handler (v: boolean) => void }) controls(checked by onChange default defaultChecked)`).join("\n") + "\n");
fs.rmSync(path.join(ws, "ctl.verified.json"), { force: true });
const ctl = spawnSync(process.execPath, ["--conditions=browser", path.join(__dirname, "../bin/verify.js"), "--record", "ctl.d.rx"], { cwd: ws, encoding: "utf8" });
check("controls: a component that leaves the given value to its callback, and reads its default once, holds",
  /ctl\.d\.rx:1 ok\s+Good: controls\(checked by onChange default defaultChecked\) holds/.test(ctl.stdout), ctl.stdout + ctl.stderr);
check("controls: one that changes the given value itself is a mismatch",
  /ctl\.d\.rx:2 MISMATCH\s+Own: declared controls\(.*it changed it itself/.test(ctl.stdout), ctl.stdout + ctl.stderr);
check("controls: one that follows a later default is a mismatch",
  /ctl\.d\.rx:3 MISMATCH\s+Live: declared controls\(.*reads defaultChecked more than once/.test(ctl.stdout), ctl.stdout + ctl.stderr);
check("controls: one that never calls the callback is not shown",
  /ctl\.d\.rx:4 unverified Silent: controls\(.*not shown: the probe's act did not make it call onChange/.test(ctl.stdout), ctl.stdout + ctl.stderr);
check("controls: a row with no probe is unverified, not existence-checked",
  /ctl\.d\.rx:5 unverified Unprobed: controls\(.*not run: give the probe's controls\.checked/.test(ctl.stdout), ctl.stdout + ctl.stderr);
// (2026-12-15, the second review) a broken toggle: given false, the act calls onChange(false) — no change asked — so its
// keeping false, and showing false written back, prove nothing: inconclusive, never verified
check("controls: a toggle that asks for the value it was given is not shown (the review's broken Good)",
  /ctl\.d\.rx:6 unverified Fixed: controls\(.*not shown: the probe's act made it call onChange with the value it was given \(false\): it asked for no change/.test(ctl.stdout), ctl.stdout + ctl.stderr);
const ctlStrict = checkStrict(path.join(ws, "ctl.d.rx")).map(u => u.name);
check("controls: strict accepts the verified row and refuses the others", !ctlStrict.includes("Good") && ["Own", "Live", "Silent", "Unprobed", "Fixed"].every(n => ctlStrict.includes(n)), ctlStrict);
fs.writeFileSync(path.join(ws, "ctl.d.rx"), fs.readFileSync(path.join(ws, "ctl.d.rx"), "utf8").replace(/(export component Unprobed.*)/, "$1 trusted"));
check("controls: `trusted` takes the claim on review", !checkStrict(path.join(ws, "ctl.d.rx")).some(u => u.name === "Unprobed"), checkStrict(path.join(ws, "ctl.d.rx")));

// (2026-12-15, the second review) the same through rx-tsc --rx-strict, with the evidence going stale: an app that renders
// <Good>; recorded, strict passes; Good's JS edited into the broken toggle, the record is stale (the module changed) and
// strict refuses it; recorded again, the run is inconclusive and strict still refuses it; restored and recorded, it passes.
{
  const ts = path.join(ws, "strict-ctl");
  fs.mkdirSync(path.join(ts, "node_modules/@reactivescript"), { recursive: true });
  for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(ts, "node_modules", f), "dir");
  fs.symlinkSync(path.join(repo, "runtime"), path.join(ts, "node_modules/@reactivescript/runtime"), "dir");
  fs.writeFileSync(path.join(ts, "package.json"), JSON.stringify({ name: "strict-ctl", private: true, type: "module" }));
  fs.writeFileSync(path.join(ts, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["*.rx", "*.ts"] }));
  const good = fs.readFileSync(path.join(ws, "ctl.mjs"), "utf8").replace(/export const (Own|Live|Silent|Unprobed|Fixed) = .*\n/g, "");
  fs.writeFileSync(path.join(ts, "ctl.js"), good);
  fs.writeFileSync(path.join(ts, "ctl.d.ts"), "export declare const Good: (props: { checked?: boolean; defaultChecked?: boolean; onChange?: (v: boolean) => void }) => any;\n");
  fs.writeFileSync(path.join(ts, "ctl.probe.mjs"), fs.readFileSync(path.join(ws, "ctl.probe.mjs"), "utf8").replace("./ctl.mjs", "./ctl.js").replace(/, (Own|Live|Silent|Fixed): ctl\("\w+"\)/g, ""));
  fs.writeFileSync(path.join(ts, "ctl.d.rx"), "export component Good(props: { checked?: boolean; defaultChecked?: boolean; onChange?: handler (v: boolean) => void }) controls(checked by onChange default defaultChecked)\n");
  fs.writeFileSync(path.join(ts, "main.rx"), "import { Good } from \"./ctl.js\"\nexport default component App() {\n  source lit := false\n  <div><Good checked={lit} onChange={v => { lit := v }} /></div>\n}\n");
  const run = (...args) => { const r = spawnSync(process.execPath, ["--conditions=browser", ...args], { cwd: ts, encoding: "utf8", env: { ...process.env, RX_NO_CACHE: "1" } }); return { status: r.status, out: r.stdout + r.stderr }; };
  const record = () => run(path.join(__dirname, "../bin/verify.js"), "--record", "ctl.d.rx");
  const strict = () => run(path.join(__dirname, "../bin/tsc.js"), "--rx-strict");
  const r1 = record();
  check("rx-tsc strict, controls: the working toggle recorded holds", /ctl\.d\.rx:1 ok\s+Good: controls\(.*holds/.test(r1.out), r1);
  const s1 = strict();
  check("rx-tsc --rx-strict: the recorded working toggle passes", s1.status === 0 && !/UNVERIFIED_ROW/.test(s1.out), s1);
  fs.writeFileSync(path.join(ts, "ctl.js"), good.replace('const Good = make("Good")', 'const Good = make("Good", { asks: false })'));
  const s2 = strict();
  check("rx-tsc --rx-strict: Good's JS edited into the broken toggle, the record is stale and refused", s2.status !== 0 && /ctl\.d\.rx:1:1 - error UNVERIFIED_ROW: Good: module ctl\.js.* changed since rx-verify recorded/.test(s2.out), s2);
  const r2 = record();
  check("rx-verify --record on the broken toggle: inconclusive, not verified", /ctl\.d\.rx:1 unverified Good: controls\(.*asked for no change/.test(r2.out) && !/ok\s+Good: controls/.test(r2.out), r2);
  const s3 = strict();
  check("rx-tsc --rx-strict: the broken toggle recorded afresh is still refused", s3.status !== 0 && /error UNVERIFIED_ROW: Good: rx-verify could not check it \(Good: controls\(.*not shown/.test(s3.out), s3);
  fs.writeFileSync(path.join(ts, "ctl.js"), good);
  record();
  const s4 = strict();
  check("rx-tsc --rx-strict: restored and recorded, it passes again", s4.status === 0, s4);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
