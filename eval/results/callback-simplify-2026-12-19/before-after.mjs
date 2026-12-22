// before-after.mjs <rxc> <ref root> <out.json>: the programs of compiler/test/callbacks.mjs, local and through two
// re-exporting modules, under one build of the crate and one copy of ref/: what each says beside what is wanted.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import rows from "../../../compiler/test/callbacks.mjs";
const [rxc, refRoot, out] = process.argv.slice(2).map(p => path.resolve(p));
const { loadModules } = await import(refRoot + "/ref/src/modules.ts"), { checkModules } = await import(refRoot + "/ref/src/check.ts");
const codes = ds => [...new Set(ds.map(d => d.code))].sort();
const programs = rows.flatMap(({ id, lib, names, types = [], top = "", body, files = {}, want }) => {
  const app = `${top}\nexport default component App() {\n${body}\n}\n`;
  const from = (word, f) => `${word} { ${names.join(", ")} } from "${f}"\n` + (types.length ? `${word} type { ${types.join(", ")} } from "${f}"\n` : "");
  return [{ id: "local " + id, files: { ...files, "main.rx": lib + app }, want },
    { id: "import " + id, files: { ...files, "main.rx": from("import", "./two.rx") + app, "lib.rx": lib, "one.rx": from("export", "./lib.rx"), "two.rx": from("export", "./one.rx") }, want }];
});
const rust = JSON.parse(execFileSync(rxc, ["conform"], { input: JSON.stringify(programs.map(p => ({ id: p.id, entry: "main.rx", files: p.files }))), maxBuffer: 1 << 28 }));
const result = programs.map((p, i) => {
  let ref; try { ref = codes(checkModules(loadModules("main.rx", f => p.files[f]), false).diags); } catch (e) { ref = [e.code ?? "ERROR " + e.message]; }
  return { id: p.id, want: p.want, rxc: rust[i].diags ? codes(rust[i].diags) : [rust[i].code ?? "ERROR"], ref };
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tally = (who, f) => result.filter(r => f(r[who], r.want)).length;
for (const who of ["rxc", "ref"])
  console.log(who, result.length, "programs;", tally(who, (g, w) => w.length && !g.some(c => w.includes(c))), "unsafe accepted;", tally(who, (g, w) => !w.length && g.length), "valid refused;", tally(who, (g, w) => !same(g, w)), "not as wanted");
writeFileSync(out, JSON.stringify(result.filter(r => !same(r.rxc, r.want) || !same(r.ref, r.want)), null, 1) + "\n");
