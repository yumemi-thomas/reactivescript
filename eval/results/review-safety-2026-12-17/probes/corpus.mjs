// measure: each program of the corpus and each .rx on disk, for one code
import { readFileSync, existsSync, statSync } from "node:fs"; import { execFileSync } from "node:child_process"; import path from "node:path";
import { loadModules } from "/Users/thomas/dev/reactivescript/ref/src/modules.ts"; import { checkModules } from "/Users/thomas/dev/reactivescript/ref/src/check.ts";
const codes = process.argv[3].split(","); const seen = new Set(); let n = 0, fail = 0;
const tell = (id, files, entry, read) => { let r; try { r = checkModules(loadModules(entry, read)); } catch (e) { fail++; return; } n++; for (const d of [...r.diags, ...r.advice]) if (codes.includes(d.code)) { const f = d.file ?? entry; const t = read(f); const k = t + d.line + d.msg; if (seen.has(k)) continue; seen.add(k); console.log(id, f + ":" + d.line, d.code, d.msg.slice(0, 130), "|", (t ?? "").split("\n")[d.line - 1]?.trim().slice(0, 170)); } };
for (const p of JSON.parse(readFileSync(process.argv[2], "utf8"))) tell(p.id, p.files, p.entry, f => p.files[f]);
process.chdir("/Users/thomas/dev/reactivescript");
const disk = p => existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
for (const f of execFileSync("rg", ["--files", "examples", "bench", "ports", "packages", "compiler/test", "-g", "*.rx", "-g", "!*.d.rx", "-g", "!**/node_modules/**", "-g", "!**/.out/**"], { encoding: "utf8" }).trim().split("\n")) tell("disk", null, f, disk);
console.log({ checked: n, fail, found: seen.size });
