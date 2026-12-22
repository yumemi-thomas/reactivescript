// node tsc.cjs <set.cjs> [filter]: each case {id, files:{'main.rx':...}} through rx-tsc (strict, noImplicitAny off as the evidence's probe, and again with full strict) and rxc check.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path");
const repo = "/Users/thomas/dev/reactivescript";
const root = path.join(__dirname, "tsws");
const cases = require(path.resolve(process.argv[2]));
const filter = process.argv[3];
fs.rmSync(root, { recursive: true, force: true });
const nm = path.join(root, "node_modules");
fs.mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(nm, f), "dir");
fs.symlinkSync(path.join(repo, "runtime"), path.join(nm, "@reactivescript/runtime"), "dir");
for (const c of cases) {
  if (filter && !c.id.includes(filter)) continue;
  const ws = path.join(root, c.id.replace(/\W+/g, "-").slice(0, 60));
  fs.mkdirSync(ws, { recursive: true });
  for (const [f, t] of Object.entries(c.files)) fs.writeFileSync(path.join(ws, f), t);
  const res = [];
  for (const nia of [false, true]) {
    fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: nia, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include: ["*.rx"] }));
    const r = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js")], { cwd: ws, encoding: "utf8", timeout: 120000 });
    const out = r.stdout + r.stderr;
    res.push([...new Set([...out.matchAll(/\bTS(\d+)\b/g)].map(m => "TS" + m[1]))], [...new Set([...out.matchAll(/\b([A-Z][A-Z_]{4,})\b/g)].map(m => m[1]))]);
    if (process.env.VERBOSE) console.log(out.split("\n").map(l => "    " + l).join("\n"));
  }
  const k = spawnSync(repo + "/compiler/target/release/rxc", ["check", "--json", path.join(ws, "main.rx")], { encoding: "utf8" });
  let rx; try { rx = [...new Set((JSON.parse(k.stdout).diagnostics ?? []).map(d => d.code))]; } catch { rx = "CRASH"; }
  console.log(c.id.padEnd(64), "TS(strict,noImplicitAny off)", JSON.stringify(res[0]), "TS(strict)", JSON.stringify(res[2]), "rx-tsc RX", JSON.stringify(res[1]), "rxc", JSON.stringify(rx));
}
if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true });
