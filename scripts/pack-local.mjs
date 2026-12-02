#!/usr/bin/env node
// The packages an app installs, built from this checkout and packed as tarballs: what README's *Install* uses while
// npm's @reactivescript/* (0.3.1, 2026-11-13) is behind the repository. Nothing is published.
//
//   node scripts/pack-local.mjs [--out <dir>] [--no-build]
//
// Writes into <dir> (default: .out/local):
//   reactivescript-compiler-<v>.tgz        the compiler, with this machine's native binary inside it (a published
//                                          release takes it from @reactivescript/compiler-<platform>, which is not
//                                          made from a checkout: a plain `npm pack` of compiler/ has no binary)
//   reactivescript-runtime-<v>.tgz         the runtime (web.js for production, web.dev.js for development, server.js)
//   reactivescript-language-server-<v>.tgz rx-tsc and the language server, with the crate's WebAssembly
//   rx-types-<name>-<v>.tgz                the shared declarations (declarations/): solid-js, and the verified ones
//                                          of @solidjs/router, @tanstack/solid-query, solid-i18next
// and prints the two `npm i` lines README gives.
//
// Needs Node 22+, and to build: a Rust toolchain with the wasm32-unknown-unknown target. It does not need Solid's
// checkout (../solid-next): the runtime's build only reads Solid's names, and its own build tools are installed into
// <dir>/.tools when runtime/node_modules has none. --no-build packs what is built already.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { published } from "../compiler/scripts/published.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const out = path.resolve(arg("--out", path.join(repo, ".out/local")));
const build = !process.argv.includes("--no-build");
const read = f => JSON.parse(readFileSync(f, "utf8"));
const run = (cmd, args, cwd, env = {}) => { console.log(`\n$ (${path.relative(repo, cwd) || "."}) ${cmd} ${args.join(" ")}`); execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } }); };
const pack = (dir, env) => { const before = new Set(readdirSync(out)); run("npm", ["pack", "--pack-destination", out], dir, env); return readdirSync(out).filter(f => f.endsWith(".tgz") && !before.has(f)); };
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

if (Number(process.versions.node.split(".")[0]) < 22) { console.error(`pack-local: Node 22 or later is needed (this is ${process.version})`); process.exit(1); }
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (f.endsWith(".tgz")) rmSync(path.join(out, f));

// the platform this binary is for, as napi names it (compiler/index.js loads ./compiler.<platform>.node first)
const triple = { "darwin-arm64": "darwin-arm64", "darwin-x64": "darwin-x64", "linux-x64": "linux-x64-gnu", "linux-arm64": "linux-arm64-gnu", "win32-x64": "win32-x64-msvc" }[`${process.platform}-${process.arch}`];
if (!triple) { console.error(`pack-local: no native build for ${process.platform}-${process.arch}`); process.exit(1); }
const binary = `compiler.${triple}.node`;

// ---- build ----
const compiler = path.join(repo, "compiler"), runtime = path.join(repo, "runtime"), ls = path.join(repo, "tooling/rx-language-server");
if (build) {
  try { execFileSync("cargo", ["--version"], { stdio: "ignore" }); } catch { console.error("pack-local: cargo is not installed: a Rust toolchain is needed to build the compiler (https://rustup.rs), or pass --no-build"); process.exit(1); }
  try { if (!execFileSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" }).includes("wasm32-unknown-unknown")) run("rustup", ["target", "add", "wasm32-unknown-unknown"], repo); } catch { /* no rustup: cargo says what is missing */ }
  if (!existsSync(path.join(compiler, "node_modules/@napi-rs/cli"))) run(npm, ["ci", "--no-audit", "--no-fund"], compiler, { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" });
  run(npm, ["run", "build"], compiler);                                                                    // the Node-API binding
  run("cargo", ["build", "--lib", "--release", "--target", "wasm32-unknown-unknown"], compiler);           // what rx-tsc reads
  run("cargo", ["build", "-p", "rx-words", "--release", "--target", "wasm32-unknown-unknown"], compiler);  // rx-declare's reader
  // the runtime's build tools (rolldown, tsrs) without its devDependencies on Solid's checkout
  const nm = path.join(runtime, "node_modules");
  if (!existsSync(path.join(nm, "rolldown")) || !existsSync(path.join(nm, "tsrs"))) {
    const dev = read(path.join(runtime, "package.json")).devDependencies, tools = path.join(out, ".tools");
    run(npm, ["install", "--prefix", tools, "--no-audit", "--no-fund", "--no-save", `rolldown@${dev.rolldown}`, `tsrs@${dev.tsrs}`], repo);
    mkdirSync(nm, { recursive: true });
    for (const t of ["rolldown", "tsrs"]) if (!existsSync(path.join(nm, t))) symlinkSync(path.join(tools, "node_modules", t), path.join(nm, t), "junction");
  }
  run(process.execPath, ["build.mjs"], runtime);
  if (!existsSync(path.join(ls, "node_modules/@volar"))) run(npm, ["ci", "--no-audit", "--no-fund"], ls);
}
for (const [f, how] of [[path.join(compiler, binary), "cd compiler && npm run build"], [path.join(runtime, "dist/web.js"), "cd runtime && npm run build"], [path.join(compiler, "target/wasm32-unknown-unknown/release/reactivescript.wasm"), "cargo build --lib --release --target wasm32-unknown-unknown (in compiler/)"]])
  if (!existsSync(f)) { console.error(`pack-local: ${path.relative(repo, f)} is not built: ${how}, or run without --no-build`); process.exit(1); }

// ---- pack ----
const made = [];
// the compiler: its published manifest (the runtime its dependency, Solid its peer: compiler/scripts/published.mjs) and
// the files it ships, with the native binary added; staged, so compiler/ is not changed
{
  const stage = path.join(out, ".compiler"); rmSync(stage, { recursive: true, force: true }); mkdirSync(stage);
  const pkg = published(read(path.join(compiler, "package.json")), read(path.join(runtime, "package.json")));
  run(process.execPath, ["scripts/guide.mjs"], compiler);                                                  // the guide it ships (its prepack)
  for (const f of pkg.files) cpSync(path.join(compiler, f), path.join(stage, f), { recursive: true });
  cpSync(path.join(compiler, binary), path.join(stage, binary));
  delete pkg.scripts; delete pkg.devDependencies;
  writeFileSync(path.join(stage, "package.json"), JSON.stringify({ ...pkg, files: [...pkg.files, binary] }, null, 2) + "\n");
  made.push(...pack(stage));
  rmSync(stage, { recursive: true, force: true });
}
made.push(...pack(runtime));                                         // (its prepack builds again and writes the shipped manifest)
made.push(...pack(ls));                                              // (its prepack puts the WebAssembly in, its postpack takes it out)
const decls = readdirSync(path.join(repo, "declarations")).filter(d => existsSync(path.join(repo, "declarations", d, "package.json"))).sort();
for (const d of decls) made.push(...pack(path.join(repo, "declarations", d)));

const at = f => path.join(out, f), find = p => made.find(f => f.startsWith(p));
console.log(`\npacked into ${out}:\n${made.map(f => "  " + f).join("\n")}`);
console.log(`
In your app (README, *Install from this checkout*):

  npm i --legacy-peer-deps solid-js@2.0.4 @solidjs/web@2.0.4 ${at(find("reactivescript-runtime-"))}
  npm i -D --legacy-peer-deps vite @solidjs/vite-plugin@^3.0.1 typescript ${at(find("reactivescript-compiler-"))} ${at(find("reactivescript-language-server-"))} ${at(find("rx-types-solid-js-"))}

and, for a library with a shared declaration, its tarball too: ${decls.filter(d => d !== "solid-js").map(d => find(`rx-types-${d}-`)).filter(Boolean).join(", ")}.`);
