import { h, clean } from "./lib.mjs"; import { spawnSync } from "node:child_process"; import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"; import path from "node:path";
const root = path.join(h.out, "fpx" + process.pid); mkdirSync(root, { recursive: true });
const put = (f, t) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, t); };
const exp = { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } };
const nm = h.ownModules(root);
function build(name, files, deps = {}) { const d = path.join(root, "b", name); rmSync(d, { recursive: true, force: true }); h.ownModules(d); for (const dep of Object.keys(deps)) cpSync(path.join(nm, dep), path.join(d, "node_modules", dep), { recursive: true });
  put(path.join(d, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", files: ["dist"], dependencies: deps, peerDependencies: { "@solidjs/web": "*" }, exports: exp }));
  for (const [f, t] of Object.entries(files)) put(path.join(d, "src", f), t);
  const r = spawnSync(h.rxc, ["build", "--lib", d], { encoding: "utf8" }); if (r.status) { console.log("BUILD FAILED", name, (r.stdout + r.stderr).slice(0, 500)); return; }
  rmSync(path.join(nm, name), { recursive: true, force: true }); for (const f of ["package.json", "dist"]) cpSync(path.join(d, f), path.join(nm, name, f), { recursive: true }); }
const leaf = (o = {}) => ({ "index.rx": `export type Opts = { a: number${o.opt ?? ""} }
export fn f(o: Opts) => o.a
export fn apply(run: () => void) { effect () { ${o.apply ?? "run()"} }
 source z := 0
 { z } }
export component Panel(props: { title: string${o.panel ?? ""} }) { <p>{props.title}</p> }
` });
const mid = { "index.rx": `import { f, apply, Opts } from "leaf"\nexport { Panel as Box } from "leaf"\nexport fn g(a: number) => f({ a })\nexport type O = Opts\nexport fn run(cb: () => void) { x = apply(cb)\n { x } }` };
build("leaf", leaf()); console.log(readFileSync(path.join(nm, "leaf/dist/index.d.rx"), "utf8")); build("mid", mid, { leaf: "*" });
console.log(readFileSync(path.join(nm, "mid/dist/index.d.rx"), "utf8")); console.log(readFileSync(path.join(nm, "mid/dist/index.rx.json"), "utf8"));
build("leaf", leaf({ opt: "; b: number", panel: "; tone: string", apply: "onFlush(() => { run() })" })); console.log(readFileSync(path.join(nm, "leaf/dist/index.d.rx"), "utf8"));
