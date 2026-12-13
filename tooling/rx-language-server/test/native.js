// The compiler's Node-API build answering in the WebAssembly build's place (src/rxc.js `native`; compiler/src/node.rs
// `serve`): only where it is that build's twin — both say the same `BUILD` (compiler/src/lib.rs: the crate's version and
// a hash of its sources and its lock, compiler/build.rs) — and then with the same answer to every request. A binding
// from another commit, one with no `serve`, one that throws: the WebAssembly build answers, as before.
//   node test/native.js            VERBOSE=1 prints each check's detail
// Needs both builds (`npm run build` in compiler/, `cargo build --lib --release --target wasm32-unknown-unknown`):
// without the binding nothing here is measured, and that is a failure, not a pass.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const repo = path.resolve(__dirname, "../../..");
const rxcJs = path.join(__dirname, "../src/rxc.js");

// `node test/native.js --answers`: this process's engine, and its answer to each request of the corpus (by hash)
function corpus() {
  const files = [], walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === "node_modules" || e.name.startsWith(".")) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith(".rx")) files.push(f); } };
  walk(path.join(repo, "examples")); walk(path.join(repo, "declarations"));
  const asks = [["prelude", {}], ["build", {}], ["nothing-of-the-kind", {}]];
  for (const f of files.sort()) {
    const text = fs.readFileSync(f, "utf8");
    if (f.endsWith(".d.rx")) { asks.push(["rows", { file: f }], ["declaration", { file: f }], ["rows", { file: f, text: text + "\n// one line more\n" }]); continue; }
    asks.push(["analyze", { file: f, overlays: { [f]: text }, spa: false }], ["analyze", { file: f, overlays: { [f]: text + "\n// a comment\n" }, spa: true }], ["analyze", { file: f, overlays: {}, whole: true, hosts: [], spa: false, all: true }], ["analyze", { file: f, overlays: { [f]: text.slice(0, Math.floor(text.length * 0.6)) }, spa: false }]);
    for (const m of text.matchAll(/^\s*import\b[^"'`;]*?\bfrom\s*["']([^"'.][^"']*)["']/gm)) asks.push(["lookup", { file: f, spec: m[1] }], ["lookup", { file: f, spec: m[1], below: true }]);
  }
  return asks;
}
if (process.argv[2] === "--answers") {
  const R = require(rxcJs), first = R.engine(), out = [];
  for (const [method, params] of corpus()) { let a; try { a = JSON.stringify(R.ask(method, params)); } catch (e) { a = `threw ${String(e?.message ?? e)}`; } out.push(crypto.createHash("sha256").update(a ?? "undefined").digest("hex").slice(0, 16)); }
  process.stdout.write(JSON.stringify({ first, last: R.engine(), answers: out, one: (() => { try { return R.ask("analyze", { file: path.join(repo, "examples/cart.rx"), overlays: {}, spa: false }); } catch (e) { return { threw: String(e?.message ?? e) }; } })() }));
  process.exit(0);
}

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(got)?.slice(0, 1500)}` : ""}`);
}
const { RXC: _rxc, RX_NATIVE: _n, ...clean } = process.env;   // (a run of this test under $RXC would ask the binary alone)
const answers = env => { const r = spawnSync(process.execPath, [__filename, "--answers"], { encoding: "utf8", env: { ...clean, ...env }, maxBuffer: 1 << 28 }); try { return JSON.parse(r.stdout); } catch { return { error: `${r.status} ${r.stderr}`.slice(0, 600) }; } };
const ws = path.join(__dirname, "../.test/native"); fs.rmSync(ws, { recursive: true, force: true }); fs.mkdirSync(ws, { recursive: true });
const binding = (name, code) => { const d = path.join(ws, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "index.js"), code); return path.join(d, "index.js"); };

const R = require(rxcJs), wasm = R.wasmPath();
const id = wasm && R.buildOf(fs.readFileSync(wasm));
check("the WebAssembly build's file says which build it is: the crate's version and a hash of what it was made from", /^rx-build-id=\d+\.\d+\.\d+\+[0-9a-f]{32};$/.test(id ?? ""), { wasm, id });
let real; try { real = require(path.join(repo, "compiler/index.js")); } catch (e) { real = { error: String(e?.message ?? e) }; }
const twin = typeof real.build === "function" && real.build() === id;
check("the Node-API build beside the compiler is that build's twin (else nothing below is measured: build both — `npm run build` in compiler/, `cargo build --lib --release --target wasm32-unknown-unknown`)", twin, { binding: typeof real.build === "function" ? real.build() : real.error ?? "an older build: no `build`", wasm: id });

const viaWasm = answers({ RX_NATIVE: "0" }), viaNative = answers({});
check("RX_NATIVE=0: the WebAssembly build answers, and says of itself what its file says", viaWasm.first === "wasm" && viaWasm.last === "wasm" && crypto.createHash("sha256").update(JSON.stringify(id)).digest("hex").slice(0, 16) === viaWasm.answers?.[1], { first: viaWasm.first, error: viaWasm.error });
check("by default the twin answers in process", viaNative.first === "native" && viaNative.last === "native", { first: viaNative.first, last: viaNative.last, error: viaNative.error });
const differing = (a, b) => (a.answers ?? []).flatMap((x, i) => x === b.answers?.[i] ? [] : [i]);
const n = viaWasm.answers?.length ?? 0;
check(`...with the WebAssembly build's answer to every request (${n} requests over examples/ and declarations/: analyze as written, a comment longer, whole-program, cut at 60%; rows, declaration, lookup, prelude, an unknown method)`, n > 300 && viaNative.answers?.length === n && differing(viaWasm, viaNative).length === 0, { n, differing: differing(viaWasm, viaNative).slice(0, 10) });

// ---- controls: each a binding in the twin's place
const PLANT = JSON.stringify({ planted: true });
const other = binding("other-commit", `module.exports = { __napiBindingTarget: "native", build: () => ${JSON.stringify(String(id).replace(/[0-9a-f];$/, c => (c[0] === "0" ? "1" : "0") + ";"))}, serve: () => ${JSON.stringify(PLANT)} };\n`);
const a = answers({ RX_NATIVE: other });
check("a binding of another build (its hash one digit off) is not asked: the WebAssembly build answers, every answer its own", a.first === "wasm" && differing(viaWasm, a).length === 0 && a.answers?.length === n, { first: a.first, differing: differing(viaWasm, a).slice(0, 5), error: a.error });
const liar = binding("same-id-other-answers", `module.exports = { __napiBindingTarget: "native", build: () => ${JSON.stringify(id)}, serve: () => ${JSON.stringify(PLANT)} };\n`);
const b = answers({ RX_NATIVE: liar });
check("...control of the comparison: a binding that says it is the twin and answers otherwise is asked, and every answer differs (what the check above would say of a twin that was none)", b.first === "native" && differing(viaWasm, b).length === n && JSON.stringify(b.one) === PLANT, { first: b.first, differing: differing(viaWasm, b).length, n });
const old = binding("no-serve", `module.exports = { __napiBindingTarget: "native", app: () => "{}" };\n`);
const c = answers({ RX_NATIVE: old });
check("a compiler from before `serve` (no `build` to ask) leaves the WebAssembly build to answer", c.first === "wasm" && differing(viaWasm, c).length === 0, { first: c.first, error: c.error });
const broken = binding("throws", `module.exports = { __napiBindingTarget: "native", build: () => ${JSON.stringify(id)}, serve: () => { throw new Error("the crate panicked"); } };\n`);
const d = answers({ RX_NATIVE: broken });
check("a twin that throws (a panic in the crate) is asked once: that request and every one after are the WebAssembly build's", d.first === "native" && d.last === "wasm" && differing(viaWasm, d).length === 0, { first: d.first, last: d.last, differing: differing(viaWasm, d).slice(0, 5) });
const wasi = binding("wasi", `module.exports = { __napiBindingTarget: "wasm32-wasi", build: () => ${JSON.stringify(id)}, serve: () => ${JSON.stringify(PLANT)} };\n`);
const w = answers({ RX_NATIVE: wasi });
check("the compiler's WASI build (what it loads where no binary fits the platform) is not asked, twin or not: this package's own WebAssembly build answers", w.first === "wasm" && differing(viaWasm, w).length === 0, { first: w.first, error: w.error });
const absent = answers({ RX_NATIVE: path.join(ws, "nowhere/index.js") });
check("no binding there at all (another platform's install): the WebAssembly build", absent.first === "wasm" && differing(viaWasm, absent).length === 0, { first: absent.first, error: absent.error });
// the other way round: the WebAssembly build is another commit's (its file says another hash), the binding is as it was
if (wasm && id) {
  const bytes = fs.readFileSync(wasm), at = bytes.indexOf(id), copy = path.join(ws, "other.wasm");
  const flipped = Buffer.from(bytes); flipped[at + id.length - 2] = flipped[at + id.length - 2] === 0x30 ? 0x31 : 0x30; fs.writeFileSync(copy, flipped);
  const e = answers({ RX_WASM: copy });
  check("a WebAssembly build of another commit beside this binding: the WebAssembly build answers", e.first === "wasm" && e.answers?.length === n && differing(viaWasm, e).filter(i => i !== 1).length === 0, { first: e.first, differing: differing(viaWasm, e).slice(0, 5), error: e.error });
}
// rx-tsc's own answer on a project, both ways
{
  const app = path.join(ws, "app"); fs.mkdirSync(path.join(app, "node_modules/@reactivescript"), { recursive: true });
  for (const f of fs.readdirSync(path.join(repo, "examples/shop"))) fs.copyFileSync(path.join(repo, "examples/shop", f), path.join(app, f));
  for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(app, "node_modules", f), "dir");
  fs.symlinkSync(path.join(repo, "runtime"), path.join(app, "node_modules/@reactivescript/runtime"), "dir");
  fs.writeFileSync(path.join(app, "api.d.ts"), "export declare function checkout(items: { id: number; qty: number }[], coupon: string): Promise<{ id: number }>;\nexport declare function fetchProducts(): Promise<{ id: number; name: string; price: number }[]>;\nexport declare function validateCoupon(code: string): Promise<number>;\n");
  fs.writeFileSync(path.join(app, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"] }, include: ["*.rx", "*.ts"] }));
  const broke = path.join(app, "cart.rx"), was = fs.existsSync(broke) ? fs.readFileSync(broke, "utf8") : null;
  const tsc = env => { const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: app, encoding: "utf8", env: { ...clean, ...env } }); return `${r.status}\n${r.stdout}\n${r.stderr}`; };
  const good = [tsc({}), tsc({ RX_NATIVE: "0" })];
  const main = fs.readdirSync(app).filter(f => f.endsWith(".rx") && !f.endsWith(".d.rx")).sort()[0], text = fs.readFileSync(path.join(app, main), "utf8");
  fs.writeFileSync(path.join(app, main), text + "\nexport component Broken() { n = 1\n  n.nothing()\n  effect () { n := n + 1 }\n  <p>{n}</p> }\n");
  const bad = [tsc({}), tsc({ RX_NATIVE: "0" })];
  fs.writeFileSync(path.join(app, main), text); if (was !== null) fs.writeFileSync(broke, was);
  check("rx-tsc prints the same, and exits the same, through either build: a clean project, and one with a type error and a checker error", good[0] === good[1] && /^0\n/.test(good[0]) && bad[0] === bad[1] && !/^0\n/.test(bad[0]), { good: good.map(x => x.slice(0, 300)), bad: bad.map(x => x.slice(0, 500)) });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
