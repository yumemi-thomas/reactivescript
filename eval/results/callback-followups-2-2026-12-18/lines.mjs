// Depth refusals far past the limits: the same codes and lines from the crate and the reference? Run from the repository root.
import { execFileSync } from "node:child_process";
const root = process.cwd();
const { loadModules } = await import(root + "/ref/src/modules.ts");
const { checkModules } = await import(root + "/ref/src/check.ts");
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport fn apply(f: () => void) => f()\nexport fn defer(f: () => void) => () => f()\n";
const loop = (names, s) => `import { count, bump, apply, defer${names} } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
const fchain = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
const main = s => ({ "lib.rx": leaf, "main.rx": loop("", s) });
const closureChain = n => main(Array.from({ length: n }, (_, i) => i ? `let c${i} = (g: () => void) => c${i - 1}(g)` : `let c0 = (g: () => void) => g()`).join(";\n ") + `; c${n - 1}(bump)`);
const recs = n => ({ "lib.rx": `export fn f(p, on) {\n  a0 = p\n${Array.from({ length: n }, (_, i) => `  a${i + 1} = { x: a${i}, y: a${i} }\n`).join("")}  a${n}\n}\n`, "main.rx": `import { f } from "./lib.rx"\nexport default component App() {\n  x = f([1], true)\n  <p>{x ? "a" : "b"}</p>\n}\n` });
const cases = [];
for (const n of [129, 130, 200, 400, 1000, 3000]) cases.push(["fn chain " + n, { "lib.rx": leaf + fchain(n), "main.rx": loop(", h0", "h0(bump)") }]);
for (const n of [85, 86, 200, 1000]) cases.push(["closure chain " + n, closureChain(n)]);
for (const n of [128, 129, 200]) cases.push(["records " + n, recs(n)]);
for (const [id, files] of cases) {
  const c = { id, entry: "main.rx", files };
  const r = JSON.parse(execFileSync(root + "/compiler/target/release/rxc", ["conform"], { input: JSON.stringify([c]), maxBuffer: 1 << 28 }))[0];
  const rd = r.diags.map(d => `${d.code}@${d.file ?? ""}:${d.line}`).sort();
  let fd;
  try { fd = checkModules(loadModules(c.entry, f => c.files[f]), false).diags.map(d => `${d.code}@${d.file ?? ""}:${d.line}`).sort(); } catch (e) { fd = ["THROW " + e.message.slice(0, 80)]; }
  console.log((JSON.stringify(rd) === JSON.stringify(fd) ? "same " : "DIFF ") + id.padEnd(20) + " crate " + JSON.stringify(rd) + " ref " + JSON.stringify(fd));
}
