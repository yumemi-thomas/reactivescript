// Batch 3: across modules — `mutates` summaries, identity through a module, bounded nested exports, unrelated fields.
const API = ["export error Refused", "export fn save(name: string): Promise<void> rejects(Refused)", "export fn quiet(name: string): Promise<void>",
  "export const roles: string[]", "export fn log(msg: string): void"].join("\n");
const IMPORTS = `import { save, quiet, roles, log } from "./api.js"`;
const app = (body, imports = "", before = "") => `${IMPORTS}\n${imports}\n${before}export default component App(props: { flags: boolean[] }) {\n  source note := ""\n  source on := true\n  source src := ["s"]\n  ${body}\n}\n`;
const handler = (stmts) => `<button onClick={() => { ${stmts}; note := "x" }}>{note}</button>`;
const D = "REJECTION_DROPPED", M = "MUTATION_IN_PLACE", OK = "accepted";
const names = (lib) => [...lib.matchAll(/export (?:fn )?(\w+)/g)].map(m => m[1]).join(", ");
// lib: the text of lib.rx (after the imports); use: an expression in the view (W-1a on roles) or statements in a handler
const xv = (lib, use, want, tag = "") => ({ id: `[view${tag}] ${lib.replace(/\n/g, " ; ")}  ::  ${use}`, want, files: { "/app/api.d.rx": API, "/app/lib.rx": `${IMPORTS}\n${lib}\n`, "/app/main.rx": app(`<p>{${use}}</p>`, `import { ${names(lib)} } from "./lib.rx"`) } });
const xh = (lib, stmts, want, tag = "") => ({ id: `[handler${tag}] ${lib.replace(/\n/g, " ; ").slice(0, 160)}  ::  ${stmts}`, want, files: { "/app/api.d.rx": API, "/app/lib.rx": `${IMPORTS}\n${lib}\n`, "/app/main.rx": app(handler(stmts), `import { ${names(lib)} } from "./lib.rx"`) } });
// the same fn in the module itself (a local fn), as a control of the module boundary
const lv = (fn, use, want) => ({ id: `[view local] ${fn.replace(/\n/g, " ; ")}  ::  ${use}`, want, files: { "/app/api.d.rx": API, "/app/main.rx": app(`<p>{${use}}</p>`, "", fn.replace(/export /g, "") + "\n") } });
const both = (lib, use, want) => [xv(lib, use, want), lv(lib, use, want)];

const grid = (K, J, leaf, bad, badAt = [7, 13]) => `{ ${Array.from({ length: K }, (_, k) => `k${k}: { ${Array.from({ length: J }, (_, j) => `j${j}: ${k === badAt[0] && j === badAt[1] ? bad : leaf}`).join(", ")} }`).join(", ")} }`;
const wideRec = (n, leaf, bad) => `{ ${Array.from({ length: n }, (_, i) => `f${i}: ${leaf}`).join(", ")}, bad: ${bad} }`;
const chain = (n, inner) => { let s = inner; for (let i = 0; i < n; i++) s = `{ a: ${s} }`; return s; };
const path = (n) => Array.from({ length: n }, () => ".a").join("");
const unrelated = (n) => Array.from({ length: n }, (_, i) => `u${i}: { a: { b: quiet, c: [quiet] } }`).join(", ");

export default [
  // --- false `mutates`: a copy is changed, never the argument
  ...both(`export fn sorted(xs) => xs.slice().sort()`, `sorted(roles).join(",")`, OK),
  ...both(`export fn sorted(xs) => [...xs].sort()`, `sorted(roles).join(",")`, OK),
  ...both(`export fn sorted(xs) => xs.toSorted()`, `sorted(roles).join(",")`, OK),
  ...both(`export fn sorted(xs) => xs.filter(x => x).reverse()`, `sorted(roles).join(",")`, OK),
  ...both(`export fn sorted(xs) => xs.concat().reverse()`, `sorted(roles).join(",")`, OK),
  ...both(`export fn sorted(xs) => xs.map(x => x).sort()`, `sorted(roles).join(",")`, OK),
  ...both(`export fn last(xs) => xs.slice(-1).pop()`, `last(roles)`, OK),
  ...both(`export fn sorted(xs) {\n  ys = xs.slice()\n  ys.sort()\n}`, `sorted(roles).join(",")`, OK),
  xh(`export fn sorted(xs) => xs.slice().sort()`, `let s = sorted(src); log(s.join(","))`, OK),
  // --- true changes of a parameter
  ...both(`export fn add(o) { o.list.push("y") }`, `add({ list: roles })`, M),
  ...both(`export fn add(xs) {\n  ys = xs\n  ys.reverse()\n}`, `add(roles)`, M),
  ...both(`export fn add(xs) => xs.reverse()`, `add(roles).join(",")`, M),
  ...both(`export fn add(...rest) { rest[0].push("y") }`, `add(roles)`, M),
  ...both(`export fn add(...rest) => rest[0].reverse()`, `add(roles).join(",")`, M),
  ...both(`export fn add(xs, f) { f(xs) }`, `add(roles, ys => ys.reverse())`, M),
  ...both(`export fn add(xs, f) => f(xs)`, `add(roles, ys => ys.reverse()).join(",")`, M),
  ...both(`export fn mk() => (xs) => xs.reverse()`, `mk()(roles).join(",")`, M),
  ...both(`export ops = { rev: (xs) => xs.reverse() }`, `ops.rev(roles).join(",")`, M),
  ...both(`export rev = (xs) => xs.reverse()`, `rev(roles).join(",")`, M),
  ...both(`export fn add(xs) { [xs].forEach(ys => ys.push("y")) }`, `add(roles)`, M),
  ...both(`export fn add(xs) { xs.push.call(xs, "y") }`, `add(roles)`, M),
  ...both(`export fn add(xs) { [].push.apply(xs, ["y"]) }`, `add(roles)`, M),
  ...both(`export fn add(xs) {\n  p = xs.push.bind(xs)\n  p("y")\n}`, `add(roles)`, M),
  ...both(`export fn add(xs) => ((ys) => { for (const x of [ys]) { x.reverse() } })(xs)`, `add(roles)`, M),
  ...both(`export fn add(xs) => ((ys) => { if (ys.length) { return 0 }; ys.sort(); return 1 })(xs)`, `add(roles)`, M),
  ...both(`export fn add(xss) { xss[0].push("y") }`, `add([roles])`, M),
  ...both(`export fn add(o) => o.r.reverse()`, `add({ r: roles }).join(",")`, M),
  ...both(`export fn two(a, b) { b.push("y") }`, `two([], roles)`, M),
  ...both(`export fn two(a, b) { b.push("y") }`, `two(roles, [])`, OK),
  ...both(`export fn add(xs) { xs.push("y") }\nexport fn wrap(xs) { add(xs) }`, `wrap(roles)`, M),
  ...both(`export fn apply(f, x) => f(x)`, `apply(ys => ys.reverse(), roles).join(",")`, M),
  ...both(`export fn add(xs) { xs.push("y") }\nexport fn apply(f, x) => f(x)`, `apply(add, roles)`, M),
  ...both(`export fn add(xs) { xs.valueOf().push("y") }`, `add(roles)`, M),
  ...both(`fn same2(y) => y\nexport fn add(xs) { same2(xs).reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) { [xs].map(y => y)[0].reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) { ({ xs }).xs.reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) { (xs.length ? xs : []).reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) { [...[xs]][0].reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) { xs?.reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) { [xs].values().next().value.reverse() }`, `add(roles)`, M),
  ...both(`export fn add(xs) {\n  g = () => xs\n  g().reverse()\n}`, `add(roles)`, M),
  ...both(`export fn add(xs) {\n  g = (ys) => ys.reverse()\n  g(xs)\n}`, `add(roles)`, M),
  ...both(`export fn add(xs) {\n  o = { g: (ys) => ys.reverse() }\n  o.g(xs)\n}`, `add(roles)`, M),
  ...both(`export fn add(xs) { [(ys) => ys.reverse()][0](xs) }`, `add(roles)`, M),
  ...both(`export fn add(xs) { [1].forEach(() => xs.reverse()) }`, `add(roles)`, M),
  ...both(`export fn add(xs) => ((ys) => { try { log("x") } catch (e) { ys.reverse() } })(xs)`, `add(roles)`, M),
  ...both(`export fn add(xs, n) => n ? add(xs, n - 1) : xs.reverse()`, `add(roles, 2).join(",")`, M),
  ...both(`export fn add(o) { o.a.b.c.push("y") }`, `add({ a: { b: { c: roles } } })`, M),
  ...both(`export fn add(xs) { xs.at(0).push("y") }`, `add([roles])`, M),
  ...both(`export fn add(xs) { xs.forEach(x => x.push("y")) }`, `add([roles])`, M),
  ...both(`export fn add(xs) { xs.map(x => x)[0].push("y") }`, `add([roles])`, M),
  ...both(`export fn add(xs) => ((ys) => { for (const x of ys) { x.push("y") } })(xs)`, `add([roles])`, M),
  ...both(`export fn add(a, b) { a.push(b) }\nexport fn then(a) { a[0].reverse() }`, `add([], roles)`, OK),
  // identity through a module
  xv(`export fn ret(xs) => xs`, `ret(roles).reverse().join(",")`, M),
  xv(`export fn ret(xs) => [xs]`, `ret(roles)[0].reverse().join(",")`, M),
  xv(`export fn ret(xs) => ({ a: { b: xs } })`, `ret(roles).a.b.reverse().join(",")`, M),
  xv(`export fn ret(xs) => () => xs`, `ret(roles)().reverse().join(",")`, M),
  xv(`export fn ret(xs) => [xs].values()`, `ret(roles).next().value.reverse().join(",")`, M),
  xv(`export fn ret(xs) => xs.slice()`, `ret(roles).reverse().join(",")`, OK),
  xv(`export fn ret(...xs) => xs`, `ret(roles)[0].reverse().join(",")`, M),
  xv(`export fn ret(...xs) => xs`, `ret(roles).reverse().length`, OK),
  xv(`export fn ret(o) => o.r`, `ret({ r: roles }).reverse().join(",")`, M),
  xv(`export fn ret(a, b) => b`, `ret([], roles).reverse().join(",")`, M),
  xv(`export fn ret(a, b) => b`, `ret(roles, []).reverse().join(",")`, OK),
  xv(`export fn ret(a) => a || []`, `ret(roles).reverse().join(",")`, M),
  xv(`export fn ret(a) => a?.slice() ?? a`, `ret(roles).reverse().join(",")`, OK),
  xv(`export fn ret(a, b) => a?.slice() ?? b`, `ret(undefined, roles).reverse().join(",")`, M),
  xv(`export fn ret(a) => [[a]].flat(2)`, `ret(roles).reverse().join(",")`, OK),
  xv(`export fn ret(a) => [[[a]]].flat(2)[0]`, `ret(roles).reverse().join(",")`, M),
  xv(`export list = ["a"]`, `list.reverse().join(",")`, M),
  xv(`export list = ["a"]\nexport fn get() => list`, `get().reverse().join(",")`, M),
  // R-f-6 through a module: what a call answers
  xh(`export fn pick(f) => f`, `pick(save)("a")`, D),
  xh(`export fn pick(f) => (x) => f(x)`, `pick(save)("a")`, D),
  xh(`export fn pick(f) => ({ go: f })`, `pick(save).go("a")`, D),
  xh(`export fn pick(f) => [quiet, f]`, `pick(save)[1]("a")`, D),
  xh(`export fn pick(f) => [quiet, f]`, `pick(save)[0]("a")`, OK),
  xh(`export fn pick(a, b) => a?.bind(null) ?? b`, `pick(undefined, save)("a")`, D),
  xh(`export fn pick(a, b) => a ? a : b`, `pick(undefined, save)("a")`, D),
  xh(`export fn pick(a, b) => a ? a : b`, `pick(quiet, save)("a")`, OK),
  xh(`export fn run(f) { f("a") }`, `run(save)`, D),
  xh(`export fn run(f) => f("a")`, `run(save)`, D),
  xh(`export fn run(fs) => ((gs) => { for (const f of gs) { f("a") } })(fs)`, `run([save])`, D),
  xh(`export fn run(fs) { fs.forEach(f => { f("a") }) }`, `run([save])`, D),
  xh(`export fn run(o) { o.go("a") }`, `run({ go: save })`, D),
  xh(`export fn keep(xs, f) { xs.push(f) }`, `let xs = [quiet]; keep(xs, save); xs[1]("a")`, D),
  xh(`export fn keep(xs, f) => [...xs, f]`, `keep([quiet], save)[1]("a")`, D),
  // --- bounded nested exports
  xh(`export fn nest() => (${grid(20, 20, "{ run: quiet, id: 1 }", "{ run: save, id: 1 }")})`, `nest().k7.j13.run("a")`, D, " 20x20"),
  xh(`export fn nest() => (${grid(20, 20, "{ run: quiet, id: 1 }", "{ run: quiet, id: 1 }")})`, `nest().k7.j13.run("a")`, OK, " 20x20 control"),
  xh(`export table = ${grid(20, 20, "{ run: quiet, id: 1 }", "{ run: save, id: 1 }")}`, `table.k7.j13.run("a")`, D, " 20x20 const"),
  xh(`export table = ${grid(20, 20, "{ run: quiet, id: 1 }", "{ run: (n) => save(n), id: 1 }")}`, `table.k7.j13.run("a")`, D, " 20x20 const closure"),
  xh(`export table = ${grid(20, 20, "{ run: quiet, id: 1 }", "{ run: save.bind(null), id: 1 }")}`, `table.k7.j13.run("a")`, D, " 20x20 const bound"),
  xh(`export table = ${grid(40, 40, "{ run: quiet, id: 1 }", "{ run: save, id: 1 }", [33, 37])}`, `table.k33.j37.run("a")`, D, " 40x40 const"),
  xh(`export table = ${grid(40, 40, "quiet", "save", [33, 37])}`, `table.k33.j37("a")`, D, " 40x40 flat leaves"),
  xh(`export table = ${grid(40, 40, "[quiet]", "[quiet, save]", [33, 37])}`, `table.k33.j37[1]("a")`, D, " 40x40 arrays"),
  xh(`export table = ${grid(40, 40, "[quiet]", "[quiet, save]", [33, 37])}`, `table.k33.j37.at(-1)("a")`, D, " 40x40 arrays at"),
  xv(`export table = ${grid(20, 20, "{ list: [], id: 1 }", "{ list: roles, id: 1 }")}`, `table.k7.j13.list.reverse().join(",")`, M, " 20x20 W-1a"),
  xv(`export fn nest() => (${grid(40, 40, "{ list: [], id: 1 }", "{ list: roles, id: 1 }", [33, 37])})`, `nest().k33.j37.list.reverse().join(",")`, M, " 40x40 W-1a"),
  xv(`export ops = ${grid(20, 20, "(xs) => xs.slice()", "(xs) => xs.reverse()")}`, `ops.k7.j13(roles).join(",")`, M, " 20x20 mutates"),
  xv(`export ops = ${grid(40, 40, "{ f: (xs) => xs.slice() }", "{ f: (xs) => xs.reverse() }", [33, 37])}`, `ops.k33.j37.f(roles).join(",")`, M, " 40x40 mutates"),
  xh(`export table = ${wideRec(600, "{ run: quiet }", "{ run: save }")}`, `table.bad.run("a")`, D, " wide 600"),
  xh(`export table = ${wideRec(600, "{ go: { run: quiet } }", "{ go: { run: save } }")}`, `table.bad.go.run("a")`, D, " wide 600 nested"),
  xh(`export table = ${wideRec(600, "{ go: { run: quiet } }", "{ go: { run: save } }")}`, `table.f5.go.run("a")`, OK, " wide 600 nested other"),
  xh(`export table = { deep: ${chain(40, "{ run: save }")} }`, `table.deep${path(40)}.run("a")`, D, " chain 40"),
  xh(`export table = { deep: ${chain(40, "{ run: save }")}, ${unrelated(300)} }`, `table.deep${path(40)}.run("a")`, D, " chain 40 + 300 unrelated"),
  xh(`export table = { ${unrelated(300)}, deep: ${chain(6, "{ run: save }")} }`, `table.deep${path(6)}.run("a")`, D, " 300 unrelated + chain 6"),
  xh(`export fs = [${Array.from({ length: 300 }, () => "quiet").join(", ")}, save]`, `fs[300]("a")`, D, " list 301"),
  xh(`export fs = [${Array.from({ length: 300 }, () => "quiet").join(", ")}, save]`, `fs.at(-1)("a")`, D, " list 301 at"),
  xh(`export fs = [${Array.from({ length: 300 }, () => "[quiet]").join(", ")}, [save]]`, `fs[300][0]("a")`, D, " list of lists 301"),
  xh(`export fn rows() => [${Array.from({ length: 12 }, (_, i) => `[${Array.from({ length: 30 }, (_, j) => (i === 3 && j === 4 ? "{ run: save }" : "{ run: quiet }")).join(", ")}]`).join(", ")}]`, `rows()[3][4].run("a")`, D, " rows 12x30"),
  // unrelated fields never change a verdict (local and exported), two levels
  ...[0, 10, 100, 255, 256, 257, 511, 512, 513, 1000].flatMap(n => [
    xh(`export table = { ${unrelated(n)}${n ? ", " : ""}x: { y: { run: save } } }`, `table.x.y.run("a")`, D, ` unrelated ${n} exported`),
    { id: `[handler unrelated ${n} local] t.x.y.run`, want: D, files: { "/app/api.d.rx": API, "/app/main.rx": app(handler(`let t = { ${unrelated(n)}${n ? ", " : ""}x: { y: { run: save } } }; t.x.y.run("a")`)) } },
    xv(`export table = { ${unrelated(n)}${n ? ", " : ""}x: { y: { list: roles } } }`, `table.x.y.list.reverse().join(",")`, M, ` unrelated ${n} exported W-1a`),
    xh(`export table = { ${unrelated(n)}${n ? ", " : ""}x: { y: { run: quiet } } }`, `table.x.y.run("a")`, OK, ` unrelated ${n} exported control`),
  ]),
];
