import { proj, h } from "./lib.mjs"; import { execFileSync } from "node:child_process"; import { readFileSync } from "node:fs";
const dir = proj({ "host.js": "", "host.d.rx": "export fn cached(i: number): Promise<number>\nexport fn start(): cleanup () => void", "main.rx": readFileSync(process.argv[2], "utf8") });
const o = JSON.parse(execFileSync(h.rxc, ["app", dir + "/main.rx", "--target", process.argv[3] ?? "dom", "--spa"], { encoding: "utf8" }));
for (const m of Object.values(o.modules ?? { e: { code: JSON.stringify(o) } })) console.log(m.code);
