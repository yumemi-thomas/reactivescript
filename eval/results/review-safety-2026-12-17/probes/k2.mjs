import { h, clean } from "./lib.mjs"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "tr" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root); const LS = "/Users/thomas/dev/reactivescript/tooling/rx-language-server/bin/";
if (!existsSync(path.join(nm, "typescript"))) console.log("no ts");
function build(name, files, deps = {}, install = true) { const d = path.join(root, "b", name.replace("/", "__")); rmSync(d, { recursive: true, force: true }); h.ownModules(d); for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" }); if (r.status) { console.log("BUILD FAILED", name, (r.stdout + r.stderr).slice(0, 600)); return d; }
  if (install) { rmSync(path.join(nm, name), { recursive: true, force: true }); for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true }); } return d; }
const leafFiles = (extra = "") => ({ "index.rx": `import pure { now } from "./raw.js"\nimport { sub } from "./util.rx"\nexport fn stamp(n: number) => now() + sub(n)\n${extra}`, "util.rx": "export fn sub(n: number) => n + 1", "raw.js": "export const now = () => Date.now();", "raw.d.ts": "export declare function now(): number;" });
build("@scope/leaf", leafFiles()); build("bar", { "index.rx": 'export { stamp } from "@scope/leaf"\n' }, { "@scope/leaf": "*" });
console.log("leaf contract", readFileSync(path.join(nm, "@scope/leaf/dist/index.rx.json"), "utf8").slice(0, 600)); console.log("bar contract", readFileSync(path.join(nm, "bar/dist/index.rx.json"), "utf8").slice(0, 600));
const tsc = (strict = {}) => put(path.join(root, "tsconfig.json"), JSON.stringify({ ...strict, compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["main.rx"] }));
const sh = (b, a) => { const r = spawnSync(process.execPath, [LS + b + ".js", ...a], { cwd: root, encoding: "utf8", env: { ...process.env, RXC: h.rxc } }); return [r.status, (r.stdout + r.stderr).split("\n").filter(l => /UNVERIFIED|STALE|error|UNDECID|rror/.test(l)).map(l => l.slice(0, 210))]; };
const all = n => { const c = spawnSync(h.rxc, ["check", "--json", "main.rx"], { cwd: root, encoding: "utf8" }); let o = {}; try { o = JSON.parse(c.stdout); } catch {} console.log("==", n, "\n  rxc   ", c.status, (o.diagnostics ?? []).map(d => d.code + ": " + (d.msg ?? d.message).slice(0, 130))); for (const [b, a] of [["audit", ["--strict", "main.rx"]], ["tsc", ["--rx-strict"]], ["tsc", []]]) console.log("  " + b + " " + a.join(" "), JSON.stringify(sh(b, a))); };
const main = (t, trust) => { put(path.join(root, "main.rx"), t); put(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module", ...(trust && { reactivescript: { trust } }) })); };
tsc();
const use = (imp, e) => `${imp}\nexport default component App() { <p>{${e}}</p> }`;
put(path.join(nm, "purelib/package.json"), JSON.stringify({ name: "purelib", version: "1.0.0", type: "module", main: "index.js", types: "index.d.ts" })); put(path.join(nm, "purelib/index.js"), "export const r = () => Math.random();"); put(path.join(nm, "purelib/index.d.ts"), "export declare function r(): number;");
main(use('import pure { r } from "purelib"', "r()")); all("undeclared npm import pure");
tsc({ reactivescript: { strict: true } }); all("...and strict from tsconfig"); tsc();
main(use('import { stamp } from "bar"', "stamp(1)")); all("barrel, nothing trusted");
main(use('import { stamp } from "bar"', "stamp(1)"), ["bar"]); all("barrel trusted only");
main(use('import { stamp } from "bar"', "stamp(1)"), ["@scope/leaf"]); all("leaf trusted");
// stale: the private RX module of leaf changes; its signature does not
build("@scope/leaf", { ...leafFiles(), "util.rx": "export fn sub(n: number) => n + 2" }); all("leaf private RX module changed");
build("@scope/leaf", leafFiles("export fn more() => 1\n")); all("leaf public signature grew (unrelated export)");
// leaf gains an impure JS edge the barrel never saw; same signature
build("@scope/leaf", { ...leafFiles(), "index.rx": `import pure { now } from "./raw.js"\nimport pure { z } from "./raw2.js"\nimport { sub } from "./util.rx"\nexport fn stamp(n: number) => now() + sub(n) + z()\n`, "raw2.js": "let i = 0; export const z = () => i++;", "raw2.d.ts": "export declare function z(): number;" }); main(use('import { stamp } from "bar"', "stamp(1)")); all("leaf adds impure JS, same signature");
clean(root);
