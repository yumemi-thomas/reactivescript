// The code examples of the packages' own documentation (re-check 10's A, 2026-12-05): each fenced block of JavaScript,
// TypeScript, JSX or TSX in the README (and docs/*.md) of every package the benchmark installs, and of the packages the
// reviews' fresh apps installed (r4–r10), written to ref/syntax/snippets.json — what ref/syntax/run.mjs reads the forms
// of. The packages' own text, not ours: an example is what a Solid developer copies from. Run once and committed (so CI
// reads no package); run again when the set of packages changes.
//   node ref/syntax/extract.mjs <node_modules dir>[=<package.json whose deps to take>] …
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const PER_PACKAGE = 6, MAX_LINES = 60, LANGS = new Set(["js", "jsx", "ts", "tsx", "javascript", "typescript", "mjs"]);
const seen = new Set(), out = [];
for (const arg of process.argv.slice(2)) {
  const [nm, pj] = arg.split("=");
  const names = pj ? Object.keys({ ...JSON.parse(readFileSync(pj, "utf8")).dependencies, ...JSON.parse(readFileSync(pj, "utf8")).devDependencies })
    : readdirSync(nm).flatMap(n => n.startsWith(".") ? [] : n.startsWith("@") ? readdirSync(path.join(nm, n)).map(m => `${n}/${m}`) : [n]);
  for (const name of names.sort()) {
    if (seen.has(name)) continue; seen.add(name);
    const dir = path.join(nm, name);
    const docs = ["README.md", "readme.md", "Readme.md", ...(existsSync(path.join(dir, "docs")) ? readdirSync(path.join(dir, "docs")).filter(f => f.endsWith(".md")).map(f => `docs/${f}`) : [])].filter(f => existsSync(path.join(dir, f)));
    let n = 0;
    for (const f of docs) for (const m of readFileSync(path.join(dir, f), "utf8").matchAll(/^```([\w-]*)[^\n]*\n([\s\S]*?)^```/gm)) {
      if (n >= PER_PACKAGE) break;
      const lang = m[1].toLowerCase(), code = m[2].replace(/\s+$/, "");
      if (!LANGS.has(lang) || !code || code.split("\n").length > MAX_LINES) continue;
      const key = code.replace(/\s+/g, " "); if (seen.has(key)) continue; seen.add(key);
      out.push({ pkg: name, doc: f, lang, code }); n++;
    }
  }
}
writeFileSync(path.join(here, "snippets.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`snippets: ${out.length} code blocks from ${new Set(out.map(x => x.pkg)).size} packages`);
