// Real disk commands, including a hoisted installation and two clients of its draft.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync, execFile } = require("node:child_process");
const runAsync = require("node:util").promisify(execFile);
const { analysis, setDocuments } = require("../src/index.js");
const { ensureDeclarations } = require("../src/generate.js");
const rxc = process.env.RXC || path.resolve(__dirname, "../../../compiler/target/release/rxc");
const root = fs.mkdtempSync(path.join(__dirname, "refresh-"));
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const read = f => fs.readFileSync(f, "utf8");
const pkg = path.join(root, "node_modules/desk");
const draft = path.join(root, "node_modules/.rx-types/desk.d.rx");
const main = path.join(root, "a/main.rx");
const other = path.join(root, "b/main.rx");
const program = name => `import { ${name} } from "desk"
export default component App() {
  <button onClick={() => { ${name}() }}>Go</button>
}`;
function run(bin, args, env = {}) {
  const r = spawnSync(bin, args, { cwd: path.dirname(main), encoding: "utf8", env: { ...process.env, RXC: rxc, ...env } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout;
}
const emit = (file = main, env) => JSON.parse(run(rxc, ["app", file, "--spa"], env));
const tsc = () => run(process.execPath, [path.resolve(__dirname, "../bin/tsc.js"), "-p", "."]);
const built = result => assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result.error));
async function test() {
  put(pkg + "/package.json", JSON.stringify({ name: "desk", version: "1.0.0", types: "index.d.ts" }));
  put(pkg + "/index.d.ts", ["ship", "audit", "page"].map(n => `export function ${n}(): number;`).join("\n"));
  put(path.join(root, "a/tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, skipLibCheck: true,
    jsx: "preserve", jsxImportSource: "@solidjs/web", target: "ES2022", module: "ESNext", moduleResolution: "Bundler", types: [] }, include: ["*.rx"] }));
  fs.mkdirSync(path.join(root, "node_modules/@solidjs"));
  fs.symlinkSync(path.resolve(__dirname, "../../../ref/node_modules/@solidjs/web"), path.join(root, "node_modules/@solidjs/web"), "dir");

  put(main, program("ship"));
  tsc();
  const one = read(draft);
  put(main, program("audit"));
  assert.equal(emit(main, { RX_GENERATE: "0" }).diagnostics[0].code, "NOT_EXPORTED");
  built(emit());
  const both = read(draft);
  assert.match(both, /@ covers audit ship$/m);
  tsc();
  assert.equal(read(draft), both);
  fs.unlinkSync(draft);
  built(emit());
  assert.match(read(draft), /@ covers audit$/m);
  put(draft, one);
  run(rxc, ["check", main]);
  assert.equal(read(draft), both);
  put(draft, one);
  run(rxc, ["project", main]);
  assert.equal(read(draft), both);
  fs.unlinkSync(draft);
  tsc();
  assert.match(read(draft), /@ covers audit$/m);
  put(other, program("ship"));
  built(emit(other));
  assert.equal(read(draft), both);
  put(other, program("page"));
  run(rxc, ["compile", other, "--out", "out"]);
  assert.match(read(draft), /@ covers audit page ship$/m);
  built(emit());
  put(main, program("missing"));
  for (let i = 0; i < 2; i++) assert.equal(emit().diagnostics[0].code, "NOT_EXPORTED");
  const pure = 'import pure { audit } from "desk"\nexport default component App() { <p>{audit()}</p> }';
  const plain = pure.replace("import pure", "import");
  put(main, pure);
  const cached = read(draft);
  built(emit());
  tsc();
  assert.equal(read(draft), cached);
  fs.unlinkSync(draft);
  built(emit(main, { RX_GENERATE: "0" }));
  assert.ok(!fs.existsSync(draft));
  built(emit());
  tsc();
  fs.unlinkSync(draft);
  tsc();
  built(emit());
  put(draft, one);
  run(rxc, ["check", main]);
  assert.equal(read(draft), both);
  put(main, plain);
  assert.ok(emit().diagnostics.some(d => d.code === "IO_IN_REACTIVE"));
  put(main, pure);
  built(emit());
  // A cache location alone cannot turn a person's IO declaration into a default.
  const conflict = "export fn audit(): number\n";
  put(draft, conflict);
  assert.ok(emit().diagnostics.some(d => d.code === "IMPORT_ROW_MISMATCH"));
  put(draft, both);
  put(pkg + "/index.d.rx", "//@ generated desk (shipped)\n" + conflict);
  assert.ok(emit().diagnostics.some(d => d.code === "IMPORT_ROW_MISMATCH"));
  fs.unlinkSync(pkg + "/index.d.rx");
  console.log("✓ CLI first, checker first, shared draft, missing export and purity");

  // A local install without TS types must not inherit another copy's rows.
  const local = path.join(root, "b/node_modules/desk");
  put(local + "/package.json", JSON.stringify({ name: "desk", version: "2.0.0", main: "index.js" }));
  put(local + "/index.js", "export function localOnly() {}");
  put(other, program("localOnly"));
  const shared = read(draft);
  built(emit(other));
  assert.equal(read(draft), shared);
  fs.rmSync(local, { recursive: true });
  console.log("✓ a nested untyped install cannot consume an ancestor's draft");

  put(draft, one);
  const overlay = path.join(root, "rx-types/desk.d.rx");
  const authored = "export pure fn audit(): number trusted\n";
  put(overlay, conflict);
  assert.ok(emit().diagnostics.some(d => d.code === "IMPORT_ROW_MISMATCH"));
  put(overlay, authored);
  built(emit());
  assert.equal(read(overlay), authored);
  assert.equal(read(draft), one);
  put(main, program("page"));
  assert.equal(emit().diagnostics[0].code, "NOT_EXPORTED");
  fs.unlinkSync(overlay);
  put(draft, authored);
  assert.equal(ensureDeclarations(main)[0].status, "declared");
  assert.equal(emit().diagnostics[0].code, "NOT_EXPORTED");
  assert.equal(read(draft), authored);
  console.log("✓ authored declarations take precedence and stay byte-identical");

  put(draft, one);
  assert.deepEqual(analysis(main, pure).diagnostics, []);
  assert.ok(analysis(main, plain).diagnostics.some(d => d.code === "IO_IN_REACTIVE"));
  assert.deepEqual(analysis(main, pure).diagnostics, []);
  put(overlay, conflict);
  assert.ok(analysis(main, pure).diagnostics.some(d => d.code === "IMPORT_ROW_MISMATCH"));
  fs.unlinkSync(overlay);
  assert.deepEqual(analysis(main, pure).diagnostics, []);
  put(draft, one);
  analysis(main, program("ship"));
  assert.deepEqual(analysis(main, program("page")).diagnostics, []);
  assert.match(read(draft), /@ covers page ship$/m);
  const types = read(pkg + "/index.d.ts");
  put(pkg + "/index.d.ts", types.replace("function page", "function renamed"));
  assert.ok(analysis(main, program("page")).diagnostics.some(d => d.code === "NOT_EXPORTED"));
  put(pkg + "/index.d.ts", types);
  assert.deepEqual(analysis(main, program("page")).diagnostics, []);
  const child = path.join(root, "a/child.rx");
  const entry = 'import { Panel } from "./child"\nexport default component App() { <Panel /> }';
  const childText = name => program(name).replace("default component App", "component Panel");
  put(child, childText("page"));
  let text = childText("page");
  setDocuments(() => ({ [child]: text }));
  analysis(main, entry);
  text = childText("audit");
  assert.deepEqual(analysis(main, entry).diagnostics, []);
  assert.match(read(draft), /@ covers audit page$/m);
  console.log("✓ editor changes names in place, including an unsaved relative dependency");
  fs.unlinkSync(draft);
  const results = await Promise.all(["ship", "page", "audit"].map(async name => {
    const file = path.join(root, name, "main.rx");
    put(file, program(name));
    const { stdout } = await runAsync(rxc, ["app", file, "--spa"]);
    return JSON.parse(stdout);
  }));
  results.forEach(built);
  assert.match(read(draft), /@ covers audit page ship$/m);
  console.log("✓ simultaneous builds sharing one installation keep every requested row");
}
test().finally(() => {
  setDocuments(() => ({}));
  fs.rmSync(root, { recursive: true, force: true });
});
