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

const leaf = `export source count := 0
export source kept: (() => number)[] := []
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
export action ignore(f: any) { }
export action hof(o: any, f: any) { o(f) }
export action hofW(o: any) { o(bump) }
export action register(read: () => number) { kept := [...kept, read] }
export action relay(send: any, read: any) { send(read) }
export type F = () => void
export type D = { id: string }
`;
const A = 'export { count as n, bump as inc, register as reg } from "LEAF"\nexport type { F as D } from "LEAF"\n';
const B = 'export { invoke as run, ignore as skip, hof as fwd, hofW as give, relay as pass, count as m } from "LEAF"\nexport type { D as F } from "LEAF"\n';
const loop = (s, dep = "n") => `effect (${dep}) { if ($0 < 4) { ${s} } }\n<p>{n}</p>`;
const handler = s => `source z := 0\n<button onClick={() => { ${s} }}>{z}{n}</button>`;
const rows = [
  ["J1 unsafe run(inc): two barrels, renamed", loop("run(inc)"), "W"],
  ["J2 unsafe give(run): the hand's write is leaf#count, read here as n", loop("give(run)"), "W"],
  ["J3 safe give(skip)", loop("give(skip)"), "ok"],
  ["J4 unsafe fwd(run, inc)", loop("fwd(run, inc)"), "W"],
  ["J5 safe fwd(skip, inc)", loop("fwd(skip, inc)"), "ok"],
  ["J6 unsafe give(run), the source read through the other barrel's name m", loop("give(run)", "m"), "W"],
  ["J7 unsafe pass(reg, () => z)", handler("pass(reg, () => z)"), "R"],
  ["J8 safe pass(skip, () => z)", handler("pass(skip, () => z)"), "ok"],
  ["J9 unsafe type renamed across barrels: D here is the leaf's function type", "source f := () => 0\naction install(h: D) { f := () => h }\neffect (n, f) { if ($0 < 4) { $1() } }\n<p>{n}</p>\n<button onClick={() => { install(inc) }}>x</button>", "W"],
];
for (const layout of ["source", "pkg"]) {
  const ws = mk(); let e;
  const from = layout === "pkg" ? ["t-leaf", "t-a", "t-b"] : ["./lib.rx", "./a.rx", "./b.rx"];
  if (layout === "pkg") e = build(ws, "t-leaf", leaf) ?? build(ws, "t-a", A.replaceAll("LEAF", "t-leaf"), ["t-leaf"]) ?? build(ws, "t-b", B.replaceAll("LEAF", "t-leaf"), ["t-leaf"]);
  else { write(path.join(ws, "lib.rx"), leaf); write(path.join(ws, "a.rx"), A.replaceAll("LEAF", "./lib.rx")); write(path.join(ws, "b.rx"), B.replaceAll("LEAF", "./lib.rx")); }
  if (e) { console.log(layout, e); continue; }
  for (const [id, b, want] of rows) {
    const app = `import { n, inc, reg } from "${from[1]}"\nimport type { D } from "${from[1]}"\nimport { run, skip, fwd, give, pass, m } from "${from[2]}"\nexport default component App() {\n${b}\n}\n`;
    const got = codes(ws, app).replaceAll("EFFECT_WRITES_OWN_SOURCE", "W").replaceAll("REGION_ESCAPE", "R");
    console.log((got === `rust ${want} | ref ${want}` ? "ok   " : "BAD  ") + layout.padEnd(7) + id + "  -> " + got + " (want " + want + ")");
  }
  if (!process.env.KEEP) rmSync(ws, { recursive: true, force: true });
}
