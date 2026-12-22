// node sig.mjs <file.rx> : print the crate's signature of one module (rxc conform)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const src = readFileSync(process.argv[2], "utf8");
const out = JSON.parse(execFileSync("/Users/thomas/dev/reactivescript/compiler/target/release/rxc", ["conform"], { input: JSON.stringify([{ id: "x", entry: "main.rx", files: { "main.rx": src } }]), maxBuffer: 1 << 26 }))[0];
console.log(Object.keys(out)); console.log((out.sigs ?? out.signatures ?? {})["main.rx"] ?? JSON.stringify(out).slice(0, 2000));
console.log(JSON.stringify((out.diags ?? []).map(d => [d.code, d.line])));
