// ONLY=rust: the crate alone (while the reference is being changed). Both checkers on a case set, locally and through a two.rx barrel: node try.mjs <set>.mjs [filter]. A set default-exports
// [{id, leaf, body, want, names, types?, top?, localOnly?, importOnly?}] (types: re-exported and imported with `export type`/`import type`) (top: declarations of the main module, before its App). ROOT=<checkout> picks the reference, RXC=<binary> the crate (default: this checkout). Copied from eval/results/callback-followups-2-2026-12-18 (2026-12-18, follow-ups 3: ONLY=rust, importOnly, and a set may be a path).
import { execFileSync } from "node:child_process";
const root = process.env.ROOT ?? new URL("../../../..", import.meta.url).pathname.replace(/\/$/, "");
const { loadModules } = await import(root + "/ref/src/modules.ts");
const { checkModules } = await import(root + "/ref/src/check.ts");
const bin = process.env.RXC ?? root + "/compiler/target/release/rxc";
const defs = (await import(process.argv[2].startsWith("/") ? process.argv[2] : new URL(process.argv[2], import.meta.url).href)).default;
const filter = process.argv[3];
const cases = [];
for (const d of defs) {
  if (filter && !d.id.includes(filter)) continue;
  const app = (d.top ? "\n" + d.top : "") + "\nexport default component App() {\n" + d.body + "\n}";
  const names = d.names.join(", ");
  if (!d.importOnly) cases.push({ id: "local " + d.id, entry: "main.rx", files: { ...(d.files ?? {}), "main.rx": d.leaf + app }, want: d.want });
  const types = d.types?.length ? d.types.join(", ") : "";
  if (!d.localOnly) cases.push({ id: "import " + d.id, entry: "main.rx", files: { ...(d.files ?? {}), "main.rx": (d.leaf.includes("./host.js") ? `import { later } from "./host.js"\n` : "") + `import { ${names} } from "./two.rx"` + (types ? `\nimport type { ${types} } from "./two.rx"` : "") + app, "lib.rx": d.leaf, "two.rx": `export { ${names} } from "./lib.rx"` + (types ? `\nexport type { ${types} } from "./lib.rx"` : "") }, want: d.want });
}
let bad = 0;
for (const c of cases) {
  let t = Date.now(), rust, ref;
  try { rust = JSON.parse(execFileSync(bin, ["conform"], { input: JSON.stringify([c]), maxBuffer: 1 << 26, timeout: 30000 }))[0]; rust = rust.error ?? rust.panic ?? [...new Set(rust.diags.map(d => d.code))].sort(); }
  catch (e) { rust = "CRASH " + String(e.message).slice(0, 80); }
  const rt = Date.now() - t; t = Date.now();
  if (process.env.ONLY === "rust") ref = c.want; else try { ref = [...new Set(checkModules(loadModules(c.entry, f => c.files[f]), false).diags.map(d => d.code))].sort(); } catch (e) { ref = "THROW " + String(e.message).slice(0, 120); }
  const ft = Date.now() - t;
  const ok = JSON.stringify(rust) === JSON.stringify(c.want) && JSON.stringify(ref) === JSON.stringify(c.want);
  if (!ok) bad++;
  console.log((ok ? "ok   " : "BAD  ") + c.id.padEnd(60) + " rust " + JSON.stringify(rust) + ` ${rt}ms ref ` + JSON.stringify(ref) + ` ${ft}ms` + (ok ? "" : " want " + JSON.stringify(c.want)));
}
console.log(bad + " bad of " + cases.length);
