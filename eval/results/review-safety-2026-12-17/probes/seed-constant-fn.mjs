import { execFileSync } from "node:child_process";
import { loadModules } from "/Users/thomas/dev/reactivescript/ref/src/modules.ts"; import { checkModules } from "/Users/thomas/dev/reactivescript/ref/src/check.ts";
const head = 'source s := 1\nfn three() => 3\nfn reads() => s\nfn sum(n: number) => n + three()\nfn loop1() => loop2()\nfn loop2() => loop1()\nfn viaS(n: number) => n + reads()\nfn local() => s + 1\n';
const cases = ['k = three()', 'k = three() + 1', 'k = reads()', 'k = sum(1)', 'k = loop1()', 'k = viaS(2)', 'k = sum(s)', 'fn mine() => 4\n  k = mine()', 'fn mine() => s\n  k = mine()', 'p = 2\n  fn mine() => p\n  k = mine()', 'k = local()'];
const progs = cases.map(c => ({ entry: "main.rx", spa: true, files: { "main.rx": head + `export default component App() {\n  ${c}\n  source z := k\n  <p>{z}</p>\n}\n` } }));
const rust = JSON.parse(execFileSync("/Users/thomas/dev/reactivescript/compiler/target/release/rxc", ["conform"], { input: JSON.stringify(progs), maxBuffer: 1 << 26 }));
for (const [i, p] of progs.entries()) {
  let ref; try { ref = checkModules(loadModules("main.rx", f => p.files[f]), true).diags.map(d => d.code).join(" "); } catch (e) { ref = "throw " + e.message; }
  const r = (rust[i].diags ?? []).map(d => d.code).join(" ") || rust[i].error || "";
  console.log(JSON.stringify(cases[i]).padEnd(40), "rust:", r || "ok", "| ref:", ref || "ok");
}
