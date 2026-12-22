// Shared by edits.mjs and edits-schedules.mjs: examples/edits in a workspace of its own (.out/<name>), with
// @reactivescript/edits built from source and installed as built, and the runtime and Solid linked beside it.
import { cpSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, "../..");
const rxc = path.join(repo, "compiler/target/release/rxc");
const { buildSync } = createRequire(path.join(repo, "ref/package.json"))("esbuild");

// `change` edits the package's sources before they are built (a control: the test must notice it).
export function install(name, change) {
  const ws = path.join(here, ".out", name), lib = path.join(ws, "package"), installed = path.join(ws, "node_modules/@reactivescript/edits");
  rmSync(ws, { recursive: true, force: true }); mkdirSync(path.join(ws, "node_modules/@reactivescript"), { recursive: true });
  for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
  for (const f of ["package.json", "dist", "rx-lib.d.ts"]) cpSync(path.join(repo, "runtime", f), path.join(ws, "node_modules/@reactivescript/runtime", f), { recursive: true });
  for (const f of ["package.json", "src"]) cpSync(path.join(repo, "packages/edits", f), path.join(lib, f), { recursive: true });
  change?.(path.join(lib, "src"));
  execFileSync(rxc, ["build", "--lib", lib], { stdio: ["ignore", "ignore", "inherit"] });
  for (const f of ["package.json", "dist"]) cpSync(path.join(lib, f), path.join(installed, f), { recursive: true });
  for (const f of ["src", "tsconfig.json", "index.html", "vite.config.mjs", "package.json"]) cpSync(path.join(repo, "examples/edits", f), path.join(ws, f), { recursive: true });
  return ws;
}

// The program compiled for the browser (`<dir>/dom`) and the server (`<dir>/ssr`), its JavaScript modules beside it.
export function compile(ws, main, targets = ["dom", "ssr"]) {
  const out = path.join(ws, "compiled");
  for (const target of targets) {
    const dir = path.join(out, target), src = path.dirname(path.join(ws, main)); mkdirSync(dir, { recursive: true });
    let app; try { app = JSON.parse(execFileSync(rxc, ["app", path.join(ws, main), "--target", target], { encoding: "utf8", maxBuffer: 1 << 28 })); } catch (e) { app = { said: String(e.stdout) + String(e.stderr) }; }
    if (!app.modules) throw new Error(`${main} does not compile: ${app.said ?? JSON.stringify(app)}`.slice(0, 2000));
    for (const [p, m] of Object.entries(app.modules)) writeFileSync(path.join(dir, path.relative(src, p) + ".js"), m.code.replace(/from "(\.[^"]*\.rx)"/g, 'from "$1.js"'));
    for (const f of readdirSync(src).filter(f => f.endsWith(".js") && f !== "entry.js")) cpSync(path.join(src, f), path.join(dir, f));
  }
  return out;
}

export const bundle = (ws, entry, conditions = ["browser", "development"]) => buildSync({ stdin: { contents: entry, resolveDir: ws }, bundle: true, write: false, format: "iife", platform: "browser", conditions, logLevel: "error", tsconfigRaw: "{}" }).outputFiles[0].text;
