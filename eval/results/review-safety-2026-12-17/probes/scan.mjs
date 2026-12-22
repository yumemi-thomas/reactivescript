import { execFileSync } from "node:child_process"; import { readFileSync } from "node:fs";
const { parseProgram } = await import("/Users/thomas/dev/reactivescript/ref/src/parse.ts");
const corpus = new Map();
for (const f of execFileSync("rg", ["--files", "examples", "bench", "ports", "guide", "-g", "*.rx", "-g", "!*.d.rx", "-g", "!**/node_modules/**", "-g", "!**/.out/**", "-g", "!**/.cache/**"], { encoding: "utf8" }).trim().split("\n")) corpus.set(readFileSync(f, "utf8"), f);
for (const f of execFileSync("rg", ["--files", "scenarios", "guide", "spec", "-g", "*.md"], { encoding: "utf8" }).trim().split("\n")) { let i = 0; for (const m of readFileSync(f, "utf8").matchAll(/```rx[^\n]*\n([\s\S]*?)```/g)) corpus.set(m[1].replace(/^-- main\n/m, ""), f + "#" + i++); }
function each(x, fn) { if (x && typeof x === "object" && fn(x) !== false) for (const y of Object.values(x)) each(y, fn); }
let parsed = 0, waits = 0; const hits = [];
for (const [text, source] of corpus) { let prog; try { prog = parseProgram(text); } catch { continue; } parsed++;
  each(prog, c => { if (c.k !== "component") return; each([c.decls, c.view], a => { if (a.k === "component") return false; const body = a.k === "action" ? a.body : a.k === "fn" ? a.stmts : null; if (!body) return; let waited = false; const got = [];
    const walk = n => { if (!n || typeof n !== "object") return; if (Array.isArray(n)) return n.forEach(walk); if (n.k === "fn" || n.k === "action") return; if (n.k === "await") { walk(n.e); waited = true; return; }
      if (n.k === "call" && n.f?.k === "member" && n.f.o?.k === "id" && n.f.o.name === c.props) { walk(n.args); return; }
      if (n.k === "member" && n.o?.k === "id" && n.o.name === c.props) { if (waited) got.push(n.p); return; }
      for (const v of Object.values(n)) walk(v); };
    walk(body); if (waited) waits++; if (got.length) hits.push([source, c.name, [...new Set(got)].join(",")]); }); }); }
console.log({ sources: corpus.size, parsed, waits, bodiesReadingPropDataAfterWait: hits.length }); for (const h of hits.slice(0, 30)) console.log(h.join("  "));
