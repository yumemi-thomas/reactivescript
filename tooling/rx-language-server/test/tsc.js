// `rx-tsc` (bin/tsc.js) on a copy of examples/shop: a clean program passes; a TypeScript type error, a parse error and a
// checker error each fail it, placed on the .rx. The README's entry (`app.mount(main(app))`) type-checks against the
// runtime's types, and a `.d.rx` in `include` is no file of the program's. Same prerequisites as test/run.js, and the
// runtime built (`npm run build` in runtime/).
//   node test/tsc.js            VERBOSE=1 prints each run's output
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const parent = path.join(__dirname, "../.test");
fs.mkdirSync(parent, { recursive: true });
const ws = fs.mkdtempSync(path.join(parent, "tsc-"));
process.on("exit", () => fs.rmSync(ws, { recursive: true, force: true }));
for (const f of fs.readdirSync(path.join(repo, "examples/shop"))) fs.copyFileSync(path.join(repo, "examples/shop", f), path.join(ws, f));
fs.writeFileSync(path.join(ws, "api.d.ts"), [
  "export declare function checkout(items: { id: number; qty: number }[], coupon: string): Promise<{ id: number }>;",
  "export declare function fetchProducts(): Promise<{ id: number; name: string; price: number }[]>;",
  "export declare function validateCoupon(code: string): Promise<number>;",
  "",
].join("\n"));
const nm = path.join(ws, "node_modules");
fs.mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(nm, f), "dir");
fs.symlinkSync(path.join(repo, "runtime"), path.join(nm, "@reactivescript/runtime"), "dir");
// TY-6: a JS module with its own types and a .d.rx that declares it
fs.writeFileSync(path.join(ws, "lib.js"), "export const twice = n => n * 2;\n");
fs.writeFileSync(path.join(ws, "lib.d.ts"), "export declare function twice(n: number): number;\n");
const libDecl = "export pure fn twice(n: number): number\n";
fs.writeFileSync(path.join(ws, "lib.d.rx"), libDecl);
const tsconfig = include => fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({
  compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
  include,
}, null, 2));

const original = Object.fromEntries(fs.readdirSync(ws).filter(f => f.endsWith(".rx") && !f.endsWith(".d.rx")).map(f => [f, fs.readFileSync(path.join(ws, f), "utf8")]));
const added = new Set();
function run(...edits) {
  for (const f of added) fs.rmSync(path.join(ws, f));
  added.clear();
  tsconfig(["*.rx", "*.ts"]);
  for (const [f, t] of Object.entries(original)) fs.writeFileSync(path.join(ws, f), t);
  for (const edit of edits) {
    if (edit.include) { tsconfig(edit.include); continue; }
    if (!(edit.file in original)) added.add(edit.file);
    fs.writeFileSync(path.join(ws, edit.file), edit.text(original[edit.file]));
  }
  const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: ws, encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
}

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(got).slice(0, 2000)}` : ""}`);
}

const clean = run();
check("the shop passes", clean.status === 0 && clean.out.trim() === "", clean);

const type = run({ file: "cart.rx", text: t => t.replace("qtyOf(p.id)", 'qtyOf("x")') });
const typeLine = original["cart.rx"].slice(0, original["cart.rx"].indexOf("qtyOf(p.id)")).split("\n").length;
check("a type error fails, on the .rx line", type.status !== 0 && new RegExp(`cart\\.rx\\(${typeLine},\\d+\\): error TS2345`).test(type.out), type);

const parse = run({ file: "catalog.rx", text: t => t + "\nexport fn broken( {\n" });
check("a parse error fails (no projection, so TypeScript alone would pass it)", parse.status !== 0 && /catalog\.rx:\d+:\d+ - error PARSE/.test(parse.out), parse);

const shadow = run({ file: "shadow.rx", text: () => `export default component App() {
  fn String(n: number) => n
  <b>{String(2)}</b>
}
export other = String({ id: 1 })
` });
check("one component cannot hide another scope's prelude", shadow.status !== 0 && /shadow.rx\(5,\d+\): error TS2345/.test(shadow.out), shadow);

const typeNames = run({ file: "units.rx", text: () => `import type { Product as len } from "./catalog.rx"
type String = string
export fn badge(xs: len[]): String => String(len(xs))
export other = String({ id: 1 })
` });
check("a type alias and a type-only import leave the prelude's values in scope",
  typeNames.status !== 0 && /units.rx\(4,\d+\): error TS2345/.test(typeNames.out) && typeNames.out.match(/error TS/g)?.length === 1, typeNames);

const scalar = expr => run({ file: "calculation.rx", text: () => `export fn total(xs: number[]) => String(Math.max(-Infinity, ...xs.map(Math.abs)))
export n = Number("12.5")
export b = Boolean(n)
export converted = ${expr}
` });
const whole = scalar('Number.isInteger(n) && Number.isFinite(n) && !Number.isNaN(n) && Number.isSafeInteger(n)');
check("validate a parsed number without converting it again", whole.status === 0, whole);
const numeric = scalar('String(Math.min(...[n, Math.round(Math.PI)]))');
check("the numerical prelude uses ES2022 types", numeric.status === 0, numeric);
for (const expr of ['String({ id: 1 })', 'Number([1])', 'Math.max(...["1"])']) {
  const typed = scalar(expr);
  check(expr + " cannot rely on object or string coercion", typed.status !== 0 && /TS2345/.test(typed.out), typed);
}

const answers = (rest, fallback = '"offline"') => run({ file: "literal.rx", text: () => `import pure { fetchProducts } from "./api"
export found = await fetchProducts() -> "loading" catch => ${fallback}
export other = await fetchProducts() -> [] catch => [{ name: "missing", price: 0, id: -1 }]
export option = await fetchProducts() -> false catch => -1
${rest}
` });
const narrowed = answers(`type Item = { name: string; id: number; price: number }
export rows: Item[] = found === "loading" || found === "offline" ? [] : found
export items: Item[] = other
export list: Item[] = option === false || option === -1 ? [] : option`);
check("an await preserves literal status values and ordinary array types", narrowed.status === 0, narrowed);
const namedTest = answers(`answer = latest found
hidden = answer === "loading" || answer === "offline"
export label = hidden ? "" : answer.map(x => x.name).join(",")`);
check("a named status test narrows the answer too", namedTest.status === 0, namedTest);
const incomplete = answers(`answer = latest found
hidden = answer === "loading"
export label = hidden ? "" : answer.map(x => x.name).join(",")`);
check("a named test that misses one status still fails", incomplete.status !== 0 && /TS2339/.test(incomplete.out), incomplete);
const lost = run({ file: "lost.rx", text: () => `import pure { fetchProducts } from "./api"
export found = false || fetchProducts()
` });
check("the sync check still sees a promise in a logical expression", lost.status !== 0 && /MISSING_AWAIT/.test(lost.out), lost);
const missed = answers('export bad = found === "loading" ? "" : found.map(x => x.name).join(",")');
check("a status still has to be handled before using the array", missed.status !== 0 && /TS2339/.test(missed.out), missed);
const broad = answers('export bad = found === "loading" || found === "offline" ? "" : found.map(x => x.name).join(",")', 'str(1)');
check("a computed string is still a string", broad.status !== 0 && /TS2339/.test(broad.out), broad);

const cleanup = run({ file: "cleanup.rx", text: () =>
  "action watch() { return () => {} }\nexport default component Page() {\n  effect () { return watch() }\n  <b />\n}\n" });
check("an action cannot return synchronous cleanup. Both checkers point at the actual effect", cleanup.status !== 0 &&
  /cleanup\.rx:3:\d+ - error AWAIT_IN_EFFECT:/.test(cleanup.out) && /cleanup\.rx\(3,\d+\): error TS2345/.test(cleanup.out), cleanup);

for (const target of ["submit", "status"]) {
  const checkBusy = run({ file: "busy.rx", text: () =>
    `source status := "idle"\naction submit() { affects status; status := "ok" }\nbusy = pending? ${target}\n` });
  check("only probing the action itself gives nonblocking progress advice (" + target + ")",
    checkBusy.status === 0 && /warning PENDING_ACTION: .*affects status.*pending\? status/.test(checkBusy.out) === (target === "submit"), checkBusy);
}
const advised = run({ file: "early.rx", text: () =>
  `import pure { fetchProducts } from "./api"\nimport { save } from "./early-api"\nexport default component Page() {\n  rows = await fetchProducts() -> [] catch => []\n  <button onClick={() => { save(1); refresh rows }}>{rows.length}</button>\n}\n` }, { file: "early-api.d.rx", text: () => "export fn save(n: number): Promise<void>\n" },
  { file: "early-api.ts", text: () => "export async function save(n: number): Promise<void> {}\n" });
check("advice is printed, once, and fails nothing", advised.status === 0 && advised.out.split("warning REFRESH_TOO_EARLY").length === 2, advised);
for (const [method, copy] of [["toSorted", "sort"], ["toReversed", "reverse"]]) {
  const using = expr => run({ file: "rank.rx", text: () => "export fn rank(rows: number[]) => " + expr + "()\n" });
  const bad = using("rows." + method);
  check(method + " under ES2022 has a working copy suggestion", bad.status !== 0 && bad.out.includes("TS2550")
    && bad.out.includes("`[...rows]." + copy + "`"), bad);
  const good = using("[...rows]." + copy);
  check(copy + " on a fresh copy works", good.status === 0, good);
}
const chained = run({ file: "order.rx", text: () =>
  '// 🗂\r\nexport fn rank(xs: number[]) => xs.filter(x => x).map(x => x + 1).toSorted()\r\n' });
check("the ES2022 suggestion uses the complete chain after UTF-16 and CRLF", chained.status !== 0 &&
  chained.out.includes("`[...xs.filter(x => x).map(x => x + 1)].sort`"), chained);
const cast = run({ file: "list.rx", text: () => `type Row = { items: string[] }
fn start() => ({ items: [] as string[] })
export source row: Row := start()
invalid: string = 2
` });
check("an invalid type assertion keeps the enclosing declaration and unrelated type errors",
  /list\.rx:2:28 - error PARSE: .*checked type/.test(cast.out) && cast.out.includes("TS2322") && !cast.out.includes("TS2304"), cast);
const calc = 'export fn add(n: number): string => n + 1';
const answersTyped = run({ file: "answers.rx", text: () => [
  calc, "type Row = { n: number }", "export fn start(): Row {", '  n = "wrong"', "  { n }", "}", "",
].join("\r\n") });
check("a mismatched result points to its expression in both function forms",
  answersTyped.out.includes(`answers.rx(1,${calc.indexOf("n + 1") + 1}): error TS2322`) &&
  answersTyped.out.includes("answers.rx(5,3): error TS2322"), answersTyped);

const bare = run({ file: "feed.rx", text: () => `component Feed() {
  source value := 0
  watch(x => { value := x })
  <p>{value}</p>
}
` });
check("a bare subscription points to the call and shows the cleanup form", /feed\.rx:3:3 - error PARSE: .*effect \(\) \{ return watch\(…\) \}/.test(bare.out), bare);
const mixed = run({ file: "bug.rx", text: () => "export fn broken( {\n" }, { file: "independent.ts", text: () => 'const n: number = "x"\n' });
check("start with the RX failure and keep unrelated TS diagnostics", /error PARSE[\s\S]+error TS2322/.test(mixed.out), mixed);
const unbound = run({ file: "notes.rx", text: () => `type Note = { id: number }
source notes key id: Note[] := []
n: string = 2
export component Notes() {
  <button onClick={() => { notes := [] }}>{notes.length}{n}</button>
}
` });
check("a declaration that does not parse is said once, not again at each use of its name", unbound.status !== 0 &&
  /notes\.rx:2:\d+ - error PARSE/.test(unbound.out) && !/TS2304|TS2552|__rx\$/.test(unbound.out) && unbound.out.includes("TS2322"), unbound);

// CN-3d (2026-12-22): the build of a client-only app refuses a first load nothing holds. `rx-tsc` passed it, and the
// message named neither the reader nor its line when the reader was in an imported component.
const api = { file: "wait.d.rx", text: () => "export pure fn load(): Promise<string>\n" };
const waitJs = { file: "wait.js", text: () => "export const load = async () => \"x\";\n" };
const reader = { file: "late.rx", text: () => `import { load } from "./wait"
export component Late() {
  answer = await load() catch (e) => "none"
  <p>{answer}</p>
}
` };
const page = { file: "page.rx", text: () => `import { Late } from "./late.rx"
export default component Page() {
  <main><Late /></main>
}
` };
const vite = text => ({ file: "vite.config.js", text: () => text }), html = { file: "index.html", text: () => "<div id=app></div>\n" };
const manifest = text => ({ file: "package.json", text: () => text });
const late = [api, waitJs, reader, page], client = "export default { plugins: [solid()] };\n";
const spa = run(...late, manifest("{}"), html, vite(client));
check("a client-only app is checked as its build checks it, and the message names the reader and its line", spa.status !== 0 &&
  /page\.rx:3:\d+ - error ASYNC_OUTSIDE_LOADING_BOUNDARY: a reader of answer at late\.rx:4 \(in <Late>\)/.test(spa.out), spa);
for (const [what, ...files] of [
  ["one whose config turns SSR on", manifest("{}"), html, vite("export default { plugins: [solid({ ssr: true })] };\n")],
  ["one with no page of its own", manifest("{}"), vite(client)],
  ["one that says it is not", manifest('{"reactivescript":{"client":false}}'), html, vite(client)],
]) { const r = run(...late, ...files); check(`${what} is not a client-only app`, r.status === 0 && r.out.trim() === "", r); }
const said = run(...late, manifest('{"reactivescript":{"client":true}}'));
check("a project may say it is client-only", said.out.includes("ASYNC_OUTSIDE_LOADING_BOUNDARY"), said);

// (2026-12-16) a prop's literal type is TypeScript's, whatever it spells: `pending` in one was taken out, so the right
// label was an error and the wrong one passed
for (const [type, good, wrong] of [['"status: pending review"', '"status: pending review"', '"status: review"'], ['"x: fails(Error) y"', '"x: fails(Error) y"', '"x: y"']]) {
  const badge = label => run({ file: "badge.rx", text: () => `export component Badge(props: { label: ${type} }) {\n  <p />\n}\n` }, { file: "badges.rx", text: () => `import { Badge } from "./badge.rx"\nexport component Badges() {\n  <Badge label={${label}} />\n}\n` });
  const right = badge(good), other = badge(wrong);
  check(`a prop typed ${type} takes ${good}`, right.status === 0, right);
  check(`...and not ${wrong}`, other.status !== 0 && /badges\.rx\(3,\d+\): error TS2322/.test(other.out), other);
}

const write = run({ file: "main.rx", text: t => t + "\naction wipe() { products := [] }\n" });
check("a checker error fails, with its rule", write.status !== 0 && /main\.rx:\d+:\d+ - error WRITE_TO_NON_SOURCE: .*\(MO-2\)/.test(write.out), write);

fs.writeFileSync(path.join(ws, "lib.d.rx"), "export pure fn twice(n: string): number\nexport pure fn thrice(n: number): number\n");
const declBad = run();
fs.writeFileSync(path.join(ws, "lib.d.rx"), libDecl);
check("a .d.rx that disagrees with its module's types fails, on the declaration's line (TY-6)",
  declBad.status !== 0 && /lib\.d\.rx:1:1 - error DECLARATION_MISMATCH: twice: /.test(declBad.out) && /lib\.d\.rx:2:1 - error DECLARATION_MISMATCH: thrice: .*does not exist/.test(declBad.out), declBad);

// (2026-12-14, after review) a comment inside a record type that spans lines is not part of the type: an apostrophe in
// one (`loader's`) was read as a string by the pass that strips RX's words for TypeScript, so `io` after it reached
// TypeScript ("Cannot find name 'io'") and the declaration failed though it agrees. A real disagreement after such a
// comment is still found.
fs.writeFileSync(path.join(ws, "lib.js"), "export const twice = n => n * 2;\nexport const makeBox = () => ({ load: async () => {}, size: () => 1 });\n");
fs.writeFileSync(path.join(ws, "lib.d.ts"), "export declare function twice(n: number): number;\nexport interface Box { load(opts?: { type: \"A\" | \"B\" }): Promise<void>; size(): number }\nexport declare function makeBox(): Box;\n");
const boxDecl = size => libDecl + [
  "export type Box = {",
  "  load: (opts?: { type: \"A\" | \"B\" }) => Promise<void>   // the loader's own option, as @demo/box declares it",
  `  size: io () => ${size}`,
  "}",
  "export fn makeBox(): Box",
  "",
].join("\n");
fs.writeFileSync(path.join(ws, "lib.d.rx"), boxDecl("number"));
const quoted = run();
check("a comment with an apostrophe inside a record type is no part of it: the declaration agrees (TY-6)", quoted.status === 0 && !/DECLARATION_MISMATCH/.test(quoted.out), quoted);
fs.writeFileSync(path.join(ws, "lib.d.rx"), boxDecl("string"));
const quotedBad = run();
check("...and a real disagreement after such a comment is still a mismatch", quotedBad.status !== 0 && /lib\.d\.rx:\d+:1 - error DECLARATION_MISMATCH: /.test(quotedBad.out) && !/Cannot find name 'io'/.test(quotedBad.out), quotedBad);
fs.writeFileSync(path.join(ws, "lib.js"), "export const twice = n => n * 2;\n");
fs.writeFileSync(path.join(ws, "lib.d.ts"), "export declare function twice(n: number): number;\n");
fs.writeFileSync(path.join(ws, "lib.d.rx"), libDecl);

fs.writeFileSync(path.join(ws, "lib.d.rx"), "//@ for tsrs ^1.0.0\n" + libDecl);
const pin = run();
fs.writeFileSync(path.join(ws, "lib.d.rx"), "//@ for tsrs >=1.0.0\n" + libDecl);
const pinOk = run();
fs.writeFileSync(path.join(ws, "lib.d.rx"), libDecl);
check("a .d.rx pinned to a version range the installed package is outside fails (MO-8f)", pin.status !== 0 && /lib\.d\.rx:1:1 - error DECLARATION_VERSION: written for tsrs \^1\.0\.0/.test(pin.out), pin);
check("a pin the installed package satisfies passes", pinOk.status === 0, pinOk);
fs.writeFileSync(path.join(ws, "lib.d.rx"), "//@ for tsrs >=1.0.0 <2.0.0\n" + libDecl);
const pinBoth = run();
fs.writeFileSync(path.join(ws, "lib.d.rx"), "//@ for tsrs one point oh\n" + libDecl);
const pinBad = run();
fs.writeFileSync(path.join(ws, "lib.d.rx"), libDecl);
check("a range's comparators all hold, as npm's: >=1.0.0 <2.0.0 refuses tsrs 7 (MO-8f)", pinBoth.status !== 0 && /DECLARATION_VERSION: written for tsrs >=1\.0\.0 <2\.0\.0/.test(pinBoth.out), pinBoth);
check("a range npm cannot read is reported, not taken to hold", pinBad.status !== 0 && /DECLARATION_VERSION: one point oh is not a version range npm reads/.test(pinBad.out), pinBad);
const { satisfies } = require("../src/versions.js");
check("prereleases compare as npm's: 2.0.0-rc.10 satisfies >=2.0.0-rc.2, not ^2.0.0", satisfies("2.0.0-rc.10", ">=2.0.0-rc.2") === true && satisfies("2.0.0-rc.10", "^2.0.0") === false && satisfies("2.0.0-rc.10", ">=2.0.0-rc.11") === false, null);

// a package that ships only declarations: no .rx module of its own, its .d.rx named by the tsconfig, still checked (TY-6)
const only = path.join(ws, "decl-only"); fs.mkdirSync(only, { recursive: true });
for (const f of fs.readdirSync(ws)) if (/^lib\.(js|d\.ts)$/.test(f)) fs.copyFileSync(path.join(ws, f), path.join(only, f));
fs.symlinkSync(path.join(ws, "node_modules"), path.join(only, "node_modules"), "dir");
fs.writeFileSync(path.join(only, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["*.d.rx"] }));
fs.writeFileSync(path.join(only, "lib.d.rx"), "export pure fn twice(n: string): number\n");
const onlyBad = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: only, encoding: "utf8" });
check("a .d.rx the tsconfig names, with no .rx module beside it, is checked too (TY-6)", onlyBad.status !== 0 && /lib\.d\.rx:1:1 - error DECLARATION_MISMATCH: twice: /.test(onlyBad.stdout), { status: onlyBad.status, out: onlyBad.stdout + onlyBad.stderr });

// MO-8j: strict declarations — `--rx-strict` refuses a row rx-verify has not recorded as verified, unless it says `trusted`
const strictRun = () => spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--rx-strict"], { cwd: only, encoding: "utf8" });
fs.writeFileSync(path.join(only, "lib.d.rx"), "export pure fn twice(n: number): number\n");
const unrec = strictRun();
check("strict: a row nothing verified is refused (UNVERIFIED_ROW)", unrec.status !== 0 && /lib\.d\.rx:1:1 - error UNVERIFIED_ROW: twice: nothing verified it/.test(unrec.stdout), { status: unrec.status, out: unrec.stdout + unrec.stderr });
// the strict setting in a tsconfig named with -p, rx-tsc run from elsewhere: that tsconfig is the one read
const onlyCfg = path.join(only, "tsconfig.json"), onlyCfgText = fs.readFileSync(onlyCfg, "utf8");
fs.writeFileSync(onlyCfg, JSON.stringify({ ...JSON.parse(onlyCfgText), reactivescript: { strict: true } }));
const fromParent = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "-p", path.relative(ws, onlyCfg)], { cwd: ws, encoding: "utf8" });
check("strict: a tsconfig named with -p sets it, run from another folder (UNVERIFIED_ROW)", fromParent.status !== 0 && /UNVERIFIED_ROW: twice: nothing verified it/.test(fromParent.stdout), { status: fromParent.status, out: fromParent.stdout + fromParent.stderr });
const fromParentDir = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--project", path.relative(ws, only)], { cwd: ws, encoding: "utf8" });
check("...and -p naming its folder", fromParentDir.status !== 0 && /UNVERIFIED_ROW: twice/.test(fromParentDir.stdout), { status: fromParentDir.status, out: fromParentDir.stdout + fromParentDir.stderr });
// the setting in a base the tsconfig extends: TypeScript does not merge a key it does not know, rx-tsc follows it
fs.writeFileSync(path.join(ws, "tsconfig.base.json"), JSON.stringify({ reactivescript: { strict: true } }));
fs.writeFileSync(onlyCfg, JSON.stringify({ ...JSON.parse(onlyCfgText), extends: "../tsconfig.base.json" }));
const inherited = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: only, encoding: "utf8" });
check("strict: set in a tsconfig this one extends (UNVERIFIED_ROW)", inherited.status !== 0 && /UNVERIFIED_ROW: twice/.test(inherited.stdout), { status: inherited.status, out: inherited.stdout + inherited.stderr });
fs.writeFileSync(onlyCfg, JSON.stringify({ ...JSON.parse(onlyCfgText), extends: ["../tsconfig.base.json"], reactivescript: { strict: false } }));
const overridden = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: only, encoding: "utf8" });
check("...and the tsconfig's own setting overrides its base's", overridden.status === 0, { status: overridden.status, out: overridden.stdout + overridden.stderr });
fs.rmSync(path.join(ws, "tsconfig.base.json"));
fs.writeFileSync(onlyCfg, onlyCfgText);
fs.writeFileSync(path.join(only, "lib.d.rx"), "export pure fn twice(n: number): number trusted\n");
const trusted = strictRun();
check("strict: a row marked trusted passes", trusted.status === 0, { status: trusted.status, out: trusted.stdout + trusted.stderr });

// MO-8k: packages declared by the project, `rx-types/<spec>.d.rx`, with no re-export file beside the app
const pk = path.join(ws, "rx-types-app"); fs.mkdirSync(path.join(pk, "node_modules"), { recursive: true });
for (const d of fs.readdirSync(path.join(repo, "ref/node_modules"))) fs.symlinkSync(path.join(repo, "ref/node_modules", d), path.join(pk, "node_modules", d), "dir");
const pkgDir = (name, files) => { const d = path.join(pk, "node_modules", name); fs.mkdirSync(d, { recursive: true }); for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(d, f), t); };
pkgDir("plain-kit", { "package.json": JSON.stringify({ name: "plain-kit", type: "module", main: "./index.js" }), "index.js": "export const twice = n => n * 2;\n" });
pkgDir("typed-kit", { "package.json": JSON.stringify({ name: "typed-kit", type: "module", main: "./index.js", types: "./index.d.ts" }), "index.js": "export const half = n => n / 2;\n", "index.d.ts": "export declare function half(n: number): number;\n" });
fs.mkdirSync(path.join(pk, "rx-types"), { recursive: true });
fs.writeFileSync(path.join(pk, "rx-types/plain-kit.d.rx"), "export pure fn twice(n: number): number\n");
fs.writeFileSync(path.join(pk, "rx-types/typed-kit.d.rx"), "export pure fn half(n: number): number\n");
fs.writeFileSync(path.join(pk, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["*.rx"] }));
const appRx = 'import { twice } from "plain-kit"\nimport { half } from "typed-kit"\nexport default component App() {\n  a = twice(2)\n  b = half(4)\n  <p>{a} {b}</p>\n}\n';
const pkRun = (app, decls = {}) => { fs.writeFileSync(path.join(pk, "main.rx"), app); for (const [f, t] of Object.entries(decls)) fs.writeFileSync(path.join(pk, "rx-types", f), t); const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: pk, encoding: "utf8" }); return { status: r.status, out: r.stdout + r.stderr }; };
const pkOk = pkRun(appRx);
check("rx-types: a JS-only package and a typed one, declared by the project, pass (MO-8k)", pkOk.status === 0 && pkOk.out.trim() === "", pkOk);
const pkType = pkRun(appRx.replace("twice(2)", 'twice("2")'));
check("rx-types: a package with no types of its own is typed by its rx-types declaration (TS2345 on the .rx)", pkType.status !== 0 && /main\.rx\(4,\d+\): error TS2345/.test(pkType.out), pkType);
const pkMismatch = pkRun(appRx, { "typed-kit.d.rx": "export pure fn half(n: string): number\n" });
check("rx-types: a declaration that disagrees with the package's own types fails, on its line (TY-6)", pkMismatch.status !== 0 && /rx-types[\\/]typed-kit\.d\.rx:1:1 - error DECLARATION_MISMATCH: half: /.test(pkMismatch.out), pkMismatch);
// The same .d.ts barrel participates in both programs. The projection sees a number parameter, but
// TY-6 must resolve the barrel's re-export again without rx-projection, even when reusing its syntax.
pkgDir("typed-kit", { "index.d.ts": 'export { half } from "conditional-kit";\n' });
pkgDir("conditional-kit", {
  "package.json": JSON.stringify({ name: "conditional-kit", exports: { "rx-projection": "./rx.d.ts", types: "./plain.d.ts" } }),
  "rx.d.ts": "export declare function half(n: number): number;\n",
  "plain.d.ts": "export declare function half(n: string): number;\n",
});
const splitMismatch = pkRun(appRx, { "typed-kit.d.rx": "export pure fn half(n: number): number\n" });
check("TY-6 resolves a shared barrel against the real types independently of the projection",
  splitMismatch.status === 1 && /DECLARATION_MISMATCH: half: /.test(splitMismatch.out) && !/TS2345/.test(splitMismatch.out), splitMismatch);
pkgDir("conditional-kit", { "plain.d.ts": "export declare function half(n: number): number;\n" });
const splitFixed = pkRun(appRx);
check("TY-6 sees a change behind the barrel with the same project and package version", splitFixed.status === 0, splitFixed);
fs.rmSync(pk, { recursive: true });   // the next checks include the whole workspace

// TY-4b (RFC 23): a `.mjs` or `.cjs` module with a `.d.rx` beside it and no types of its own: TypeScript asks for
// `lib.d.mts` (`lib.d.cts`), not `lib.d.ts`, and the declaration answers for that name too
const esm = path.join(ws, "esm"); fs.mkdirSync(esm, { recursive: true });
fs.symlinkSync(path.join(ws, "node_modules"), path.join(esm, "node_modules"), "dir");
fs.writeFileSync(path.join(esm, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["main.rx"] }));
fs.writeFileSync(path.join(esm, "lib.mjs"), "export const twice = n => n * 2;\n");
fs.writeFileSync(path.join(esm, "lib.d.rx"), "export pure fn twice(n: number): number\n");
fs.writeFileSync(path.join(esm, "old.cjs"), "exports.half = n => n / 2;\n");
fs.writeFileSync(path.join(esm, "old.d.rx"), "export pure fn half(n: number): number\n");
const esmApp = 'import { twice } from "./lib.mjs"\nimport { half } from "./old.cjs"\nexport default component App() {\n  a = twice(2)\n  b = half(4)\n  <p>{a} {b}</p>\n}\n';
const esmRun = app => { fs.writeFileSync(path.join(esm, "main.rx"), app); const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: esm, encoding: "utf8" }); return { status: r.status, out: r.stdout + r.stderr }; };
const esmConfig = path.join(esm, "tsconfig.json");
const defaultConfig = fs.readFileSync(esmConfig, "utf8");
const noExtensions = JSON.parse(defaultConfig);
noExtensions.compilerOptions.allowImportingTsExtensions = false;
fs.writeFileSync(esmConfig, JSON.stringify(noExtensions));
fs.writeFileSync(path.join(esm, "estimate.ts"), "export function estimate(n: number) { return n * 2 }");
const helper = 'import pure { estimate } from "./estimate.ts"\nexport value = estimate(3)';
const extension = esmRun(helper);
check("TS5097 suggests a bundler import without bypassing the project setting",
  extension.status !== 0 && /TS5097.*omit the TypeScript extension/.test(extension.out), extension);
const extracted = esmRun(helper.replace("./estimate.ts", "./estimate"));
check("the extensionless helper passes", extracted.status === 0, extracted);
fs.writeFileSync(esmConfig, defaultConfig);
const esmOk = esmRun(esmApp);
check("a .mjs and a .cjs module typed by the .d.rx beside them pass (no TS7016: lib.d.mts, old.d.cts, TY-4b)", esmOk.status === 0 && esmOk.out.trim() === "", esmOk);
const esmBad = esmRun(esmApp.replace("twice(2)", 'twice("2")').replace("half(4)", 'half("4")'));
check("...and are typed by it (TS2345 on the .rx, for each)", esmBad.status !== 0 && /main\.rx\(4,\d+\): error TS2345/.test(esmBad.out) && /main\.rx\(5,\d+\): error TS2345/.test(esmBad.out), esmBad);
// MO-8 (revised after review): `./old.cjs` is also declared by `old.cjs.d.rx` (its whole name), which wins over `old.d.rx`;
// `./view.jsx` by `view.jsx.d.rx` — the names the checker reads, in its order
fs.rmSync(path.join(esm, "old.d.rx"));
fs.writeFileSync(path.join(esm, "old.cjs.d.rx"), "export pure fn half(n: number): number\n");
fs.writeFileSync(path.join(esm, "view.jsx"), "export const third = n => n / 3;\n");
fs.writeFileSync(path.join(esm, "view.jsx.d.rx"), "export pure fn third(n: number): number\n");
const named = 'import { half } from "./old.cjs"\nimport { third } from "./view.jsx"\nexport default component App() {\n  b = half(4)\n  c = third(3)\n  <p>{b} {c}</p>\n}\n';
const namedOk = esmRun(named);
check("old.cjs.d.rx and view.jsx.d.rx declare ./old.cjs and ./view.jsx (no TS7016)", namedOk.status === 0 && namedOk.out.trim() === "", namedOk);
const namedBad = esmRun(named.replace("half(4)", 'half("4")').replace("third(3)", 'third("3")'));
check("...and type them (TS2345 on the .rx, for each)", namedBad.status !== 0 && /main\.rx\(4,\d+\): error TS2345/.test(namedBad.out) && /main\.rx\(5,\d+\): error TS2345/.test(namedBad.out), namedBad);
fs.writeFileSync(path.join(esm, "old.d.rx"), "export pure fn half(n: string): number\n");
const both = esmRun(named);
check("old.cjs.d.rx wins over old.d.rx beside it", both.status === 0 && both.out.trim() === "", both);
const { declarationOf, jsOf } = require("../src/beside.js");
check("the boundary check and rx-verify pair them alike (old.cjs.d.rx ↔ old.cjs, view.jsx.d.rx ↔ view.jsx, old.d.rx declares nothing then)",
  declarationOf(path.join(esm, "old.cjs")) === path.join(esm, "old.cjs.d.rx") && jsOf(path.join(esm, "old.cjs.d.rx")) === path.join(esm, "old.cjs") && jsOf(path.join(esm, "view.jsx.d.rx")) === path.join(esm, "view.jsx") && jsOf(path.join(esm, "old.d.rx")) === undefined && jsOf(path.join(esm, "lib.d.rx")) === path.join(esm, "lib.mjs"), null);
// RFC 23 (revised 2026-11-22): a TypeScript module is declared as a JavaScript one is — `./view.tsx` by `view.tsx.d.rx`,
// then by `view.d.rx` — by the checker and by the tooling alike (the checker read only `view.tsx.d.rx`, the tooling only
// `view.d.rx`, so each ignored the other's file)
{
  const { declarationNames } = require("../src/beside.js");
  check("a module's declaration names are the crate's, in its order (declaration_names)", JSON.stringify(["x.js", "x.ts", "x.mjs", "x.cjs", "x.jsx", "x.tsx", "x.mts", "x.cts"].map(declarationNames)) === JSON.stringify([["x.d.rx"], ["x.d.rx"], ["x.mjs.d.rx", "x.d.rx"], ["x.cjs.d.rx", "x.d.rx"], ["x.jsx.d.rx", "x.d.rx"], ["x.tsx.d.rx", "x.d.rx"], ["x.mts.d.rx", "x.d.rx"], ["x.cts.d.rx", "x.d.rx"]]), ["x.tsx"].map(declarationNames));
  for (const f of ["old.d.rx", "old.cjs.d.rx", "view.jsx.d.rx", "view.jsx", "old.cjs", "lib.mjs", "lib.d.rx"]) fs.rmSync(path.join(esm, f), { force: true });
  fs.writeFileSync(path.join(esm, "calc.tsx"), "export const twice = (n: number) => n * 2;\n");
  const tsxApp = 'import { twice } from "./calc.tsx"\nexport default component App() {\n  a = twice(2)\n  <p>{a}</p>\n}\n';
  const undeclared = esmRun(tsxApp);
  check("with no declaration, ./calc.tsx is io: called in reactive scope it is refused (R-io-4)", undeclared.status !== 0 && /IO_IN_REACTIVE/.test(undeclared.out), undeclared);
  const aliased = esmRun(tsxApp.replace("{ twice }", "{ twice as double }").replace("twice(2)", "double(2)"));
  check("an undecided local read offers the one aliased binding after the command alternative",
    aliased.status !== 0 && aliased.out.includes("Move a command to a handler or action") &&
    aliased.out.includes('`import pure { twice as double } from "./calc.tsx"`'), aliased);
  fs.writeFileSync(path.join(esm, "calc.d.rx"), "export fn twice(n: number): number\n");
  const ordinary = esmRun(tsxApp);
  check("a declared command cannot be overridden by an import", ordinary.status !== 0 &&
    ordinary.out.includes("IO_IN_REACTIVE") && !ordinary.out.includes("`import pure"), ordinary);
  fs.writeFileSync(path.join(esm, "calc.d.rx"), "export pure fn twice(n: number): number\n");
  const stem = esmRun(tsxApp);
  check("calc.d.rx declares ./calc.tsx for the checker, as it does for the tooling", stem.status === 0 && stem.out.trim() === "" && declarationOf(path.join(esm, "calc.tsx")) === path.join(esm, "calc.d.rx") && jsOf(path.join(esm, "calc.d.rx")) === path.join(esm, "calc.tsx"), stem);
  fs.writeFileSync(path.join(esm, "calc.tsx.d.rx"), "export pure fn twice(n: number): number\n"); fs.writeFileSync(path.join(esm, "calc.d.rx"), "export fn twice(n: number): number\n");
  const whole = esmRun(tsxApp);
  check("calc.tsx.d.rx, the file's whole name, wins over calc.d.rx for both", whole.status === 0 && whole.out.trim() === "" && declarationOf(path.join(esm, "calc.tsx")) === path.join(esm, "calc.tsx.d.rx") && jsOf(path.join(esm, "calc.tsx.d.rx")) === path.join(esm, "calc.tsx") && jsOf(path.join(esm, "calc.d.rx")) === undefined, whole);
}
fs.rmSync(esm, { recursive: true });

// E-5a (RFC 35): --rx-whole-program covers every module, also two that import each other (no module is imported by
// none, so a cycle's root is picked), and keeps the loader's own diagnostics (MODULE_CYCLE)
const cyc = path.join(ws, "cycle"); fs.mkdirSync(cyc, { recursive: true });
fs.symlinkSync(path.join(ws, "node_modules"), path.join(cyc, "node_modules"), "dir");
fs.writeFileSync(path.join(cyc, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["*.rx"] }));
fs.writeFileSync(path.join(cyc, "a.rx"), 'import { B } from "./b.rx"\nexport component A() {\n  source n := 0\n  shown = [1].map(k => { n := k; k })\n  <p>{shown}</p> <B />\n}\n');
fs.writeFileSync(path.join(cyc, "b.rx"), 'import { A } from "./a.rx"\nexport component B() {\n  <i>b</i>\n}\n');
const cycRun = (...args) => { const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), ...args], { cwd: cyc, encoding: "utf8" }); return { status: r.status, out: r.stdout + r.stderr }; };
const cycPer = cycRun();
check("two .rx modules that import each other: per module, the write fails", cycPer.status !== 0 && /error (REACTIVE_WRITE_IN_OWNED_SCOPE|MODULE_CYCLE)/.test(cycPer.out), cycPer);
fs.writeFileSync(path.join(cyc, "a.rx"), 'import { B } from "./b.rx"\nexport component A() { <B /> }\n');
const cycQuiet = cycRun();
check("...and two that import each other with nothing else wrong fail per module too (MODULE_CYCLE on each, at its import)", cycQuiet.status !== 0 && /a\.rx:1:1 - error MODULE_CYCLE/.test(cycQuiet.out) && /b\.rx:1:1 - error MODULE_CYCLE/.test(cycQuiet.out), cycQuiet);
fs.writeFileSync(path.join(cyc, "a.rx"), 'import { B } from "./b.rx"\nexport component A() {\n  source n := 0\n  shown = [1].map(k => { n := k; k })\n  <p>{shown}</p> <B />\n}\n');
const cycWhole = cycRun("--rx-whole-program");
check("...and --rx-whole-program checks them too, from a cycle's root (no entry is imported by none)", cycWhole.status !== 0 && /a\.rx:4:3 - error REACTIVE_WRITE_IN_OWNED_SCOPE/.test(cycWhole.out) && /error MODULE_CYCLE/.test(cycWhole.out), cycWhole);
fs.rmSync(cyc, { recursive: true });

// MO-8f, MO-8j, TY-6 follow the declarations the compiler consumed, wherever they are, and only those: an entry that
// imports `./sub/lib.js`, whose real types say string → string and whose .d.rx says number → number, pinned to a package
// that is not installed, with no record; the tsconfig names only the entry
const nest = path.join(ws, "nested"); fs.mkdirSync(path.join(nest, "sub"), { recursive: true });
fs.symlinkSync(path.join(ws, "node_modules"), path.join(nest, "node_modules"), "dir");
fs.writeFileSync(path.join(nest, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["main.rx"] }));
fs.writeFileSync(path.join(nest, "main.rx"), 'import { f } from "./sub/lib.js"\nexport default component App() {\n  a = f(2)\n  <p>{a}</p>\n}\n');
fs.writeFileSync(path.join(nest, "sub/lib.js"), "export const f = s => s;\n");
fs.writeFileSync(path.join(nest, "sub/lib.d.ts"), "export declare function f(s: string): string;\n");
fs.writeFileSync(path.join(nest, "sub/lib.d.rx"), "//@ for not-installed-anywhere ^1.0.0\nexport pure fn f(n: number): number\n");
const nestRun = (...args) => { const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--noEmit", ...args], { cwd: nest, encoding: "utf8" }); return { status: r.status, out: r.stdout + r.stderr }; };
const nested = nestRun("--rx-strict");
check("an imported declaration in another folder is pinned (DECLARATION_VERSION, MO-8f)", nested.status !== 0 && /sub[\\/]lib\.d\.rx:1:1 - error DECLARATION_VERSION: not-installed-anywhere is pinned/.test(nested.out), nested);
check("...held to strict mode (UNVERIFIED_ROW, MO-8j)", /sub[\\/]lib\.d\.rx:2:1 - error UNVERIFIED_ROW: f: nothing verified it/.test(nested.out), nested);
check("...and checked against the types its import resolves to (DECLARATION_MISMATCH, TY-6)", /sub[\\/]lib\.d\.rx:2:1 - error DECLARATION_MISMATCH: f: /.test(nested.out), nested);
// a .d.rx beside the entry that nothing imports and the tsconfig does not name is not the program's
fs.writeFileSync(path.join(nest, "sub/lib.d.rx"), "export pure fn f(s: string): string trusted\n");
fs.writeFileSync(path.join(nest, "main.rx"), fs.readFileSync(path.join(nest, "main.rx"), "utf8").replace("f(2)", 'f("x")'));
fs.writeFileSync(path.join(nest, "spare.js"), "export const g = n => n;\n");
fs.writeFileSync(path.join(nest, "spare.d.rx"), "//@ for not-installed-anywhere ^1.0.0\nexport pure fn g(n: number): number\n");
const neighbour = nestRun("--rx-strict");
check("an unimported declaration beside the entry is not checked (no UNVERIFIED_ROW, no DECLARATION_VERSION)", neighbour.status === 0 && !/spare\.d\.rx/.test(neighbour.out), neighbour);
fs.writeFileSync(path.join(nest, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["main.rx", "spare.d.rx"] }));
const audited = nestRun("--rx-strict");
check("...until the tsconfig names it, to audit it", audited.status !== 0 && /spare\.d\.rx:1:1 - error DECLARATION_VERSION/.test(audited.out) && /spare\.d\.rx:2:1 - error UNVERIFIED_ROW/.test(audited.out), audited);
fs.rmSync(nest, { recursive: true });

// the README's entry, as written: a compiled entry's default export is `main(__rt)` (spec/11 CP-4a)
const readme = fs.readFileSync(path.join(repo, "README.md"), "utf8").match(/```js\n\/\/ src\/main\.js\n([^]*?)```/)[1].replace("./app.rx", "./main.rx");
const entry = run({ file: "entry.ts", text: () => readme });
check("the README's entry type-checks (the projection's default is the app's main)", entry.status === 0 && entry.out.trim() === "", entry);

const server = run({ file: "entry.ts", text: () => 'import { createApp } from "@reactivescript/runtime/server";\nimport main from "./main.rx";\nconst app = createApp();\napp.stream(main(app), { write() {}, end() {} });\n' });
check("so does the server's (`app.stream(main(app), sink)`)", server.status === 0 && server.out.trim() === "", server);

const uncalled = run({ file: "entry.ts", text: () => readme.replace("main(app)", "main") });
check("the default is typed: mounting `main` uncalled fails", uncalled.status !== 0 && /entry\.ts\(\d+,\d+\): error TS2345/.test(uncalled.out), uncalled);

// MO-8a: a `.d.rx` in `include` (the README's `"include": ["src"]`), with the JS module it declares
const decl = run(
  { include: ["."] },
  { file: "names.d.rx", text: () => "export pure fn shout(s: string): string\n" },
  { file: "names.ts", text: () => "export const shout = (s: string): string => s.toUpperCase();\n" },
  { file: "main.rx", text: t => t.replace('import { Row, Panel } from "./ui.rx"', 'import { Row, Panel } from "./ui.rx"\nimport { shout } from "./names"').replace('title="The shop"', 'title={shout("The shop")}') },
);
check("a .d.rx in include passes", decl.status === 0 && decl.out.trim() === "", decl);

// MO-8j over a tsconfig that names a compiler-printed signature (an RX package's dist/index.d.rx, `include:
// ["**/*.d.rx"]`, as the misuse benchmark's tracker does): it is not a declaration of JavaScript, so strict mode has no
// rows of it to verify, while the JS declaration beside it is still refused unverified. Before the fix strict mode read
// the signature as a declaration, threw on `fixed`, and the run exited 0 with no report.
{
  const sg = path.join(ws, "strict-sig"); fs.mkdirSync(path.join(sg, "dist"), { recursive: true });
  for (const f of fs.readdirSync(ws)) if (/^lib\.(js|d\.ts)$/.test(f)) fs.copyFileSync(path.join(ws, f), path.join(sg, f));
  fs.symlinkSync(path.join(ws, "node_modules"), path.join(sg, "node_modules"), "dir");
  fs.writeFileSync(path.join(sg, "tsconfig.json"), JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["**/*.d.rx"] }));
  fs.writeFileSync(path.join(sg, "dist/index.d.rx"), "// index.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2).\nexport statuses: fixed\nexport pure fn nextStatus(status: string)\n");
  fs.writeFileSync(path.join(sg, "lib.d.rx"), "export pure fn twice(n: number): number\n");
  const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--rx-strict"], { cwd: sg, encoding: "utf8" });
  check("strict: a compiler-printed signature the tsconfig names is not read as a JS declaration; the JS one beside it is still UNVERIFIED_ROW", r.status === 1 && /lib\.d\.rx:1:1 - error UNVERIFIED_ROW: twice/.test(r.stdout) && !/index\.d\.rx/.test(r.stdout) && !/threw/.test(r.stdout + r.stderr), { status: r.status, out: r.stdout + r.stderr });
  // control: a .d.rx that is neither (it reads as no declaration and no signature) is still read by strict mode, and
  // what that throws fails the run instead of passing it
  fs.writeFileSync(path.join(sg, "dist/index.d.rx"), "export statuses: fixed (\n");
  const bad = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--rx-strict"], { cwd: sg, encoding: "utf8" });
  check("control: a check that throws fails the run (exit 70, said: apart from tsc's own 2), never exit 0", bad.status === 70 && /the ReactiveScript checks threw/.test(bad.stdout), { status: bad.status, out: bad.stdout + bad.stderr });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
