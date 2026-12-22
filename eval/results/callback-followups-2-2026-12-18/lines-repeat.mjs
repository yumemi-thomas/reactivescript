// The line each build gives for a fn chain far past CP-9b's limit, 15 runs each. From the repository root: node lines-repeat.mjs <rxc>
import { execFileSync } from "node:child_process";
const bin = process.argv[2];
const leaf = "export source count := 0\nexport action bump() { count := count + 1 }\nexport fn apply(f: () => void) => f()\nexport fn defer(f: () => void) => () => f()\n";
const app = s => `import { count, bump, apply, defer, h0 } from "./lib.rx"\nexport default component App() {\n  effect (count) { if ($0 < 4) { ${s} } }\n  <p>{count}</p>\n}\n`;
const fns = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
const seen = {};
for (const n of [200, 400, 1000]) for (let k = 0; k < 15; k++) {
  const [r] = JSON.parse(execFileSync(bin, ["conform"], { input: JSON.stringify([{ id: "x", entry: "main.rx", files: { "lib.rx": leaf + fns(n), "main.rx": app("h0(bump)") } }]), maxBuffer: 1 << 28 }));
  const key = n + " " + r.diags.map(d => d.line).join(",");
  seen[key] = (seen[key] ?? 0) + 1;
}
console.log(JSON.stringify(seen));
