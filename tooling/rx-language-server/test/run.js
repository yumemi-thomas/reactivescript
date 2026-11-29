// The language server, driven over LSP as an editor drives it, on a copy of examples/shop: hover, go to definition across
// modules, completion while typing, TypeScript's type errors and the crate's diagnostics, each placed on the .rx.
// Needs compiler/ built (cargo build --release) and Solid's types (ref/node_modules, via ref/scripts/solid-next.sh).
//   node test/run.js            VERBOSE=1 prints each answer
// (MO-8v) The modules these tests draft are stand-ins for their types: a body of one line that does nothing. What the code
// proves is test/words.js's; here the draft is the types' alone, as `rx-declare --no-infer` writes it.
process.env.RX_DECLARE_INFER = "0";
const { startLanguageServer } = require("@volar/test-utils");
const { URI } = require("vscode-uri");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const ws = path.join(__dirname, "../.test/shop");
fs.rmSync(ws, { recursive: true, force: true });
fs.mkdirSync(ws, { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "examples/shop"))) fs.copyFileSync(path.join(repo, "examples/shop", f), path.join(ws, f));
fs.writeFileSync(path.join(ws, "api.d.ts"), "export declare function checkout(items: { id: number; qty: number }[], coupon: string): Promise<{ id: number }>;\n");
fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(ws, "node_modules"), "dir");
fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({
  compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
  include: ["*.rx", "*.ts"],
}, null, 2));

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  const shown = Array.isArray(got) ? got.map(d => (d?.source ? { source: d.source, code: d.code, message: d.message, range: d.range } : d)) : got;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(shown)?.slice(0, ok ? 600 : 4000)}` : ""}`);
}
/** The position of the `n`th `needle` in `text`, `delta` characters into it. */
function at(text, needle, delta = 0, n = 1) {
  let i = -1;
  for (let k = 0; k < n; k++) { i = text.indexOf(needle, i + 1); if (i < 0) throw new Error(`no ${needle}`); }
  i += delta;
  const before = text.slice(0, i).split("\n");
  return { line: before.length - 1, character: before[before.length - 1].length };
}
const hoverText = h => !h ? "" : typeof h.contents === "string" ? h.contents : Array.isArray(h.contents) ? h.contents.map(c => c.value ?? c).join("\n") : h.contents.value;

(async () => {
  // SERVER: another build of it, such as the extension's bundle (tooling/vscode-rx/dist/server.js)
  const server = startLanguageServer(process.env.SERVER ? path.resolve(process.env.SERVER) : path.join(__dirname, "../bin/server.js"), ws);
  await server.initialize(URI.file(ws).toString(), { typescript: { tsdk: path.dirname(require.resolve("typescript")) } });
  const cartFile = path.join(ws, "cart.rx");
  const cart = await server.openTextDocument(cartFile, "reactivescript");
  const text = cart.getText();

  console.log("hover");
  const h1 = await server.sendHoverRequest(cart.uri, at(text, "count = cart.reduce", 9));
  check("a source's type: `cart` is Line[]", /Line\[\]/.test(hoverText(h1)), h1);
  const h2 = await server.sendHoverRequest(cart.uri, at(text, "export subtotal", 8));
  check("an equation's type: `subtotal` is number", /subtotal: number/.test(hoverText(h2)), h2);
  const h3 = await server.sendHoverRequest(cart.uri, at(text, "qtyOf(p.id)", 1));
  check("a function: `qtyOf(id: number): number`", /qtyOf\(id: number\): number/.test(hoverText(h3)), h3);

  console.log("go to definition");
  const d1 = await server.sendDefinitionRequest(cart.uri, at(text, "products.reduce", 2));
  const t1 = d1?.[0]?.targetUri ?? d1?.[0]?.uri;
  check("`products` goes to catalog.rx", String(t1).endsWith("catalog.rx"), d1);
  const d2 = await server.sendDefinitionRequest(cart.uri, at(text, "qtyOf(p.id)", 1));
  const r2 = d2?.[0]?.targetSelectionRange ?? d2?.[0]?.range;
  check("`qtyOf` goes to its declaration on line 13", String(d2?.[0]?.targetUri ?? d2?.[0]?.uri).endsWith("cart.rx") && r2?.start.line === at(text, "export fn qtyOf").line, d2);

  console.log("references and rename");
  const refs = await server.sendReferencesRequest(cart.uri, at(text, "export count", 8), { includeDeclaration: true });
  check("`count` is referenced in cart.rx and beyond", (refs ?? []).length >= 3, refs?.map(r => `${path.basename(r.uri)}:${r.range.start.line + 1}`));

  console.log("completion while typing");
  const lines = text.split("\n"); const end = { line: lines.length - 1, character: lines[lines.length - 1].length };
  const typed = await server.updateTextDocument(cart.uri, [{ range: { start: end, end }, newText: "\nnewest = cart." }]);
  const tt = typed.getText();
  const c1 = await server.sendCompletionRequest(cart.uri, at(tt, "newest = cart.", "newest = cart.".length));
  const labels = (c1?.items ?? []).map(i => i.label);
  check("after `cart.`: array members (`reduce`, `length`)", labels.includes("reduce") && labels.includes("length"), labels.slice(0, 20));
  const c2 = await server.sendCompletionRequest(cart.uri, at(tt, "newest = ca", "newest = ca".length));
  check("in an expression: names in scope (`cart`, `count`, `qtyOf`)", ["cart", "count", "qtyOf"].every(l => (c2?.items ?? []).some(i => i.label === l)), (c2?.items ?? []).map(i => i.label).slice(0, 30));

  console.log("diagnostics");
  const dg0 = await server.sendDocumentDiagnosticRequest(cart.uri);
  check("a half-typed line is a parse error on that line (07)", (dg0.items ?? []).some(d => d.code === "PARSE" && d.range.start.line === at(tt, "newest").line), dg0.items);
  await server.updateTextDocument(cart.uri, [{ range: { start: at(tt, "newest = cart."), end: at(tt, "newest = cart.", "newest = cart.".length) }, newText: "newest = cart" }]);
  const typeErr = await server.updateTextDocument(cart.uri, [{ range: { start: at(text, 'orderError: string := ""', 22), end: at(text, 'orderError: string := ""', 24) }, newText: "42" }]);
  const te = typeErr.getText();
  const dg1 = await server.sendDocumentDiagnosticRequest(cart.uri);
  const ts1 = (dg1.items ?? []).find(d => String(d.code) === "2345" || String(d.code) === "2322");
  check("a type error (`string := 42`) is TypeScript's, on the `42`", ts1 && ts1.range.start.line === at(te, ":= 42").line && ts1.range.start.character === at(te, ":= 42", 3).character, dg1.items);
  check("...once: the checker's, and not the editor's TypeScript's beside it", (dg1.items ?? []).filter(d => d.source === "ts" && d.severity === 1 && d.range.start.line === ts1?.range.start.line).length === 1, dg1.items);
  const unb = await server.updateTextDocument(cart.uri, [{ range: { start: at(te, ":= 42", 3), end: at(te, ":= 42", 5) }, newText: '""' }]);
  const ut = unb.getText();
  const unb2 = await server.updateTextDocument(cart.uri, [{ range: { start: at(ut, "newest = cart", 9), end: at(ut, "newest = cart", 13) }, newText: "nope" }]);
  const nt = unb2.getText();
  const dg2 = await server.sendDocumentDiagnosticRequest(cart.uri);
  const rx = (dg2.items ?? []).find(d => d.source === "rx");
  check("an undeclared name is the crate's diagnostic, with its rule", rx && rx.range.start.line === at(nt, "newest = nope").line && /SCOPE|RG-/.test(rx.message), dg2.items);
  // spec/99 *Where a diagnostic is*: the squiggle is the name it is about, `nope`, and not the line
  check("...placed on the name: its range is `nope`, start and end", rx && rx.range.start.character === at(nt, "newest = nope", 9).character && rx.range.end.line === rx.range.start.line && rx.range.end.character === at(nt, "newest = nope", 13).character, rx);

  // 11 CP-8h: a module saved with a byte-order mark, or with lone `\r` line ends after a line comment: the crate's diagnostic
  // on its line and at its character in the text the client holds (LSP's lines; a mark the client keeps is a character)
  const lspAt = (t, i) => { let line = 0, ls = 0; for (let k = 0; k < i; k++) if (t[k] === "\n" || (t[k] === "\r" && t[k + 1] !== "\n")) { line++; ls = k + 1; } return { line, character: i - ls }; };
  for (const [name, saved] of [["a byte-order mark", "\ufeffbad = nope\nexport component Bom() {\n  <p>{bad}</p>\n}\n"], ["lone \\r line ends after a line comment", "// saved on a classic Mac\rsource n := 0\rbad = nope\rexport component Cr() {\r  <p>{bad}{n}</p>\r}\r"]]) {
    const f = path.join(ws, `${name.replace(/\W+/g, "-")}.rx`);
    fs.writeFileSync(f, saved);
    const doc = await server.openTextDocument(f, "reactivescript"), held = doc.getText();
    const ds = (await server.sendDocumentDiagnosticRequest(doc.uri)).items ?? [], d = ds.find(x => x.source === "rx");
    const want = lspAt(held, held.indexOf("bad = nope") + 6), end = lspAt(held, held.indexOf("bad = nope") + 10);
    check(`saved with ${name}: the undeclared name on its line, at its character, and only the name`, d && d.code === "UNBOUND" && d.range.start.line === want.line && d.range.start.character === want.character && d.range.end.line === end.line && d.range.end.character === end.character, { want, end, ds });
    fs.rmSync(f);
  }

  // 99, the advisory rows: advice about a correct program is shown as information, on its statement, and is no error
  {
    fs.writeFileSync(path.join(ws, "advice-page.js"), "export function setTitle(t) { globalThis.title = t; }\n");
    const f = path.join(ws, "advised.rx");
    fs.writeFileSync(f, 'import { setTitle } from "./advice-page.js"\nexport component Advised() {\n  source qty := 1\n  total = qty * 5\n  effect () { setTitle(`cart: ${total}`) }\n  <button onClick={() => { qty := qty + 1 }}>{total}</button>\n}\n');
    const doc = await server.openTextDocument(f, "reactivescript");
    const ds = ((await server.sendDocumentDiagnosticRequest(doc.uri)).items ?? []).filter(d => d.source === "rx");
    check("advice (SNAPSHOT_IN_EFFECT) is shown as information on its statement, and nothing as an error", ds.length === 1 && ds[0].code === "SNAPSHOT_IN_EFFECT" && ds[0].severity === 3 && ds[0].range.start.line === 4 && /EF-1/.test(ds[0].message), ds);
    fs.rmSync(f); fs.rmSync(path.join(ws, "advice-page.js"));
  }

  // another module's unsaved text is what its importers are checked against
  const other = await server.openTextDocument(path.join(ws, "main.rx"), "reactivescript");
  const clean = ((await server.sendDocumentDiagnosticRequest(other.uri)).items ?? []).filter(d => d.source === "ts" && d.severity === 1).length;
  const uiDoc = await server.openTextDocument(path.join(ws, "ui.rx"), "reactivescript"), uiText = uiDoc.getText();
  const where = at(uiText, "product: Product", 9);
  await server.updateTextDocument(uiDoc.uri, [{ range: { start: where, end: { line: where.line, character: where.character + 7 } }, newText: "number" }]);
  const after = ((await server.sendDocumentDiagnosticRequest(other.uri)).items ?? []).filter(d => d.source === "ts" && d.severity === 1);
  check("an unsaved edit of one module is an error in another that imports it", clean === 0 && after.some(d => String(d.code) === "2322"), { clean, after });
  await server.updateTextDocument(uiDoc.uri, [{ range: { start: where, end: { line: where.line, character: where.character + 6 } }, newText: "Product" }]);
  check("...and none once it is undone", ((await server.sendDocumentDiagnosticRequest(other.uri)).items ?? []).filter(d => d.source === "ts" && d.severity === 1).length === 0);

  console.log("views");
  const main = await server.openTextDocument(path.join(ws, "main.rx"), "reactivescript");
  const mt = main.getText();
  const h4 = await server.sendHoverRequest(main.uri, at(mt, "<Row", 2));
  check("a component's tag hovers as its function (`<Row>`)", /function Row/.test(hoverText(h4)), h4);
  const d4 = await server.sendDefinitionRequest(main.uri, at(mt, "<Row", 2));
  check("`<Row>` goes to ui.rx", String(d4?.[0]?.targetUri ?? d4?.[0]?.uri).endsWith("ui.rx"), d4);
  const h5 = await server.sendHoverRequest(main.uri, at(mt, "product={p}", 1));
  check("a prop hovers with its type (`product: Product`)", /product: Product/.test(hoverText(h5)), h5);
  const ui = await server.openTextDocument(path.join(ws, "ui.rx"), "reactivescript");
  const uit = ui.getText();
  const typedUi = await server.updateTextDocument(ui.uri, [{ range: { start: at(uit, "{props.product.name}", 15), end: at(uit, "{props.product.name}", 19) }, newText: "" }]);
  const c3 = await server.sendCompletionRequest(ui.uri, at(typedUi.getText(), "{props.product.}", 15));
  const l3 = (c3?.items ?? []).map(i => i.label);
  check("in markup, after `props.product.`: Product's fields", l3.includes("name") && l3.includes("price"), l3.slice(0, 20));
  const h6 = await server.sendHoverRequest(ui.uri, at(uit, "onClick", 2));
  check("an attribute hovers as Solid's JSX type", /onClick/.test(hoverText(h6)), h6);

  await server.shutdown();
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
