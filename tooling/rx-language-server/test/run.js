// The language server, driven over LSP as an editor drives it, on a copy of examples/shop: hover, go to definition across
// modules, completion while typing, TypeScript's type errors and the crate's diagnostics, each placed on the .rx.
// Needs compiler/ built (cargo build --release) and Solid's types (ref/node_modules, via ref/scripts/solid-next.sh).
//   node test/run.js            VERBOSE=1 prints each answer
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
  include: ["*.rx", "*.ts", "feature/*.rx"],
}, null, 2));

const kit = path.join(ws, "feature/node_modules/kit");
fs.mkdirSync(kit, { recursive: true });
fs.writeFileSync(path.join(kit, "package.json"), JSON.stringify({
  name: "kit", version: "1.0.0",
  exports: { ".": { reactivescript: "./index.d.rx", types: "./index.d.ts", default: "./index.js" } },
}));
fs.writeFileSync(path.join(kit, "index.d.rx"), "// kit.rx — signature (09-modules MO-3).\nexport action save\n");
fs.writeFileSync(path.join(kit, "index.d.ts"), "export declare function save(): void;");
fs.writeFileSync(path.join(ws, "feature/barrel.rx"), 'export { save as commit } from "kit"');
fs.writeFileSync(path.join(ws, "feature/view.rx"), [
  'import { commit } from "./barrel.rx"',
  'export context theme: string',
  'component Badge() { <b>{use theme}</b> }',
  'export default component App() {',
  '  source n := 0',
  '  provide theme = "blue"',
  '  <Badge />',
  '  <button title="🌱" onClick={commit()}>{n}</button>',
  '}',
].join("\n"));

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
  const unb = await server.updateTextDocument(cart.uri, [{ range: { start: at(te, ":= 42", 3), end: at(te, ":= 42", 5) }, newText: '""' }]);
  const ut = unb.getText();
  const unb2 = await server.updateTextDocument(cart.uri, [{ range: { start: at(ut, "newest = cart", 9), end: at(ut, "newest = cart", 13) }, newText: "nope" }]);
  const nt = unb2.getText();
  const dg2 = await server.sendDocumentDiagnosticRequest(cart.uri);
  const rx = (dg2.items ?? []).find(d => d.source === "rx");
  check("an undeclared name is the crate's diagnostic, with its rule", rx && rx.range.start.line === at(nt, "newest = nope").line && /SCOPE|RG-/.test(rx.message), dg2.items);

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

  console.log("reactive semantics");
  const page = await server.openTextDocument(path.join(ws, "feature/view.rx"), "reactivescript");
  const src = page.getText();
  const saveAt = at(src, "commit()", 2);
  const action = await server.sendHoverRequest(page.uri, saveAt);
  check("action hover keeps the type and explains the invocation restriction", /action/i.test(hoverText(action)) && /handler/i.test(hoverText(action)) && /void/.test(hoverText(action)), action);
  const badge = await server.sendHoverRequest(page.uri, at(src, "<Badge", 2));
  check("component hover names required contexts", /requires.*theme/i.test(hoverText(badge)), badge);
  const owned = await server.sendHoverRequest(page.uri, at(src, "n := 0"));
  check("local state has ownership information", /source/i.test(hoverText(owned)) && /owner|owned/i.test(hoverText(owned)), owned);
  const defs = await server.sendDefinitionRequest(page.uri, saveAt);
  check("definition follows a barrel to the installed .d.rx", defs?.some(x => String(x.targetUri ?? x.uri).endsWith("/kit/index.d.rx") && (x.targetSelectionRange ?? x.range).start.line === 1), defs);
  const dep = await server.openTextDocument(path.join(ws, "feature/barrel.rx"), "reactivescript");
  const original = dep.getText();
  const replaceBarrel = newText => server.updateTextDocument(dep.uri, [{
    range: { start: dep.positionAt(0), end: dep.positionAt(dep.getText().length) }, newText,
  }]);
  const initial = await server.sendDocumentDiagnosticRequest(page.uri);
  check("the package action is rejected in the view", initial.items.some(d => d.code === "ACTION_CALLED_IN_OWNED_SCOPE"), initial.items);
  await replaceBarrel("export fn commit() => 42");
  const fresh = await server.sendHoverRequest(page.uri, at(src, "commit }", 2));
  check("an unsaved change in another file updates the reactive hover", /pure function/i.test(hoverText(fresh)), fresh);
  const changed = await server.sendDocumentDiagnosticRequest(page.uri);
  check("the unchanged view loses the stale action diagnostic", !changed.items.some(d => d.code === "ACTION_CALLED_IN_OWNED_SCOPE"), changed.items);
  await replaceBarrel(original);
  const issues = (await server.sendDocumentDiagnosticRequest(page.uri)).items;
  const err = issues.find(d => d.code === "ACTION_CALLED_IN_OWNED_SCOPE");
  check("the diagnostic traces the barrel and package", err?.relatedInformation?.length === 2 && err.relatedInformation[1].location.uri.endsWith("/kit/index.d.rx"), err);
  if (err) {
    const actions = await server.sendCodeActionsRequest(page.uri, err.range, { diagnostics: [err] });
    const fix = actions.find(x => /onClick handler/.test(x.title));
    const edits = fix?.edit?.changes?.[page.uri] ?? fix?.edit?.documentChanges?.[0]?.edits;
    check("fix wraps only the offending call, preserving UTF-16 offsets", edits?.[0].newText === "() => { commit() }" && page.getText(edits[0].range) === "commit()", actions);
    if (edits) {
      await server.updateTextDocument(page.uri, edits);
      const after = await server.sendDocumentDiagnosticRequest(page.uri);
      check("applying the quick fix clears the error", !after.items.some(d => d.source === "rx"), after.items);
    }
  }

  await server.shutdown();
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
