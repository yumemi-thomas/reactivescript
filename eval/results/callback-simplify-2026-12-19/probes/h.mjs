// Review harness: one case in up to 4 layouts, both checkers, on disk. node h.mjs <set.mjs> [filter]
// LAYOUTS=local,src,barrel,pkg  (default local,src,barrel; pkg builds installed leaf + two installed barrels)
import { cpSync, mkdirSync, rmSync, writeFileSync, realpathSync, symlinkSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
const repo = "/Users/thomas/dev/reactivescript";
const rxc = process.env.RXC ?? repo + "/compiler/target/release/rxc";
const refRoot = process.env.REF_ROOT ?? repo;
const { loadModules } = await import(refRoot + "/ref/src/modules.ts");
const { checkModules } = await import(refRoot + "/ref/src/check.ts");
const { readDisk } = await import(refRoot + "/ref/disk.ts");
const here = realpathSync(import.meta.dirname);
const defs = (await import(path.resolve(process.argv[2]))).default;
const filter = process.argv[3];
const layouts = (process.env.LAYOUTS ?? "local,src,barrel").split(",");
const write = (f, d) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, d); };
let n = 0, bad = 0;
function build(ws, name, src, dep, files = {}) {
  const dir = path.join(ws, "build", name), dest = path.join(ws, "node_modules", name);
  write(path.join(dir, "package.json"), JSON.stringify({ name, type: "module", version: "1.0.0", files: ["dist"], dependencies: dep ? { [dep]: "*" } : {}, peerDependencies: { "@solidjs/web": "*" },
    exports: { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
  write(path.join(dir, "src/index.rx"), src);
  for (const [f, d] of Object.entries(files)) write(path.join(dir, "src", f), d);
  if (dep) { mkdirSync(path.join(dir, "node_modules"), { recursive: true }); }
  try { execFileSync(rxc, ["build", "--lib", dir], { encoding: "utf8", stdio: "pipe", cwd: ws }); } catch (e) { return "BUILD " + name + ": " + String(e.stdout || e.stderr || e.message).slice(0, 300); }
  for (const f of ["package.json", "dist"]) cpSync(path.join(dir, f), path.join(dest, f), { recursive: true });
}
function link(ws) { mkdirSync(path.join(ws, "node_modules/"), { recursive: true }); for (const name of ["@solidjs", "solid-js", "seroval", "seroval-plugins", "typescript"]) { try { symlinkSync(path.join(repo, name === "typescript" ? "ref" : "runtime", "node_modules", name), path.join(ws, "node_modules", name)); } catch {} } }
function codes(entry) {
  let rust, ref;
  const r = spawnSync(rxc, ["check", "--json", entry], { encoding: "utf8", timeout: 60000 });
  try { rust = [...new Set((JSON.parse(r.stdout).diagnostics ?? []).map(d => d.code))].sort(); } catch { rust = "CRASH " + (r.stderr || r.stdout || r.error).toString().slice(0, 200); }
  if (process.env.ONLY === "ref") rust = null;
  if (process.env.ONLY === "rust") ref = rust; else try { ref = [...new Set(checkModules(loadModules(entry, readDisk), false).diags.map(d => d.code))].sort(); } catch (e) { ref = "THROW " + String(e.message).slice(0, 200); }
  return [rust, ref];
}
for (const d of defs) {
  if (filter && !d.id.includes(filter)) continue;
  const res = {};
  const names = d.names.join(", "), types = (d.types ?? []).join(", ");
  const app = (d.top ? d.top + "\n" : "") + "export default component App() {\n" + d.body + "\n}\n";
  const imp = from => (names ? `import { ${names} } from "${from}"\n` : "") + (types ? `import type { ${types} } from "${from}"\n` : "");
  const bar = from => (names ? `export { ${names} } from "${from}"\n` : "") + (types ? `export type { ${types} } from "${from}"\n` : "");
  for (const L of d.layouts ?? layouts) {
    const ws = path.join(here, "ws", process.pid + "-" + n++); rmSync(ws, { recursive: true, force: true });
    const entry = path.join(ws, "main.rx");
    let err;
    if (L === "local") { for (const [f, s] of Object.entries(d.files ?? {})) write(path.join(ws, f), s); write(entry, d.lib + "\n" + app); }
    else if (L === "src") { for (const [f, s] of Object.entries(d.files ?? {})) write(path.join(ws, f), s); write(path.join(ws, "lib.rx"), d.lib); write(entry, imp("./lib.rx") + app); }
    else if (L === "barrel") { for (const [f, s] of Object.entries(d.files ?? {})) write(path.join(ws, f), s); write(path.join(ws, "lib.rx"), d.lib); write(path.join(ws, "one.rx"), bar("./lib.rx")); write(path.join(ws, "two.rx"), bar("./one.rx")); write(entry, imp("./two.rx") + app); }
    else if (L === "pkg") {
      link(ws);
      err = build(ws, "t-leaf", d.lib, null, d.files) ?? build(ws, "t-one", bar("t-leaf"), "t-leaf") ?? build(ws, "t-two", bar("t-one"), "t-one");
      for (const [f, t] of Object.entries(d.files ?? {})) write(path.join(ws, f), t);   // the application's own files (2026-12-19)
      write(entry, imp("t-two") + app);
    }
    res[L] = err ? [err, err] : codes(entry);
    if (!process.env.KEEP) rmSync(ws, { recursive: true, force: true });
  }
  const want = JSON.stringify(d.want);
  const ok = Object.values(res).every(([a, b]) => (a === null || JSON.stringify(a) === want) && JSON.stringify(b) === want);
  if (!ok) bad++;
  const short = v => v === null ? "-" : typeof v === "string" ? v.replace(/\/private\/tmp\/\S*\/ws\/\d+\//, "").slice(0, 90) : v.length ? v.map(c => c === "EFFECT_WRITES_OWN_SOURCE" ? "W" : c === "REGION_ESCAPE" ? "R" : c).join("+") : "ok";
  console.log((ok ? "ok   " : "BAD  ") + d.id + (ok && !process.env.ALL ? "" : "  | want " + short(d.want) + Object.entries(res).map(([L, [a, b]]) => ` | ${L}: rust ${short(a)} ref ${short(b)}`).join("")));
}
console.log(bad + " bad");
