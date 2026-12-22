// Signatures, written and read back (MO-3, MO-9b): what `build --lib` prints of a module is read by both compilers as the
// module itself. A seeded corpus of libraries whose exports call, hand on, keep, answer and make callbacks (what is given to
// a parameter, a wildcard write, a factory's parts, data and function types), each through two modules that re-export it
// under other names and give one's name to another. Of each program:
//   - a module known by its signature prints, through a re-export, the same rows as from source, by the crate and by ref/;
//   - printed again from what was read, the text is the same (a second generation says what the first did);
//   - an application gets the same verdict, lines and messages from the signatures as from the source;
// and the libraries are built as packages, two re-exporting ones installed after them, and the applications checked there.
// `emit() { listeners.forEach(l => { l() }) }` printed `writes(["*"])` and neither reader took it: `rxc check` passed and
// `rxc build --lib` failed (2026-12-19).
//   node compiler/test/roundtrip.mjs [--seed n] [--cases n]      (RXC=<binary>)
import assert from "node:assert/strict";
import { runCompiler } from "../../tooling/rx-language-server/src/rxc-process.js";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadModules } from "../../ref/src/modules.ts";
import { checkModules } from "../../ref/src/check.ts";
import { printSignature } from "../../ref/src/signature.ts";

const root = fileURLToPath(new URL("../..", import.meta.url)), bin = process.env.RXC ?? root + "compiler/target/release/rxc";
const arg = (name, d) => { const i = process.argv.indexOf(name); return i < 0 ? d : Number(process.argv[i + 1]); };
const seed = arg("--seed", 20261219), count = arg("--cases", 400);
let s = seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const chance = p => rnd() < p, pick = xs => xs[Math.floor(rnd() * xs.length)];

// what stands for a callable and for a value, from the parameters `o` and `f` and what the library declares
// (a fn and a closure of an equation call no action of the module: `pure`)
let pure = false;
const callee = d => d <= 0 ? pick(pure ? ["o", "f", "o.k"] : ["o", "f", "o.k", "invoke", "ignore", "keep"]) : pick([() => callee(0), () => `(c ? ${callee(d - 1)} : ${pure ? "f" : "ignore"})`, () => `${callee(d - 1)}(${value(d - 1)})`, () => `[${callee(d - 1)}][0]`, () => `o[c ? "a" : "b"]`])();
const value = d => d <= 0 ? pick(["f", "o", "bump", "poke", "0", "() => 0"]) : pick([() => value(0), () => `() => ${call(d - 1)}`, () => `{ k: ${value(d - 1)}, j: ${value(0)} }`, () => `[${value(d - 1)}]`, () => `(...gs) => gs[0]()`, () => `(g) => ${pick(["g()", "g", "0", "f(g)"])}`, () => call(d - 1)])();
const call = d => `${callee(d)}(${value(d)})`;
const body = () => Array.from({ length: pick([1, 1, 2]) }, () => pick([() => call(1), () => call(1), () => `slot := () => ${value(1)}`, () => "slot()", () => "listeners.forEach(l => { l() })", () => `listeners := ls => [...ls, ${pick(["f", "o.k", "bump"])}]`,
  () => "count := count + 1", () => `let r = () => ${call(0)}; r()`, () => `if (c) { ${call(0)} }`, () => `[1].forEach(() => ${call(0)})`])()).join("; ");
const type = () => pick(["{ id: string }", "() => void", "string[]", "{ name: string }", "{ k: () => void; id: string }", "{ at: Date; tag?: 'a' | 'b' }", "Partial<{ id: string }>", "Record<string, number>", "[number, string]", "unknown"]);
const inFn = f => { pure = true; try { return f(); } finally { pure = false; } };
const makes = {
  action: n => `export action ${n}(o: any, f: any, c: boolean) { ${body()} }`,
  answers: n => `export action ${n}(o: any, f: any, c: boolean) { return ${value(1)} }`,
  fn: n => inFn(() => `export fn ${n}(o: any, f: any, c: boolean) => ${pick([() => call(1), () => value(2)])()}`),
  closure: n => inFn(() => `export ${n} = (o: any, f: any, c: boolean) => ${call(1)}`),
  record: n => `export ${n} = { k: ${pick(["bump", "poke", "invoke", "(g) => g()"])}, j: ${value(0).replace(/^[fo]$/, "keep")} }`,
  typed: n => `export fn ${n}<T>(x: T, d: ${type()}): T => x`,
  factory: n => `export fn ${n}(f: any) {\n  source n := 0\n  source m := 0\n  action up() { ${pick(["n := n + 1", "m := n", "f(up)", "count := count + 1", "f()"])} }\n  { n, up, twice: ${pick(["n * 2", "m", "n + m"])}, own: { n, up } }\n}`,
};
const base = `export source count := 0
export source other := 0
source slot := () => 0
source listeners: any[] := []
export action bump() { count := count + 1 }
export action poke() { other := other + 1 }
export action ignore(f: any) { }
export action invoke(f: any) { f() }
export action keep(f: any) { slot := () => f }
export action listen(l: any) { listeners := ls => [...ls, l] }
export action emit() { listeners.forEach(l => { l() }) }
`;
const fixed = ["count", "other", "bump", "poke", "ignore", "invoke", "keep", "listen", "emit"];
const given = () => pick(["invoke, bump, true", "ignore, poke, true", "(g) => 0, () => 0, true"]);
const uses = { action: n => `${n}(${given()})`, answers: n => `${n}(${given()})`, fn: n => `let x = ${n}(${given()})`, closure: n => `${n}(${given()})`, record: n => `${n}.k(${pick(["bump", "poke"])})`, typed: n => `let x = ${n}(0, null)`, factory: null };
/** A library, and an application that imports each export by the name the last module gives it. */
const program = () => {
  const kinds = Array.from({ length: 3 }, () => pick(Object.keys(makes))), names = kinds.map((k, i) => k + i), T = [type(), type()];
  const lib = base + kinds.map((k, i) => makes[k](names[i])).join("\n") + `\nexport type D = ${T[0]}\nexport type H = ${T[1]}\n`;
  // the first module renames each, the second gives the types each other's name and one export's name to another
  const [a, b] = [names[0], names[1]], last = [...fixed, ...names];
  const one = f => `export { ${fixed.join(", ")}, ${names.map(n => `${n} as ${n}_`).join(", ")} } from "${f}"\nexport type { D as H, H as D } from "${f}"\n`;
  const two = f => `export { ${fixed.join(", ")}, ${a}_ as ${b}, ${b}_ as ${a}, ${names[2]}_ as ${names[2]} } from "${f}"\nexport type { D, H } from "${f}"\n`;
  const kindOf = { [a]: kinds[1], [b]: kinds[0], [names[2]]: kinds[2] };
  const effects = names.filter(n => uses[kindOf[n]]).map(n => `  effect (count) { if ($0 < 4) { ${uses[kindOf[n]](n)} } }`);
  const made = names.filter(n => kindOf[n] === "factory").map(n => `  m${n} = ${n}(ignore)\n  effect (m${n}.twice) { if ($0 < 4) { m${n}.up() } }`);
  const main = f => `import { ${last.join(", ")} } from "${f}"\nimport type { D, H } from "${f}"\nsource d: D | null := null\nsource h: H | null := null\nexport action set(x: D, y: H) { d := () => x; h := () => y }\nexport default component App() {\n${[...effects, ...made].join("\n")}\n${chance(0.4) ? "  effect (count, d, h) { if ($0 < 4) { let a: any = $1; a?.k?.(); let b: any = $2; b?.() } }\n" : ""}${chance(0.3) ? "  effect (count) { if ($0 < 4) { emit() } }\n" : ""}  <p>{count}</p>\n}\n`;
  const text = main("FROM");
  return { lib, one, two, main: f => text.replaceAll('"FROM"', JSON.stringify(f)) };
};
const ask = rs => JSON.parse(runCompiler(bin, ["conform"], { input: JSON.stringify(rs), maxBuffer: 1 << 30, timeout: 110_000 }));
const reference = (entry, files) => { try { const r = checkModules(loadModules(entry, f => files[f]), false); return { diags: r.diags, sigs: Object.fromEntries([...r.sigs].map(([f, sig]) => [f, printSignature(sig)])) }; } catch (e) { return { error: e.message }; } };
/** The rows; where an export was first written is known only from its source (line 0 otherwise). */
const rows = sig => sig.replace(/^(origin \[.*),\d+\]$/gm, "$1]");
const says = ds => ds.map(d => [d.file, d.line, d.code, d.msg]);

const programs = Array.from({ length: count }, program);
const source = programs.map(p => ({ "lib.rx": p.lib, "one.rx": p.one("./lib.rx"), "two.rx": p.two("./one.rx"), "main.rx": p.main("./two.rx") }));
const first = ask(source.map((files, i) => ({ id: String(i), entry: "main.rx", files })));
let left = 0, wild = 0, refused = 0;
const second = [];
for (const [i, files] of source.entries()) {
  const r = first[i], ref = reference("main.rx", files);
  assert.equal(r.error ?? r.panic, undefined, `${r.error ?? r.panic}\n${files["lib.rx"]}`); assert.equal(ref.error, undefined, files["lib.rx"]);
  assert.deepEqual(says(r.diags), says(ref.diags), files["lib.rx"]);
  for (const f of ["lib.rx", "one.rx", "two.rx"]) assert.equal(r.sigs[f], ref.sigs[f], files["lib.rx"]);
  // a library that is refused on its own prints no package
  if (r.diags.some(d => d.file !== "main.rx")) { left++; if (process.env.VERBOSE) console.log(r.diags.filter(d => d.file !== "main.rx").map(d => d.code + " " + files["lib.rx"].split("\n")[d.line - 1]).join("\n")); continue; }
  if (r.sigs["two.rx"].includes('writes(["*"])')) wild++;
  if (r.diags.length) refused++;
  const printed = Object.fromEntries(["lib", "one", "two"].map(f => [f + ".d.rx", r.sigs[f + ".rx"]]));
  second.push({ i, r, files: { ...printed, "main.rx": files["main.rx"] } });
  // each barrel over a printed module is a module still: what it prints of what it read is what it printed from source
  second.push({ i, r, again: "one.rx", files: { "lib.d.rx": printed["lib.d.rx"], "one.rx": files["one.rx"], "main.rx": 'export { count } from "./one.rx"\n' } });
  second.push({ i, r, again: "two.rx", files: { "lib.d.rx": printed["lib.d.rx"], "one.d.rx": printed["one.d.rx"], "two.rx": files["two.rx"], "main.rx": 'export { count } from "./two.rx"\n' } });
}
const back = ask(second.map((x, i) => ({ id: String(i), entry: "main.rx", files: x.files })));
for (const [i, { r, again, files }] of second.entries()) {
  const ref = reference("main.rx", files), why = source[second[i].i]["lib.rx"];
  assert.equal(back[i].error ?? back[i].panic, undefined, `${back[i].error ?? back[i].panic}\n${why}`); assert.equal(ref.error, undefined, `${ref.error}\n${why}`);
  if (again) { assert.equal(back[i].sigs[again], ref.sigs[again], why); assert.equal(rows(ref.sigs[again]), rows(r.sigs[again]), why); }
  else { assert.deepEqual(says(back[i].diags), says(r.diags), why); assert.deepEqual(says(ref.diags), says(r.diags), why); }
}
assert.ok(wild > count / 8 && refused > count / 8 && count - left - refused > count / 8 && left < count / 3, `the corpus says too little: ${wild} with a wildcard write, ${refused} refused, ${left} left out`);

// The same libraries as packages, each installed under two that re-export it.
const ws = realpathSync(mkdtempSync(path.join(tmpdir(), "rx-roundtrip-")));
try {
  const write = (f, text) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };
  const modules = path.join(ws, "node_modules");
  mkdirSync(modules);
  for (const name of ["@solidjs", "solid-js", "seroval", "seroval-plugins", "tsrs"]) symlinkSync(path.join(root, name === "tsrs" ? "ref" : "runtime", "node_modules", name), path.join(modules, name));
  const build = (name, src, dep) => {
    const dir = path.join(ws, "build", name);
    write(path.join(dir, "package.json"), JSON.stringify({ name, type: "module", version: "1.0.0", files: ["dist"], dependencies: dep ? { [dep]: "*" } : {}, peerDependencies: { "@solidjs/web": "*" },
      exports: { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
    write(path.join(dir, "src/index.rx"), src);
    const r = spawnSync(bin, ["build", "--lib", dir], { encoding: "utf8", cwd: ws, timeout: 60_000 });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}\n${src}`);
    for (const f of ["package.json", "dist"]) cpSync(path.join(dir, f), path.join(modules, name, f), { recursive: true });
  };
  const kept = second.filter(x => !x.again), step = Math.max(1, Math.floor(kept.length / 12));
  let built = 0;
  for (let k = 0; k < kept.length && built < 12; k += step, built++) {
    const { i, r } = kept[k], p = programs[i], [leaf, one, two] = ["leaf", "one", "two"].map(n => `rt-${n}-${i}`);
    build(leaf, p.lib); build(one, p.one(leaf), leaf); build(two, p.two(one), one);
    write(path.join(ws, `app${i}.rx`), p.main(two));
    const said = JSON.parse(spawnSync(bin, ["check", "--json", path.join(ws, `app${i}.rx`)], { encoding: "utf8", timeout: 60_000 }).stdout).diagnostics;
    assert.deepEqual(said.map(d => [d.line, d.code]), r.diags.map(d => [d.line, d.code]), p.lib);
  }
  console.log(`✓ seed ${seed}: ${count - left} libraries read back from their signatures as from source, through two renaming re-exports, by both compilers (${wild} with a wildcard write, ${refused} applications refused, ${left} libraries refused on their own); ${built} of them built and installed as three packages`);
} finally { rmSync(ws, { recursive: true, force: true }); }
