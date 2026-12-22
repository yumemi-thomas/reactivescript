// TY: every scenario's program, projected to TSX (types/project.ts) and checked by TypeScript with Solid's JSX types.
// A program the checker accepts must type-check; a rejected variant `-- reject: TS2322` must fail with that code, on its
// `.rx` line. One TypeScript program holds every projection, so the libraries are read once.
// node --experimental-strip-types types/run.ts [filter]      DEBUG=1 prints each projection with its errors
// RX_CRATE=1: the projection is the crate's (`rxc project`, compiler/), not types/project.ts's (CP-5)
import { runCompiler } from "../../tooling/rx-language-server/src/rxc-process.js";
import { API, flattenDiagnosticMessage, type Diagnostic } from "tsrs/sync";
import { version } from "tsrs";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, join } from "node:path";
import { parseScenario, moduleSet, type Scenario } from "../src/scenario.ts";
import { checkModules } from "../src/check.ts";
import { projectModules, PRELUDE, type Projected } from "./project.ts";
import { existsSync } from "node:fs";
import { loadModules } from "../src/modules.ts";

const rxc = fileURLToPath(new URL("../../compiler/target/release/rxc", import.meta.url));
/** RX_CRATE=1: the crate's projection of the program, read from the same files ref/ reads. */
function crateProjection(sc: Scenario, src: string): Projected[] {
  const files: Record<string, string> = {};
  const read = (p: string) => { const s = p === sc.entry ? src : sc.modules.get(p) ?? (existsSync(p) ? readFileSync(p, "utf8") : undefined); if (s !== undefined) files[p] = s; return s; };
  loadModules(sc.entry, read);
  const out = JSON.parse(runCompiler(rxc, ["project"], { input: JSON.stringify([{ id: 0, entry: sc.entry, files }]), maxBuffer: 1 << 28 }));
  return out.programs[0].files;
}

const out = fileURLToPath(new URL("../.types/", import.meta.url)); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const opts = {
  jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, useUnknownInCatchVariables: false,
  target: "es2022", module: "esnext", moduleResolution: "bundler", allowImportingTsExtensions: true,
  noEmit: true, skipLibCheck: true, lib: ["es2022", "dom", "esnext"], types: [], moduleDetection: "force",
  // G9 split: every root is an RX module's projection, so it reads a split package's named projection, as rx-tsc and the
  // editor do (a package row's `rx-projection` condition; `types` is JavaScript's view, the factory only)
  customConditions: ["rx-projection"],
};
type Unit = { sc: string; title: string; expect: string | null; dir: string; files: Map<string, Projected> };
const units: Unit[] = [];
const filter = process.argv[2];
const sdir = new URL("../../scenarios/", import.meta.url);
let seq = 0;
const refused: string[] = [];
function add(sc: Scenario, title: string, src: string, expect: string | null) {
  let set; try { set = moduleSet(sc, src); } catch (e) { if (expect !== null) refused.push(`${sc.name} ${title}: does not load (${(e as Error).message})`); return; }
  const checked = checkModules(set).diags;
  // the checker refused it: no types are asked. A `types` variant must reach the type layer, or it tests nothing (2026-12-13:
  // one written with an unbound instantiating call was skipped without a word).
  if (checked.length) { if (expect !== null) refused.push(`${sc.name} ${title}: refused by the checker (${checked.map(d => d.code).join(", ")}), so its type error is never asked`); return; }
  const dir = join(out, `${sc.name}.${seq++}`); const root = dirname(set.entry.startsWith("/") ? set.entry : "/" + set.entry);
  const files = new Map<string, Projected>();
  for (const p of process.env.RX_CRATE ? crateProjection(sc, src) : projectModules(set)) {
    const rel = relative(root, p.path.startsWith("/") ? p.path : "/" + p.path); const f = join(dir, rel);
    mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, p.code); files.set(f, p);
  }
  for (const [p, text] of sc.modules) if (/(^|\/)node_modules\/.*package\.json$|\.d\.[cm]?ts$/.test(p)) { const f = join(dir, relative(root, p.startsWith("/") ? p : "/" + p)); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); }   // Package metadata and real TypeScript declarations for overlays
  writeFileSync(join(dir, "__prelude.ts"), PRELUDE);
  units.push({ sc: sc.name, title, expect, dir, files });
}
for (const f of readdirSync(sdir).filter(f => f.endsWith(".md") && f !== "TEMPLATE.md" && !f.startsWith("OPEN-") && (!filter || f.includes(filter))).sort()) {
  const sc = parseScenario(f.replace(/\.md$/, ""), readFileSync(new URL(f, sdir), "utf8"), fileURLToPath(sdir));
  add(sc, "Program", sc.program, null);
  for (const t of sc.tables) if (t.program) add(sc, t.title, t.program, null);
  for (const rj of sc.rejected) if (rj.types) add(sc, `types ${rj.rule}`, rj.program, rj.rule);
}
const roots = units.flatMap(u => [...u.files.keys()].filter(f => f.endsWith(".tsx")));
const t0 = Date.now();
const api = new API({ cwd: out });
const byFile = new Map<string, Diagnostic[]>();
try {
  const config = api.parseJsonConfigFileContent({ compilerOptions: opts, files: roots }, { configDirectory: out });
  const prog = api.createSnapshot({ createPrograms: [{ rootFiles: roots, compilerOptions: config.options }] }).operation.createdPrograms[0];
  const diags = [...config.errors, ...prog.getConfigFileParsingDiagnostics(), ...prog.getProgramDiagnostics(),
    ...prog.getGlobalDiagnostics(), ...prog.getSyntacticDiagnostics(), ...prog.getSemanticDiagnostics()];
  for (const d of diags) {
    const key = d.fileName ?? "(global)";
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key)!.push(d);
  }
} finally { api.close(); }
let pass = 0, fail = 0;
const scenarios = new Map<string, string[]>();
for (const u of units) {
  const got: string[] = [];
  for (const [f, p] of u.files) for (const d of byFile.get(f) ?? []) {
    const line = d.startPosition?.line ?? 0;
    const msg0 = flattenDiagnosticMessage(d, " "); const own = /"(WIRE_VALUE|MISSING_AWAIT): ([^"]*)"/.exec(msg0);   // a rule the projection states as a type
    if (own) { got.push(`${own[1]} ${p.rx.split("/").pop()}:${p.lines[line] ?? "?"}: ${own[2]}`); continue; }
    got.push(`TS${d.code} ${p.rx.split("/").pop()}:${p.lines[line] ?? "?"}: ${flattenDiagnosticMessage(d, " ").slice(0, Number(process.env.MSG ?? 220))}`);
    if (process.env.DEBUG) console.log(`--- ${f}\n${p.code.split("\n").map((l, i) => `${String(i + 1).padStart(3)}${i === line ? ">" : " "} ${l}`).join("\n")}`);
  }
  const lines = scenarios.get(u.sc) ?? []; scenarios.set(u.sc, lines);
  if (u.expect === null) { if (got.length) { fail++; lines.push(`  ✗ ${u.title}: ${got.join("\n      ")}`); } else { pass++; lines.push(`  ✓ ${u.title}: types check`); } }
  else { const hit = got.find(g => g.startsWith(u.expect! + " ")); if (hit) { pass++; lines.push(`  ✓ ${u.title}: ${hit}`); } else { fail++; lines.push(`  ✗ ${u.title}: expected ${u.expect}, got ${got.join(" | ") || "no error"}`); } }
}
for (const r of refused) { fail++; console.log(`✗ ${r}`); }
for (const d of byFile.get("(global)") ?? []) { fail++; console.log(`✗ global: TS${d.code} ${flattenDiagnosticMessage(d, " ")}`); }
for (const [sc, lines] of scenarios) { console.log(`${lines.some(l => l.includes("✗")) ? "FAIL" : "PASS"} ${sc}`); for (const l of lines) console.log(l); }
console.log(`\n${pass} pass, ${fail} fail (tsrs ${version}, ${roots.length} projected modules${process.env.RX_CRATE ? " from the crate" : ""}, ${Date.now() - t0} ms)`);
process.exit(fail ? 1 : 0);
