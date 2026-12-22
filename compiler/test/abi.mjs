// G9: the module factory ABI a JavaScript or TypeScript host sees (packages.md "From JavaScript"). A package built by
// compiler/build-lib.mjs default-exports `module(rt)` from each compiled module; its `.d.ts` keeps the named projection
// (what RX importers and rx-tsc read) and declares that default export from the `.d.rx` rows. A consumer outside the
// package (installed under node_modules, as an app installs it) is type-checked with `tsc --strict`: every positive line
// must check and every `@ts-expect-error` line must be an error (an unused one is itself an error). The same file then
// runs under Node (type stripping) against both builds, so each declared calling convention is the one the JS has.
// Isolated: writes only under compiler/test/.out/abi. Needs `npm run build` in compiler/ (the Node-API compiler),
// runtime/dist, and ref/node_modules (TypeScript).   node compiler/test/abi.mjs
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
mkdirSync(path.join(here, ".out"), { recursive: true });
const ws = mkdtempSync(path.join(here, ".out/abi-"));
process.on("exit", () => rmSync(ws, { recursive: true, force: true }));
import { withProgram, diagnostics, formatDiagnostics } from "../../ref/type-program.mjs";

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${String(detail).slice(0, 4000)}`}`); };
const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { const p = path.join(dir, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, t); } };
const link = (dir, name, target) => { mkdirSync(path.dirname(path.join(dir, "node_modules", name)), { recursive: true }); symlinkSync(target, path.join(dir, "node_modules", name), "dir"); };
const row = name => ({ reactivescript: `./dist/${name}.d.rx`, types: `./dist/${name}.d.ts`, browser: `./dist/browser/${name}.js`, node: `./dist/server/${name}.js`, default: `./dist/browser/${name}.js` });

// The package: every kind of export, a barrel re-export from another module, overloads, generics, a JS value.
const kit = path.join(ws, "kit");
put(kit, {
  "package.json": JSON.stringify({ name: "kit", version: "1.0.0", type: "module", files: ["dist"], peerDependencies: { "@solidjs/web": "^2.0.0" }, exports: { ".": row("index"), "./part": row("part") } }),
  "src/util.js": "export const twice = n => n * 2;\n",
  "src/util.d.rx": "export pure fn twice(n: number): number\n",
  "src/util.d.ts": "export declare const twice: (n: number) => number;\n",
  "src/part.rx": `export fn counter(ref start: number) {
  source n := 0
  total = start + n
  { total }
}
export label = "L"
`,
  "src/index.rx": `import { twice } from "./util.js"
export { counter as makeCounter, label } from "./part.rx"
export type Item = { id: number; name: string }
export source count: number := 1
export double = count * 2
export fn area(w: number, h: number): number => w * h
export fn counter(ref start: number, step?: number) {
  source n := 0
  total = start + n * (step ?? 1)
  action bump() { n := v => v + 1 }
  { total, bump }
}
export fn reader(ref x?: number) {
  y = (x ?? 0) + 1
  y
}
export fn boxed<T>(ref v: T) {
  source n := 0
  { value: v, n }
}
export fn calls(ref f: () => number) {
  y = f() + 1
  y
}
export action add(by: number) { count := v => v + by }
export fn read(v: string): string
export fn read(v: number): number
export fn read(v: string | number): string | number => v
export fn pick(ref v: string): string
export fn pick(ref v: number): number
export fn pick(ref v: string | number): string | number {
  w = v
  w
}
export component Badge(props: { text: string; n?: number }) {
  <b>{props.text}{props.n}</b>
}
export context who: string
export error NotFound(id: number) => \`no \${id}\`
export tw = twice
`,
});
mkdirSync(path.join(kit, "node_modules"), { recursive: true });
link(kit, "tsrs", path.join(repo, "ref/node_modules/tsrs"));
for (const d of ["solid-js", "@solidjs"]) link(kit, d, path.join(repo, "runtime/node_modules", d));
// `rxc build --lib` runs its embedded copy of build-lib.mjs: built first, its declarations must equal the Node-API
// build's (RXC names another rxc, e.g. one built into a separate target directory).
const rxc = process.env.RXC ?? path.join(repo, "compiler/target/release/rxc");
const declarations = () => Object.fromEntries(["index.d.ts", "part.d.ts", "__rx_prelude.d.ts"].map(f => [f, readFileSync(path.join(kit, "dist", f), "utf8")]));
const cli = spawnSync(rxc, ["build", "--lib", kit], { encoding: "utf8" });
check("rxc build --lib builds the package", cli.status === 0, cli.stderr + cli.stdout);
const byCli = cli.status === 0 ? declarations() : {};
const built = spawnSync(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], { cwd: kit, encoding: "utf8" });
check("build-lib.mjs builds the package (its declarations, the ABI among them, pass the published-types check)", built.status === 0, built.stderr + built.stdout);
const byNode = declarations();
check("...and both builders write the same declarations", JSON.stringify(byCli) === JSON.stringify(byNode), `rebuild ${rxc} (it embeds build-lib.mjs)`);
const dts = byNode["index.d.ts"];
check("the default export is declared", /export default __rx_module;/.test(dts), dts);
check("the projection's named exports are kept as they were", /export declare function counter\(start: number, step\?: number\)/.test(dts) && /export \{ counter as makeCounter, label \} from "\.\/part\.js";/.test(dts), dts);

// The consumer: an app with the package installed.
const app = path.join(ws, "app");
mkdirSync(path.join(app, "node_modules"), { recursive: true });
link(app, "kit", kit);
link(app, "@reactivescript/runtime", path.join(repo, "runtime"));
for (const d of ["solid-js", "@solidjs"]) link(app, d, path.join(repo, "runtime/node_modules", d));
put(app, {
  "package.json": JSON.stringify({ name: "app", private: true, type: "module" }),
  "main.ts": `import make from "kit";
import part from "kit/part";
import { createApp, functions } from "@reactivescript/runtime";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const same = <T extends true>(): void => {};
const eq = (name: string, got: unknown, want: unknown): void => { if (got !== want) throw Error(name + ": " + String(got) + " !== " + String(want)); };

const api = make(createApp({ root: null }));

// A value (source, equation, JS value, re-exported equation) is an accessor.
same<Same<typeof api.count, () => number>>();
same<Same<typeof api.double, () => number>>();
same<Same<typeof api.tw, () => (n: number) => number>>();
// A re-exported constant keeps its literal type through both the barrel and the factory.
same<Same<typeof api.label, () => "L">>();
const widened: () => string = api.label;
// @ts-expect-error this accessor cannot supply another literal
const wrongLabel: "other" = api.label();
eq("count", api.count(), 1);
eq("double", api.double(), 2);
eq("tw", api.tw()(4), 8);
eq("label", api.label(), "L");

// An instantiating fn: a ref parameter takes a getter or a plain value (E-9b), others as declared; the call answers an
// accessor of its result.
same<Same<ReturnType<typeof api.counter>, () => Readonly<{ total: number; bump: () => Promise<void> }>>>();
eq("counter, getter", api.counter(() => 2, 3)().total, 2);
eq("counter, value", api.counter(4)().total, 4);
eq("reader, omitted", api.reader()(), 1);
eq("reader, value", api.reader(5)(), 6);
const n: () => number = api.reader(() => 7);
eq("reader, getter", n(), 8);
const box = api.boxed(() => "s");
same<Same<typeof box, () => Readonly<{ value: string; n: number }>>>();
eq("generic", box().value, "s");
eq("function value, getter", api.calls(() => () => 9)(), 10);
// A barrel's re-export is its module's member; so is the subpath's.
eq("re-export", api.makeCounter(() => 3)().total, 3);
eq("subpath", part(createApp({ root: null })).counter(6)().total, 6);
// Overloads keep the projection's: a ref overload answers an accessor of each one's result.
const s: string = api.pick(() => "a")();
const k: number = api.pick(2)();
eq("overload string", s, "a");
eq("overload number", k, 2);

// A plain fn, an action, an error class and a component are as projected.
eq("plain fn", api.area(2, 3), 6);
const r: string = api.read("x");
eq("plain overload", r, "x");
const browser = ((globalThis as any).process.execArgv as string[]).includes("--conditions=browser");
if (browser) {
  const done: Promise<void> = api.add(1);
  await done;
  eq("action wrote", api.count(), 2);
} else {
  let refused = "";
  try { api.add(1); } catch (err) { refused = String(err); }
  eq("an action does not run on the server (SV-2)", /SV-2/.test(refused), true);
}
const e = api.NotFound(3);
eq("error class", e.id, 3);
eq("error class is an Error", e instanceof Error, true);
eq("component", typeof api.Badge, "function");

// The runtime's JS-host bindings take the same types.
const fx = functions(make);
same<Same<typeof fx.reader, typeof api.reader>>();

export function wrong(): void {
  // @ts-expect-error a value export is an accessor, not the value
  const c: number = api.count;
  // @ts-expect-error an instantiating fn's call is an accessor of its result
  api.counter(1).total;
  // @ts-expect-error a parameter that is not ref takes no getter
  api.counter(1, () => 3);
  // @ts-expect-error a getter of the wrong type
  api.counter(() => "x");
  // @ts-expect-error a plain value of the wrong type
  api.reader("x");
  // @ts-expect-error a ref parameter whose value is a function takes only its getter (E-9b)
  api.calls(() => 9);
  // @ts-expect-error a plain fn takes no getter
  api.area(() => 2, 3);
  // @ts-expect-error no overload takes a boolean
  api.pick(true);
  // @ts-expect-error a component's props are checked
  api.Badge({ text: 1 });
  // @ts-expect-error a context is opaque to JavaScript
  api.who.name;
  // @ts-expect-error an exported type is no member
  api.Item;
  // @ts-expect-error no such export
  api.missing;
  // @ts-expect-error the factory takes the app's runtime
  make();
  void c;
}
console.log("runtime ok");
`,
});

const diagnose = (files, extra = {}) => withProgram(files, {
  strict: true, skipLibCheck: false, allowImportingTsExtensions: true, lib: ["es2022", "dom"], ...extra,
}, diagnostics).filter(d => !d.fileName || !d.fileName.includes("/node_modules/solid-js/") && !d.fileName.includes("/runtime/node_modules/"));
const diags = diagnose([path.join(app, "main.ts")]);
const host = { getCanonicalFileName: f => f, getCurrentDirectory: () => app, getNewLine: () => "\n" };
check("a strict TypeScript consumer checks: every positive line passes, every @ts-expect-error is an error", diags.length === 0, formatDiagnostics(diags, host));
for (const conditions of [[], ["--conditions=browser", "--conditions=development"]]) {
  const run = spawnSync(process.execPath, [...conditions, "main.ts"], { cwd: app, encoding: "utf8" });
  check(`the consumer runs against the ${conditions.length ? "browser" : "server"} build`, run.status === 0 && /runtime ok/.test(run.stdout), run.stderr + run.stdout);
}

// ---- G9 split (opt-in): `rx-projection` names the projection, `types` JavaScript's view (packages.md "Keeping named
// exports out of JavaScript"). The same sources, a split manifest; a dependent split package that imports and re-exports
// one of its values; a plain strict consumer, an RX-view program, rx-tsc over an .rx app, and run-time controls.
const splitRow = name => ({ reactivescript: `./dist/${name}.d.rx`, "rx-projection": `./dist/${name}.d.ts`, types: `./dist/${name}.abi.d.ts`, browser: `./dist/browser/${name}.js`, node: `./dist/server/${name}.js`, default: `./dist/browser/${name}.js` });
const format = (diags, dir) => formatDiagnostics(diags, { getCanonicalFileName: f => f, getCurrentDirectory: () => dir, getNewLine: () => "\n" });

const split = path.join(ws, "split");
put(split, {
  "package.json": JSON.stringify({ name: "split", version: "1.0.0", type: "module", files: ["dist"], peerDependencies: { "@solidjs/web": "^2.0.0" }, exports: { ".": splitRow("index"), "./part": splitRow("part") } }),
  ...Object.fromEntries(["src/util.js", "src/util.d.rx", "src/util.d.ts", "src/part.rx", "src/index.rx"].map(f => [f, readFileSync(path.join(kit, f), "utf8")])),
});
link(split, "tsrs", path.join(repo, "ref/node_modules/tsrs"));
for (const d of ["solid-js", "@solidjs"]) link(split, d, path.join(repo, "runtime/node_modules", d));
const splitDecls = () => Object.fromEntries(["index.d.ts", "index.abi.d.ts", "part.d.ts", "part.abi.d.ts", "__rx_prelude.d.ts"].map(f => [f, readFileSync(path.join(split, "dist", f), "utf8")]));
const splitCli = spawnSync(rxc, ["build", "--lib", split], { encoding: "utf8" });
check("split: rxc build --lib builds it", splitCli.status === 0, splitCli.stderr + splitCli.stdout);
const splitByCli = splitCli.status === 0 ? splitDecls() : {};
const splitBuilt = spawnSync(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], { cwd: split, encoding: "utf8" });
check("split: build-lib.mjs builds it (both published-types checks: with rx-projection, and as plain TypeScript)", splitBuilt.status === 0, splitBuilt.stderr + splitBuilt.stdout);
const splitByNode = splitBuilt.status === 0 ? splitDecls() : {};
check("split: ...and both builders write the same declarations", JSON.stringify(splitByCli) === JSON.stringify(splitByNode), `rebuild ${rxc} (it embeds build-lib.mjs)`);
check("split: the projection is the same file an unsplit build writes", splitByNode["index.d.ts"] === byNode["index.d.ts"] && splitByNode["part.d.ts"] === byNode["part.d.ts"], splitByNode["index.d.ts"]);
check("split: JavaScript's view is the factory and the names type-only", /^export type \{ [^}]*\bItem\b[^}]*\barea\b[^}]* \} from "\.\/index\.js";$/m.test(splitByNode["index.abi.d.ts"] ?? "") && /^export \{ default \} from "\.\/index\.js";$/m.test(splitByNode["index.abi.d.ts"] ?? ""), splitByNode["index.abi.d.ts"]);
const badRow = spawnSync(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], { cwd: (() => {
  const bad = path.join(ws, "bad"); put(bad, { "package.json": JSON.stringify({ name: "bad", version: "1.0.0", type: "module", exports: { ".": { ...splitRow("index"), types: "./dist/index.d.ts" } } }), "src/index.rx": "export n = 1\n" }); return bad;
})(), encoding: "utf8" });
check("split: a row whose types is still the projection is refused", badRow.status !== 0 && /invalid native export \./.test(badRow.stderr), badRow.stderr + badRow.stdout);

// a split package that imports, uses and re-exports a split dependency's values (its projection is built with the
// dependency's projection; its own published types are checked as plain TypeScript reads them, too)
const dep = path.join(ws, "dep");
put(dep, {
  "package.json": JSON.stringify({ name: "dep", version: "1.0.0", type: "module", files: ["dist"], dependencies: { split: "1.0.0" }, exports: { ".": splitRow("index") } }),
  "src/index.rx": `import { area, double } from "split"
export { area, counter } from "split"
export fn cell(w: number): number => area(w, 2)
export twice = double * 2
`,
});
link(dep, "split", split);
link(dep, "tsrs", path.join(repo, "ref/node_modules/tsrs"));
for (const d of ["solid-js", "@solidjs"]) link(dep, d, path.join(repo, "runtime/node_modules", d));
const depBuilt = spawnSync(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], { cwd: dep, encoding: "utf8" });
check("split: a package over a split dependency builds (its projection reads the dependency's)", depBuilt.status === 0, depBuilt.stderr + depBuilt.stdout);

const app2 = path.join(ws, "app2");
mkdirSync(path.join(app2, "node_modules"), { recursive: true });
link(app2, "split", split);
link(app2, "dep", dep);
link(app2, "kit", kit);
link(app2, "@reactivescript/runtime", path.join(repo, "runtime"));
for (const d of ["solid-js", "@solidjs"]) link(app2, d, path.join(repo, "runtime/node_modules", d));
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith(".") && !existsSync(path.join(app2, "node_modules", f)))) link(app2, d, path.join(repo, "ref/node_modules", d));
put(app2, {
  "package.json": JSON.stringify({ name: "app2", private: true, type: "module" }),
  // plain TypeScript: the factory is typed as before; a named value import is refused where it is used as a value
  "main.ts": `import make, { type Item, type area, type NotFound } from "split";
import part from "split/part";
import depMake, { type cell } from "dep";
import { createApp } from "@reactivescript/runtime";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const same = <T extends true>(): void => {};
const eq = (name: string, got: unknown, want: unknown): void => { if (got !== want) throw Error(name + ": " + String(got) + " !== " + String(want)); };

const api = make(createApp({ root: null }));
eq("split count", api.count(), 1);
eq("split area", api.area(2, 3), 6);
eq("split counter", api.counter(() => 2, 3)().total, 2);
eq("split subpath", part(createApp({ root: null })).counter(6)().total, 6);
const d = depMake(createApp({ root: null }));
eq("dep cell", d.cell(4), 8);
eq("dep re-export", d.area(2, 5), 10);
eq("dep counter", d.counter(7)().total, 7);
eq("dep equation over the dependency", d.twice(), 4);
// types and typeof stay: the names are exported type-only
const it: Item = { id: 1, name: "a" };
same<Same<typeof area, typeof api.area>>();
same<Same<typeof api.NotFound, typeof NotFound>>();
same<Same<typeof d.cell, typeof cell>>();
void it;
console.log("runtime ok");
`,
  // checked, not run: each named value use is refused (TS1362); a run-time import of these names fails (named.mjs)
  "wrong.ts": `import make, { area, count, NotFound } from "split";
import { cell } from "dep";
import { createApp } from "@reactivescript/runtime";
const api = make(createApp({ root: null }));
export function wrong(): void {
  // @ts-expect-error a named value has no run-time binding: refused (TS1362)
  area(1, 2);
  // @ts-expect-error an equation, the same
  count;
  // @ts-expect-error an error class, the same
  new NotFound(1);
  // @ts-expect-error a dependent package's own export, the same
  cell(1);
  // @ts-expect-error the members are still the factory's (an accessor)
  const c: number = api.count;
  void c;
}
`,
  "relay.ts": 'export { area as aliased } from "split";',
  "names.ts": `import * as ns from "split";
import { aliased } from "./relay.js";
export type A = typeof ns.area;
const key = "area";
let area: unknown;
({ area } = ns);
export const n = ns[key];
export const m = ns.area;
export const k = aliased(1, 2);
`,
  "verbatim.ts": `import { area } from "split";\nexport type A = typeof area;\n`,
  // what RX tools read (rx-projection): the named projection, values and all
  "rxview.ts": `import { area, count, counter, NotFound } from "split";
import { cell, area as a2 } from "dep";
const n: number = area(2, 3) + cell(1) + a2(1, 1);
export { n, count, counter, NotFound };
`,
  // the control: an unsplit package's named projection is still accepted by plain TypeScript (no opt-in, as before)
  "unsplit.ts": `import { area } from "kit";\nexport const n: number = area(2, 3);\n`,
  // the run-time control: the named import has no binding
  "named.mjs": `import { area } from "split";\nconsole.log(area);\n`,
});
const plain = diagnose([path.join(app2, "main.ts"), path.join(app2, "wrong.ts")]);
check("split: a strict plain-TypeScript consumer checks (positives pass, every named value use is an error)", plain.length === 0, format(plain, app2));
const names = diagnose([path.join(app2, "names.ts")]);
check("split: plain TypeScript rejects namespace reads and an aliased re-export without crashing",
  names.map(d => d.code).sort().join() === "1362,2339,2339,7053", format(names, app2));
const verbatim = diagnose([path.join(app2, "verbatim.ts")], { verbatimModuleSyntax: true });
check("split: under verbatimModuleSyntax the named value import itself is refused (TS1485)", verbatim.length === 1 && verbatim[0].code === 1485, format(verbatim, app2));
const rxView = diagnose([path.join(app2, "rxview.ts")], { customConditions: ["rx-projection"] });
check("split: with rx-projection (RX tools) the named projection reads as before", rxView.length === 0, format(rxView, app2));
const rxViewPlain = diagnose([path.join(app2, "rxview.ts")]);
check("split: ...and without it the same file is refused (old RX tools fail loudly, not silently)", rxViewPlain.length > 0 && rxViewPlain.every(x => x.code === 1362), format(rxViewPlain, app2));
const unsplit = diagnose([path.join(app2, "unsplit.ts")]);
check("control: an unsplit package's named import is still accepted by TypeScript", unsplit.length === 0, format(unsplit, app2));
for (const conditions of [[], ["--conditions=browser", "--conditions=development"]]) {
  const named = spawnSync(process.execPath, [...conditions, "named.mjs"], { cwd: app2, encoding: "utf8" });
  check(`control: the named import fails at run time on the ${conditions.length ? "browser" : "server"} build`, named.status !== 0 && /does not provide an export named 'area'/.test(named.stderr), named.stderr + named.stdout);
  const run = spawnSync(process.execPath, [...conditions, "main.ts"], { cwd: app2, encoding: "utf8" });
  check(`split: the consumer runs against the ${conditions.length ? "browser" : "server"} build`, run.status === 0 && /runtime ok/.test(run.stdout), run.stderr + run.stdout);
}

// rx-tsc (the editor's projection and program): an .rx app importing split's and dep's named values checks; a type
// error through the same imports is still found.
const rxApp = path.join(ws, "rxapp");
mkdirSync(path.join(rxApp, "node_modules"), { recursive: true });
for (const f of readdirSync(path.join(app2, "node_modules"))) symlinkSync(realpathSync(path.join(app2, "node_modules", f)), path.join(rxApp, "node_modules", f), "dir");
const rxTsc = path.join(repo, "tooling/rx-language-server/bin/tsc.js");
const rxRun = main => {
  put(rxApp, {
    "package.json": JSON.stringify({ name: "rxapp", private: true, type: "module" }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["*.rx"] }),
    "main.rx": main,
  });
  return spawnSync(process.execPath, [rxTsc], { cwd: rxApp, encoding: "utf8" });
};
if (existsSync(path.join(repo, "tooling/rx-language-server/node_modules"))) {
  const ok = rxRun(`import { area, counter, Badge } from "split"
import { cell } from "dep"
export default component App() {
  c = counter(2)
  n = area(2, 3) + cell(1) + c.total
  <Badge text="n" n={n} />
}
`);
  check("split: rx-tsc checks an .rx app over the split packages' named projections", ok.status === 0, ok.stdout + ok.stderr);
  const bad = rxRun(`import { area } from "split"
export default component App() {
  s: string = area(2, 3)
  <p>{s}</p>
}
`);
  check("split: ...and still finds a type error through them", bad.status !== 0 && /TS2322|not assignable/.test(bad.stdout) && !/TS1362/.test(bad.stdout), bad.stdout + bad.stderr);
  // A JS/TS host file rx-tsc checks beside the .rx modules runs against the package's JavaScript (the factory only),
  // though the program reads projections: its named value imports from a split package are refused as plain tsc
  // refuses them; its types, `typeof`, the factory and an unsplit package's names are not.
  const hosts = {
    "host.ts": `import { area } from "split";\nexport const n = area(1, 2);\n`,
    "unused.js": `import { area as unused } from "split";\n`,
    "host2.js": `import { cell } from "dep";\nexport const m = cell(1);\n`,
    "ns.ts": `import * as s from "split";\nexport const a = s.area;\nexport type T = typeof s.area | s.Item;\nexport const d = s.default;\n`,
    "fine.ts": `import make, { type Item, area as A } from "split";\nimport { area as kitArea } from "kit";\nexport type T = Item | typeof A;\nexport const f = make;\nexport const k: number = kitArea(1, 2);\nimport * as kitNs from "kit";\nexport const kn: number = kitNs.area(1, 2);\nexport const lazy = (await import("split")).default;\nexport const { default: d2 } = await import("split");\nexport type { Item as I2 } from "split";\nexport { Item } from "split";\nexport { default as factory } from "split";\nimport * as ns from "split";\nexport class C implements ns.Item { id = 1; name = "" }\n`,
    // the forms plain tsc passes, or reports only under isolatedModules (G9 split, rx-tsc's JavaScript view of host files)
    "relay.ts": `export { area } from "split";\nexport { count as total } from "split";\n`,
    "dyn.ts": `const m = await import("split");\nexport const a = m.area;\nexport const { count } = await import("split");\n`,
    // A type-only star export here used to crash TypeScript 6.0.3 on chain.ts.
    "relay2.ts": `export { area as aliased } from "split";\n`,
    "chain.ts": `import make from "split";\nimport { aliased } from "./relay2.js";\nexport const k = aliased(1, 2), f = make;\n`,
    "ns2.ts": `import * as s from "split";\nexport const { area } = s;\nexport const e = s["count"];\nconst alias = s;\nexport const c = alias.count;\nimport x = s.area;\nexport const y = x;\nexport const z = s.NotFound;\n`,
  };
  const hostRun = (extra = {}) => {
    put(rxApp, { ...hosts, "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [], allowJs: true, checkJs: true, ...extra }, include: ["*.rx", "*.ts", "*.js"] }) });
    put(rxApp, { "main.rx": `import { area } from "split"\nexport default component App() {\n  <p>{area(2, 3)}</p>\n}\n` });
    return spawnSync(process.execPath, [rxTsc], { cwd: rxApp, encoding: "utf8" });
  };
  const hostRefused = hostRun();
  const lines = hostRefused.stdout.split("\n").filter(l => / - error TS1362: .*split package/.test(l));
  check("split: rx-tsc refuses a host file's named value import from a split package (TS1362, as plain tsc does)", hostRefused.status !== 0 && lines.some(l => l.startsWith("host.ts:2:")) && lines.some(l => l.startsWith("host2.js:2:")) && !/fine\.ts|main\.rx/.test(hostRefused.stdout), hostRefused.stdout + hostRefused.stderr);
  check("split: rejects a missing namespace member but accepts its default and types", /^ns\.ts:2:\d+ - error TS2339:/m.test(hostRefused.stdout) && !/ns\.ts:[34]:/.test(hostRefused.stdout), hostRefused.stdout);
  // every place reported, by file:line: each value read the JavaScript view has no run-time binding for, and nothing else
  const reported = new Set(hostRefused.stdout.split("\n").filter(l => / - error (TS\d+|rx-tsc): .*split package/.test(l)).map(l => /^[^:]+:\d+/.exec(l)[0]));
  const want = { "host.ts:2": 1362, "unused.js:1": 1485, "host2.js:1": 1485, "host2.js:2": 1362, "ns.ts:2": 2339, "relay.ts:1": 1448, "relay.ts:2": 1448, "relay2.ts:1": 1448, "chain.ts:3": 1362, "dyn.ts:2": 2339, "dyn.ts:3": 2339, "ns2.ts:2": 2339, "ns2.ts:3": 7053, "ns2.ts:5": 2339, "ns2.ts:6": 1379, "ns2.ts:7": 1362, "ns2.ts:8": 2339 };
  const codeAt = at => /- error TS(\d+):/.exec(hostRefused.stdout.split("\n").find(l => l.startsWith(at + ":")) ?? "")?.[1];
  check("split: rx-tsc reports a host's re-export (TS1448, which plain tsc gives only under isolatedModules), a member of await import() (TS2339), and a namespace member by destructuring, element access, an alias and import =; nothing else",
    Object.keys(want).every(k => reported.has(k) && codeAt(k) === String(want[k])) && reported.size === Object.keys(want).length, [...reported].join(" ") + "\n" + hostRefused.stdout);
  // the editor (the .rx language server, as an editor drives it): a host file it serves resolves a split package as
  // JavaScript does, so TypeScript itself refuses its named value reads; an .rx module keeps the projection
  {
    const lsRequire = createRequire(path.join(repo, "tooling/rx-language-server/package.json"));
    const { startLanguageServer } = lsRequire("./test/client.js"), { URI } = lsRequire("vscode-uri");
    put(rxApp, { "typed.rx": `import { area } from "split"\nexport bad: string = area(2, 3)\n`, "relayed.rx": `import { area } from "./relay.js"\nexport k = area(2, 3)\n` });
    const server = startLanguageServer(path.join(repo, "tooling/rx-language-server/bin/server.js"), rxApp);
    try {
      await server.initialize(URI.file(rxApp).toString());
      const tsOf = async (f, lang) => { const d = await server.openTextDocument(path.join(rxApp, f), lang); return (await server.sendDocumentDiagnosticRequest(d.uri)).items.filter(x => typeof x.code === "number").map(x => `${x.code}@${x.range.start.line + 1}`); };
      const host = await tsOf("host.ts", "typescript"), dyn = await tsOf("dyn.ts", "typescript"), fine = await tsOf("fine.ts", "typescript");
      const ns = await tsOf("ns.ts", "typescript"), chain = await tsOf("chain.ts", "typescript");
      check("split: editor rejects missing namespace members and aliased re-exports",
        ns.join() === "2339@2" && chain.join() === "1362@3", JSON.stringify({ ns, chain }));
      const relayed = await tsOf("relayed.rx", "reactivescript"), typed = await tsOf("typed.rx", "reactivescript"), main = await tsOf("main.rx", "reactivescript");
      check("split: the editor gives a host .ts JavaScript's view (TS1362 on a named value, TS2339 on await import()'s member); the factory, types and an unsplit package pass",
        host.join() === "1362@2" && dyn.sort().join() === "2339@2,2339@3" && fine.length === 0, JSON.stringify({ host, dyn, fine }));
      check("split: ...an .rx module keeps the projection (a value is typed: a deliberate TS2322, no TS1362), and one over a host's re-export of a split value is refused (TS1362)",
        main.length === 0 && typed.join() === "2322@2" && relayed.includes("1362@2"), JSON.stringify({ main, typed, relayed }));
    } finally { await server.shutdown?.(); }
    for (const f of ["typed.rx", "relayed.rx"]) rmSync(path.join(rxApp, f));
  }
  const hostVerbatim = hostRun({ verbatimModuleSyntax: true });
  check("split: ...and under verbatimModuleSyntax the imports themselves, an alias included (TS1485)", ["host.ts:1:", "host2.js:1:", "fine.ts:1:"].every(p => hostVerbatim.stdout.split("\n").some(l => l.startsWith(p) && / - error TS1485: /.test(l))) && !/kitArea|fine\.ts:2:/.test(hostVerbatim.stdout), hostVerbatim.stdout + hostVerbatim.stderr);
  for (const f of Object.keys(hosts)) rmSync(path.join(rxApp, f));
} else console.log("- rx-tsc not installed (tooling/rx-language-server/node_modules): skipped");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
