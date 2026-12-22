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
const tsc = (strict = {}) => put(path.join(root, "tsconfig.json"), JSON.stringify({ ...strict, compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["main.rx"] }));
const sh = (b, a) => { const r = spawnSync(process.execPath, [LS + b + ".js", ...a], { cwd: root, encoding: "utf8", env: { ...process.env, RXC: h.rxc } }); return [r.status, (r.stdout + r.stderr).split("\n").filter(l => /UNVERIFIED|STALE|error|UNDECID|rror/.test(l)).map(l => l.slice(0, 210))]; };
const all = n => { const c = spawnSync(h.rxc, ["check", "--json", "main.rx"], { cwd: root, encoding: "utf8" }); let o = {}; try { o = JSON.parse(c.stdout); } catch {} console.log("==", n, "\n  rxc   ", c.status, (o.diagnostics ?? []).map(d => d.code + ": " + (d.msg ?? d.message).slice(0, 130))); for (const [b, a] of [["audit", ["--strict", "main.rx"]], ["tsc", ["--rx-strict"]], ["tsc", []]]) console.log("  " + b + " " + a.join(" "), JSON.stringify(sh(b, a))); };
const main = (t, trust) => { put(path.join(root, "main.rx"), t); put(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module", ...(trust && { reactivescript: { trust } }) })); };
tsc();
const L = (pre = "", fnBody = "now() + sub(n)", extra = "") => ({ ...leafFiles(), "index.rx": pre + `import pure { now } from "./raw.js"\nimport { sub } from "./util.rx"\nexport source count := 0\nexport context theme: string = "light"\nexport fn stamp(n: number) => ${fnBody}\nexport action inc() { count := c => c + 1 }\nexport action addAll(xs: number[]) { for (let x of xs) { count := c => c + x } }\n${extra}` });
const sig = () => readFileSync(path.join(nm, "@scope/leaf/dist/index.d.rx"), "utf8");
const bar = { "index.rx": 'export { stamp, inc, count } from "@scope/leaf"\n' };
build("@scope/leaf", L()); build("bar", bar, { "@scope/leaf": "*" }); const before = sig(); console.log(before);
main(`import { stamp } from "bar"\nexport default component App() { <p>{stamp(1)}</p> }`);
const q = n => { const c = spawnSync(h.rxc, ["check", "--json", "main.rx"], { cwd: root, encoding: "utf8" }); const o = JSON.parse(c.stdout); console.log(n.padEnd(60), (o.diagnostics ?? []).map(d => d.code).join(",") || "ok", "signature text changed:", sig() !== before); };
q("as built"); build("@scope/leaf", L("// a comment\n\n")); q("leaf patch: a comment above"); build("@scope/leaf", L("", "now() + sub(n) + 0")); q("leaf patch: fn body"); build("@scope/leaf", L("", undefined, "export fn extra() => 1\n")); q("leaf minor: one new export"); build("@scope/leaf", L("", undefined, "export type T = { a: 1 }\n")); q("leaf minor: one new type");
build("@scope/leaf", { ...L(), "index.rx": L()["index.rx"].replace('addAll(xs: number[])', 'addAll(items: number[])').replace('of xs', 'of items') }); q("leaf patch: rename a parameter of an fn bar never uses");
clean(root);
