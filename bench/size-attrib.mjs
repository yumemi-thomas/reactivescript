// Where a program's bytes are: each bench/size program built as bench/size.mjs builds it, with a source map, and every
// minified byte attributed to the module it came from and to the top-level declaration of that module that holds it
// (a function, a class, a `const`/`let`/`var` of the module's top), so that which helpers of the runtime and which parts
// of Solid a program reaches can be read, and set against its plain-Solid twin.
//
// Usage: node bench/size-attrib.mjs [program…] [--top n] [--json file]
//   program   names of bench/size.mjs's PROGRAMS (default: counter counter-solid rows rows-solid)
//   --top n   the n largest declarations of each module group (default 12)
//   --diff a,b  the declarations a holds that b does not, by module and name, largest first (repeatable)
// Needs what bench/size.mjs needs. Bytes are minified bytes (not gzip): gzip is held by bench/size.mjs.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { here, ws, workspace } from "./harness.mjs";
import { PROGRAMS, buildOne } from "./size.mjs";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** The top-level declaration of each line of a module's text: a line at column 0 that declares, and every line after it
 *  until the next. Good enough for Rolldown's and Solid's dist files, which are formatted with top-level code at column 0. */
function declsOf(text) {
  const lines = text.split("\n"), out = new Array(lines.length); let cur = "(top)";
  const re = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+([\w$]+)|class\s+([\w$]+)|(?:const|let|var)\s+(?:\{[^}]*\}|\[[^\]]*\]|([\w$]+)))/;
  lines.forEach((l, i) => { const m = re.exec(l); if (m) cur = m[1] ?? m[2] ?? m[3] ?? "(destructure)"; else if (/^(?:import|export)\b/.test(l)) cur = "(import/export)"; out[i] = cur; });
  return out;
}
/** A module's group: which package (and, for the runtime, which file of ref/compile it was in, by the comments Rolldown
 *  leaves in runtime/dist/web.js). */
function groupOf(src) {
  const s = src.replace(/\\/g, "/");
  const m = /@solidjs\/(signals|web)\/dist\/(?:prod\/)?(.*)$/.exec(s) ?? /solid-next\/packages\/(signals|web)\/dist\/(?:prod\/)?(.*)$/.exec(s);
  if (m) return `@solidjs/${m[1]}${m[1] === "signals" ? ":" + m[2] : ""}`;
  if (/solid-js\/dist\//.test(s) || /packages\/solid\/dist\//.test(s)) return "solid-js";
  if (/@reactivescript\/runtime\//.test(s) || /runtime\/dist\//.test(s)) return "rx runtime";
  if (/seroval/.test(s)) return "seroval";
  if (/node_modules/.test(s)) return s.split("node_modules/").pop().split("/").slice(0, s.includes("/@") ? 2 : 1).join("/");
  return "app";
}
/** runtime/dist/web.js's own file of each line: `// ../ref/compile/x.ts` comments. */
function rtFiles(text) {
  const out = []; let cur = "?";
  text.split("\n").forEach((l, i) => { const m = /^\/\/ \.\.\/ref\/compile\/(.*)$/.exec(l); if (m) cur = m[1]; out[i] = cur; });
  return out;
}

/** bytes by group, by group:declaration, from one dist (its .js and .js.map files). */
export function attribute(dist) {
  const byGroup = {}, byDecl = {}, cache = new Map();
  const info = file => {
    if (cache.has(file)) return cache.get(file);
    let text = ""; try { text = readFileSync(file, "utf8"); } catch {}
    const g = groupOf(file), v = { g, decls: declsOf(text), rt: g === "rx runtime" ? rtFiles(text) : null };
    cache.set(file, v); return v;
  };
  for (const f of readdirSync(dist).filter(f => f.endsWith(".js"))) {
    const code = readFileSync(path.join(dist, f), "utf8"), map = JSON.parse(readFileSync(path.join(dist, f + ".map"), "utf8"));
    const lines = code.split("\n"); const root = path.resolve(dist, map.sourceRoot ?? "");
    let src = 0, sline = 0;
    map.mappings.split(";").forEach((line, li) => {
      let col = 0; const segs = [];
      for (const seg of line.split(",")) {
        if (!seg) continue; const vals = []; let v = 0, sh = 0;
        for (const ch of seg) { const d = B64.indexOf(ch); v |= (d & 31) << sh; if (d & 32) sh += 5; else { vals.push(v & 1 ? -(v >> 1) : v >> 1); v = 0; sh = 0; } }
        col += vals[0]; if (vals.length > 1) { src += vals[1]; sline += vals[2]; }
        segs.push([col, vals.length > 1 ? src : -1, sline]);
      }
      segs.forEach(([c, s, sl], i) => {
        const end = i + 1 < segs.length ? segs[i + 1][0] : (lines[li] ?? "").length; const n = end - c;
        let g = "(unmapped)", d = "";
        if (s >= 0) { const file = path.resolve(root, map.sources[s]); const m = info(file); g = m.g; d = (m.rt ? m.rt[sl] + ":" : "") + (m.decls[sl] ?? "?"); }
        byGroup[g] = (byGroup[g] ?? 0) + n; const k = `${g}  ${d}`; byDecl[k] = (byDecl[k] ?? 0) + n;
      });
    });
  }
  return { byGroup, byDecl };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2); const opt = f => { const i = a.indexOf(f); return i < 0 ? null : a[i + 1]; };
  const top = Number(opt("--top") ?? 12), json = opt("--json");
  const diffs = a.flatMap((x, i) => a[i - 1] === "--diff" ? [x.split(",")] : []);
  const skip = new Set(a.flatMap((x, i) => ["--top", "--json", "--diff"].includes(x) ? [i, i + 1] : []));
  const names = a.filter((x, i) => !skip.has(i) && !x.startsWith("--"));
  const want = names.length ? names : [...new Set(["counter", "counter-solid", "rows", "rows-solid", ...diffs.flat()])];
  workspace();
  const req = createRequire(path.join(ws, "package.json"));
  const vite = await import(pathToFileURL(req.resolve("vite")).href);
  const solid = (await import(pathToFileURL(req.resolve("@solidjs/vite-plugin")).href)).default;
  const res = {};
  for (const n of want) {
    const p = PROGRAMS.find(p => p.name === n); if (!p) throw new Error(`no program ${n}`);
    await buildOne(p, vite, solid, { sourcemap: true });
    res[n] = attribute(path.join(here, ".out/size", n, "dist/assets"));
    const { byGroup, byDecl } = res[n], total = Object.values(byGroup).reduce((x, y) => x + y, 0);
    console.log(`\n${n}: ${total} minified bytes`);
    for (const [g, v] of Object.entries(byGroup).sort((x, y) => y[1] - x[1])) {
      console.log(`  ${g.padEnd(34)} ${String(v).padStart(7)}`);
      const ds = Object.entries(byDecl).filter(([k]) => k.startsWith(g + "  ")).sort((x, y) => y[1] - x[1]);
      if (g.startsWith("@solidjs/signals:") && ds.length <= 1) continue;
      for (const [k, v2] of ds.slice(0, top)) console.log(`      ${k.slice(g.length + 2).padEnd(40)} ${String(v2).padStart(6)}`);
    }
  }
  for (const [x, y] of diffs) {
    const A = res[x].byDecl, Bd = res[y].byDecl; let sum = 0; const rows = [];
    // Solid's modules: the same file and declaration; the runtime and the app have none in the twin
    for (const [k, v] of Object.entries(A)) { const d = v - (Bd[k] ?? 0); if (d > 0) { rows.push([k, d]); sum += d; } }
    console.log(`\n${x} − ${y}: ${sum} minified bytes ${x} holds more of`);
    const grp = {}; for (const [k, v] of rows) { const g = k.split("  ")[0]; grp[g] = (grp[g] ?? 0) + v; }
    for (const [g, v] of Object.entries(grp).sort((p, q) => q[1] - p[1])) {
      console.log(`  ${g.padEnd(34)} ${String(v).padStart(7)}`);
      for (const [k, v2] of rows.filter(([k]) => k.startsWith(g + "  ")).sort((p, q) => q[1] - p[1]).slice(0, top)) console.log(`      ${k.slice(g.length + 2).padEnd(40)} ${String(v2).padStart(6)}`);
    }
  }
  if (json) writeFileSync(json, JSON.stringify(res, null, 1));
}
