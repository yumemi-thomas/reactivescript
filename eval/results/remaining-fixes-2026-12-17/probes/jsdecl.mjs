// A dependency that is JavaScript with a shipped `.d.rx` (not a native signature): a library built against its rows, then
// the declaration changed (when the callback is called: `handler` dropped, `instantiates` added, a field's `handler`), or
// only its JS, or an unused row, or a comment. The app installs the library as built, beside the changed dependency.
import { h, clean } from "./lib.mjs"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "jsdecl" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root);
// where: "beside" (the package's own), "shared" (node_modules/@rx-types/<name>), "generated" (node_modules/.rx-types, a draft)
function js(name, decl, code = "export const later = f => () => { setTimeout(f) }; export const now = f => f(); export const unused = () => 1;", where = "beside") {
  const d = path.join(nm, name); rmSync(d, { recursive: true, force: true });
  for (const f of [path.join(nm, "@rx-types", name), path.join(nm, ".rx-types", name + ".d.rx")]) rmSync(f, { recursive: true, force: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", exports: { ".": { types: "./index.d.ts", default: "./index.js" } } }));
  put(path.join(d, "index.js"), code);
  if (decl !== null) put(where === "beside" ? path.join(d, "index.d.rx") : where === "shared" ? path.join(nm, "@rx-types", name, "index.d.rx") : path.join(nm, ".rx-types", name + ".d.rx"), where === "generated" ? `//@ generated ${name}@1.0.0 (MO-8l, draft 9, types 0)\n` + decl : decl);
  put(path.join(d, "index.d.ts"), "export declare const later: (f: () => void) => () => void;\nexport declare const now: (f: () => void) => void;\nexport declare const unused: () => number;\n");
}
function build(name, files, deps = {}) {
  const d = path.join(root, "b", name); rmSync(d, { recursive: true, force: true }); h.ownModules(d);
  for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  for (const dir of ["@rx-types", ".rx-types"]) if (existsSync(path.join(nm, dir))) cpSync(path.join(nm, dir), path.join(d, "node_modules", dir), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" });
  if (r.status) return "BUILD FAILED " + (r.stdout + r.stderr).replace(/\s+/g, " ").slice(-400);
  rmSync(path.join(nm, name), { recursive: true, force: true });
  for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true });
  return "built";
}
const check = main => {
  put(path.join(root, "main.rx"), main); put(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module" }));
  const c = spawnSync(h.rxc, ["check", "--json", "--spa", "main.rx"], { cwd: root, encoding: "utf8" });
  let o = {}; try { o = JSON.parse(c.stdout); } catch { return "CRASH " + c.stderr.slice(0, 200); }
  return [...new Set((o.diagnostics ?? []).map(d => d.code + (d.code === "STALE_PACKAGE" ? ": " + (d.msg ?? d.message).replace(/^.*?: /, "").slice(0, 120) : "")))].join(", ") || "ok";
};
const base = "export pure fn later(f: handler () => void): () => void instantiates\nexport fn now(f: () => void): void\nexport fn unused(): number\n";
// `later` is given a closure that writes, as the fn is set up: allowed because `later` calls it outside any computation
const lib = { "index.rx": `import { later } from "jsleaf"\nexport fn tick() { source n := 0\n go = later(() => { n := v => v + 1 })\n { n, go } }\n` };
const bar = { "index.rx": `export { tick } from "lib"\n` };
const app = `import { tick } from "bar"\nexport default component App() { t = tick()\n <button onClick={() => { t.go() }}>{t.n}</button> }\n`;
const app2 = `import { tick } from "lib"\nexport default component App() { t = tick()\n <button onClick={() => { t.go() }}>{t.n}</button> }\n`;
for (const [n, decl, code] of [
  ["as built", base],
  ["comment added", "// a note\n" + base],
  ["unused row changed", base.replace("unused(): number", "unused(): string")],
  ["row added", base + "export fn more(): number\n"],
  ["JS only changed (trusted)", base, "export const later = f => { f(); return () => {} }; export const now = f => f(); export const unused = () => 1;"],
  ["USED: later loses `handler`", base.replace("f: handler () => void", "f: () => void")],
  ["USED: later's callback typed any", base.replace("f: handler () => void", "f: any")],
  ["USED: later becomes io", base.replace("export pure fn later", "export fn later")],
  ["USED: later removed", base.split("\n").slice(1).join("\n")],
]) {
  js("jsleaf", base); const b1 = build("lib", lib, { jsleaf: "*" }); if (b1 !== "built") { console.log(n, "lib:", b1); continue; } const b2 = build("bar", bar, { lib: "*", jsleaf: "*" });
  js("jsleaf", decl, code);
  const fresh = build("lib", lib, { jsleaf: "*" });
  js("jsleaf", base); build("lib", lib, { jsleaf: "*" }); build("bar", bar, { lib: "*", jsleaf: "*" }); js("jsleaf", decl, code);
  console.log(`${n.padEnd(40)} installed lib: ${check(app2).padEnd(60)} through bar: ${check(app).padEnd(60)} | lib rebuilt now: ${fresh}${b1 !== "built" || b2 !== "built" ? " (setup " + b1 + " " + b2 + ")" : ""}`);
}
// where the declaration lives, an aliased import through two barrels, a type alias a used row names
console.log("\n## other places, aliases, two barrels, a named type");
const typed = "export type Job = handler () => void\nexport pure fn later(f: Job): () => void instantiates\nexport fn now(f: () => void): void\nexport fn unused(): number\n";
const lib2 = { "index.rx": `import { later as after } from "jsleaf"\nimport { tick as t0 } from "./inner.rx"\nexport fn tick() { x = t0()\n x }\n`, "inner.rx": `import { later as after } from "jsleaf"\nexport fn tick() { source n := 0\n go = after(() => { n := v => v + 1 })\n { n, go } }\n` };
const top = { "index.rx": `export { tick } from "bar"\n` };
const app3 = `import { tick } from "top"\nexport default component App() { t = tick()\n <button onClick={() => { t.go() }}>{t.n}</button> }\n`;
const run2 = (n, where, decl, after, code) => {
  js("jsleaf", decl, undefined, where); const b = build("lib", lib2, { jsleaf: "*" }); if (b !== "built") return console.log(n, "lib:", b);
  build("bar", bar, { lib: "*", jsleaf: "*" }); build("top", top, { bar: "*", lib: "*", jsleaf: "*" });
  const contract = JSON.parse(readFileSync(path.join(nm, "lib/dist/index.rx.json"), "utf8")).browser.declarations;
  after();
  console.log(`${n.padEnd(52)} through two barrels: ${check(app3).slice(0, 150).padEnd(150)} contract: ${JSON.stringify(Object.fromEntries(Object.entries(contract).map(([k, v]) => [k, { ...v, rows: Object.keys(v.rows) }])))}`);
};
for (const where of ["beside", "shared", "generated"]) {
  run2(`${where}: as built`, where, typed, () => {});
  run2(`${where}: comment and unused row`, where, typed, () => js("jsleaf", "// note\n" + typed.replace("unused(): number", "unused(): string"), undefined, where));
  run2(`${where}: Job loses handler (named type)`, where, typed, () => js("jsleaf", typed.replace("type Job = handler", "type Job ="), undefined, where));
  run2(`${where}: declaration gone`, where, typed, () => js("jsleaf", null, undefined, where));
}
run2("beside, then the app declares jsleaf itself (rx-types)", "beside", typed, () => put(path.join(root, "rx-types/jsleaf.d.rx"), typed.replace("type Job = handler", "type Job =")));
rmSync(path.join(root, "rx-types"), { recursive: true, force: true });
run2("beside, the app declares it alike (rx-types)", "beside", typed, () => put(path.join(root, "rx-types/jsleaf.d.rx"), "// ours\n" + typed));
rmSync(path.join(root, "rx-types"), { recursive: true, force: true });
run2("beside, then shipped declaration moves to @rx-types", "beside", typed, () => { js("jsleaf", typed, undefined, "shared"); });
if (!process.env.KEEP) clean(root);
