// Staleness: a package (t-mid) that USES a fact of another (t-leaf) without re-exporting it; t-leaf is swapped, t-mid is not rebuilt.
import { cpSync, mkdirSync, rmSync, writeFileSync, realpathSync, symlinkSync, readFileSync, existsSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
const repo = "/Users/thomas/dev/reactivescript", rxc = repo + "/compiler/target/release/rxc";
const { loadModules } = await import(repo + "/ref/src/modules.ts");
const { checkModules } = await import(repo + "/ref/src/check.ts");
const { readDisk } = await import(repo + "/ref/disk.ts");
const here = realpathSync(import.meta.dirname);
const write = (f, d) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, d); };
let n = 0;
function mk() { const ws = path.join(here, "pkws", String(n++)); rmSync(ws, { recursive: true, force: true }); mkdirSync(path.join(ws, "node_modules"), { recursive: true });
  for (const name of ["@solidjs", "solid-js", "seroval", "seroval-plugins", "typescript"]) symlinkSync(path.join(repo, name === "typescript" ? "ref" : "runtime", "node_modules", name), path.join(ws, "node_modules", name)); return ws; }
function build(ws, name, src, deps = []) {
  const dir = path.join(ws, "build", name), dest = path.join(ws, "node_modules", name);
  rmSync(dir, { recursive: true, force: true });
  write(path.join(dir, "package.json"), JSON.stringify({ name, type: "module", version: "1.0.0", files: ["dist"], dependencies: Object.fromEntries(deps.map(d => [d, "*"])), peerDependencies: { "@solidjs/web": "*" },
    exports: { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
  write(path.join(dir, "src/index.rx"), src);
  try { execFileSync(rxc, ["build", "--lib", dir], { encoding: "utf8", stdio: "pipe", cwd: ws }); } catch (e) { return "BUILD " + name + ": " + String(e.stdout || e.stderr || e.message).slice(0, 400); }
  rmSync(dest, { recursive: true, force: true });
  for (const f of ["package.json", "dist"]) cpSync(path.join(dir, f), path.join(dest, f), { recursive: true });
}
function codes(ws, app) {
  const entry = path.join(ws, "main.rx"); write(entry, app);
  const r = spawnSync(rxc, ["check", "--json", entry], { encoding: "utf8" });
  let rust, ref; try { rust = [...new Set((JSON.parse(r.stdout).diagnostics ?? []).map(d => d.code))].sort().join("+") || "ok"; } catch { rust = "CRASH " + (r.stderr || r.stdout).slice(0, 200); }
  try { ref = [...new Set(checkModules(loadModules(entry, readDisk), false).diags.map(d => d.code))].sort().join("+") || "ok"; } catch (e) { ref = /[Rr]ebuild/.test(e.message) ? "STALE(throw)" : "THROW " + String(e.message).slice(0, 160); }
  return `rust ${rust} | ref ${ref}`;
}
const sig = (ws, name) => readFileSync(path.join(ws, "node_modules", name, "dist/index.d.rx"), "utf8").split("\n").filter(l => /^export (action|fn|type)/.test(l)).join("\n      ");
function scenario(id, leaf1, leaf2, mid, app, expectAfter) {
  const ws = mk();
  let e = build(ws, "t-leaf", leaf1) ?? build(ws, "t-mid", mid, ["t-leaf"]);
  if (e) { console.log(id, e); return; }
  const before = codes(ws, app);
  if (process.env.SIG) console.log("   mid sig v1:\n      " + sig(ws, "t-mid"));
  e = build(ws, "t-leaf", leaf2); if (e) { console.log(id, e); return; }
  const swapped = codes(ws, app);
  e = build(ws, "t-mid", mid, ["t-leaf"]);
  const rebuilt = e ?? codes(ws, app);
  console.log(`${id}\n   leaf v1, mid built on v1 : ${before}\n   leaf v2, mid NOT rebuilt : ${swapped}   <- expect ${expectAfter}\n   leaf v2, mid rebuilt     : ${rebuilt}`);
  if (!process.env.KEEP) rmSync(ws, { recursive: true, force: true });
}
const base = `export source count := 0\nexport source other := 0\nexport action bump() { count := count + 1 }\nexport action poke() { other := other + 1 }\nexport action invoke(f: any) { f() }\nexport action ignore(f: any) { }\n`;
const loop = (imp, s) => `${imp}\nexport default component App() { effect (count) { if ($0 < 4) { ${s} } }\n <p>{count}</p> }\n`;
const want = process.argv[2];
const S = [
 ["U1 invokes used, not re-exported: leaf maybe(f) {} -> { f() }", base + "export action maybe(f: any) { }\n", base + "export action maybe(f: any) { f() }\n",
   'import { maybe } from "t-leaf"\nexport action twice(f: any) { maybe(f) }\n', loop('import { count, bump } from "t-leaf"\nimport { twice } from "t-mid"', "twice(bump)"), "STALE_PACKAGE or W"],
 ["U2 hands used: leaf hofW hands poke -> bump", base + "export action hofW(o: any) { o(poke) }\n", base + "export action hofW(o: any) { o(bump) }\n",
   'import { hofW } from "t-leaf"\nexport action wrapW(o: any) { hofW(o) }\n', loop('import { count, invoke } from "t-leaf"\nimport { wrapW } from "t-mid"', "wrapW(invoke)"), "STALE_PACKAGE or W"],
 ["U3 passes used: leaf hof(o,f) { } -> { o(f) }", base + "export action hof(o: any, f: any) { }\n", base + "export action hof(o: any, f: any) { o(f) }\n",
   'import { hof } from "t-leaf"\nexport action wrapH(o: any, f: any) { hof(o, f) }\n', loop('import { count, bump, invoke } from "t-leaf"\nimport { wrapH } from "t-mid"', "wrapH(invoke, bump)"), "STALE_PACKAGE or W"],
 ["U4 type data used: leaf H = {id:string} -> () => void", base + "export type H = { id: string }\nexport action call(o: any) { o() }\n", base + "export type H = () => void\nexport action call(o: any) { o() }\n",
   'import type { H } from "t-leaf"\nexport source f: H | null := null\nexport action install(h: H) { f := () => h }\n', `import { count, call } from "t-leaf"\nimport { f } from "t-mid"\nexport default component App() { effect (count, f) { if ($0 < 4) { call($1) } }\n <p>{count}</p> }\n`, "STALE_PACKAGE or W"],
 ["U4b type data used through a generic argument: leaf F = string -> () => void", base + "export type F = string\nexport type Box<T> = { v: T }\nexport action reach(o: any) { o.v() }\n", base + "export type F = () => void\nexport type Box<T> = { v: T }\nexport action reach(o: any) { o.v() }\n",
   'import type { F, Box } from "t-leaf"\nexport source f: Box<F> | null := null\nexport action install(h: Box<F>) { f := () => h }\n', `import { count, reach } from "t-leaf"\nimport { f } from "t-mid"\nexport default component App() { effect (count, f) { if ($0 < 4) { reach($1) } }\n <p>{count}</p> }\n`, "STALE_PACKAGE or W"],
 ["U4c data([0]) of a used fn: leaf show(d: D) -> show(d: any)", base + "export type D = { id: string }\nexport fn show(d: D) => ({ d })\n", base + "export type D = { id: string }\nexport fn show(d: any) => ({ d })\n",
   'import { show } from "t-leaf"\nexport fn show2<T>(x: T) => show(x)\n', `import { count } from "t-leaf"\nimport { show2 } from "t-mid"\nexport default component App() { <p>{count}</p> }\n`, "STALE_PACKAGE"],
 ["U5 unrelated row changes: mid must stay fresh", base + "export action maybe(f: any) { }\nexport action extra(f: any) { }\n", base + "export action maybe(f: any) { }\nexport action extra(f: any) { f() }\n",
   'import { maybe } from "t-leaf"\nexport action twice(f: any) { maybe(f) }\n', loop('import { count, bump } from "t-leaf"\nimport { twice } from "t-mid"', "twice(bump)"), "ok (not stale)"],
 ["U6 the used action's writes change: leaf step() writes other -> count", base + "export action step() { other := other + 1 }\n", base + "export action step() { count := count + 1 }\n",
   'import { step } from "t-leaf"\nexport action go() { step() }\n', loop('import { count } from "t-leaf"\nimport { go } from "t-mid"', "go()"), "STALE_PACKAGE or W"],
 ["U7 keeps used: leaf reg(read) {} -> keeps it", base + "export source kept: (() => number)[] := []\nexport action reg(read: () => number) { }\n", base + "export source kept: (() => number)[] := []\nexport action reg(read: () => number) { kept := [...kept, read] }\n",
   'import { reg } from "t-leaf"\nexport action regVia(read: () => number) { reg(read) }\n', 'import { regVia } from "t-mid"\nexport default component App() { source n := 0\n <button onClick={() => { regVia(() => n) }}>{n}</button> }\n', "STALE_PACKAGE or R"],
 ["U8 a private helper of the leaf changes what an exported action calls", base + "action inner(f: any) { }\nexport action maybe(f: any) { inner(f) }\n", base + "action inner(f: any) { f() }\nexport action maybe(f: any) { inner(f) }\n",
   'import { maybe } from "t-leaf"\nexport action twice(f: any) { maybe(f) }\n', loop('import { count, bump } from "t-leaf"\nimport { twice } from "t-mid"', "twice(bump)"), "STALE_PACKAGE or W"],
];
for (const s of S) if (!want || s[0].startsWith(want)) scenario(...s);
