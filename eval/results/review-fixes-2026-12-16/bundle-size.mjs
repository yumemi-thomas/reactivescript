// What the ABI check adds to a program as it ships: every program compiled, bundled with its modules (the runtime and Solid
// left out) and minified.   node bundle-size.mjs <before checkout> <now checkout>
import { createRequire } from "node:module"; import { execFileSync, spawnSync } from "node:child_process"; import { gzipSync } from "node:zlib";
import { mkdtempSync, readdirSync, rmSync, existsSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
const [before, now] = process.argv.slice(2).map(p => path.resolve(p)); const { buildSync } = createRequire(path.join(now, "ref/package.json"))("esbuild");
const files = ["examples/todos.rx", "examples/shop/main.rx", "examples/notes/main.rx", "examples/ai2/tracker/main.rx", "examples/ai2/settings/main.rx"];
for (const f of files) { const out = { program: f };
  for (const [k, r] of [["before", before], ["now", now]]) { const d = mkdtempSync(path.join(tmpdir(), "rx-bundle-")); try {
    const p = spawnSync(path.join(r, "compiler/target/release/rxc"), ["compile", path.join(before, f), "--out", d, "--target", "dom"], { encoding: "utf8" }); if (p.status) { out[k] = "refused"; continue; }
    const js = readdirSync(d).filter(x => x.endsWith(".mjs")), entry = path.join(d, "main.mjs");
    const b = buildSync({ entryPoints: [entry], bundle: true, minify: true, write: false, format: "esm", logLevel: "silent", packages: "external", loader: { ".css": "empty" } }).outputFiles[0].contents;
    out.modules = js.length; out[k] = b.length; out["gz_" + k] = gzipSync(b).length; } catch (e) { out[k] = String(e.message).slice(0, 200); } finally { rmSync(d, { recursive: true, force: true }); } }
  console.log(JSON.stringify(out)); }
