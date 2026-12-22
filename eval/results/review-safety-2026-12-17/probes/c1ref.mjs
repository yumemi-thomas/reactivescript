// the c1 table in the reference, against the crate
import { readFileSync } from "node:fs"; import { execFileSync } from "node:child_process";
import { loadModules } from "/Users/thomas/dev/reactivescript/ref/src/modules.ts"; import { checkModules } from "/Users/thomas/dev/reactivescript/ref/src/check.ts";
const src = readFileSync(new URL("./probes/c1.mjs", import.meta.url), "utf8").replace(/^import .*\n/, "");
const out = []; const chk = (n, files) => { out.push([n, files]); return { dir: "" }; }, clean = () => {};
new Function("chk", "clean", src)(chk, clean);
const rust = JSON.parse(execFileSync("/Users/thomas/dev/reactivescript/compiler/target/release/rxc", ["conform"], { input: JSON.stringify(out.map(([n, files]) => ({ entry: "main.rx", files, spa: true }))), maxBuffer: 1 << 26 }));
let bad = 0;
for (const [i, [n, files]] of out.entries()) { let ref; try { ref = checkModules(loadModules("main.rx", f => files[f]), true); } catch (e) { ref = { diags: [{ line: 0, msg: e.message }] }; } const a = (rust[i].diags ?? [{ line: 0, msg: rust[i].error }]).map(d => d.line + " " + (d.code ?? "") + d.msg), b = ref.diags.map(d => d.line + " " + (d.code ?? "") + d.msg); if (JSON.stringify(a) !== JSON.stringify(b)) { bad++; console.log("≠", n, "\n  R", a, "\n  T", b); } }
console.log(out.length, "checked", bad, "differ");
