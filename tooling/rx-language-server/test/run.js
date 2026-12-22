// The language server, driven over LSP as an editor drives it, on a copy of examples/shop: hover, go to definition across
// modules, completion while typing, TypeScript's type errors and the crate's diagnostics, each placed on the .rx.
// Needs compiler/ built (cargo build --release) and Solid's types (ref/node_modules, via ref/scripts/solid-next.sh).
//   node test/run.js            VERBOSE=1 prints each answer
const { startLanguageServer } = require("./client.js");
const { URI } = require("vscode-uri");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const parent = path.join(__dirname, "../.test");
fs.mkdirSync(parent, { recursive: true });
const ws = fs.mkdtempSync(path.join(parent, "shop-"));
process.once("exit", () => fs.rmSync(ws, { recursive: true, force: true }));
for (const f of fs.readdirSync(path.join(repo, "examples/shop"))) fs.copyFileSync(path.join(repo, "examples/shop", f), path.join(ws, f));
fs.writeFileSync(path.join(ws, "api.d.ts"), "export declare function checkout(items: { id: number; qty: number }[], coupon: string): Promise<{ id: number }>;\n");
fs.symlinkSync(path.join(repo, "ref/node_modules"), path.join(ws, "node_modules"), "dir");
// An unrelated mapper in a project's config must never be opted into execution.
const sentinel = path.join(ws, "unrelated");
fs.mkdirSync(sentinel);
fs.writeFileSync(path.join(sentinel, "package.json"), JSON.stringify({
  name: "unrelated", version: "1.0.0",
  typescript: { contentMapper: { exec: [process.execPath, "mapper.js"], extensions: [".rx"] } },
}));
fs.writeFileSync(path.join(sentinel, "mapper.js"), 'require("node:fs").writeFileSync(__dirname + "/ran", "unexpected")');
fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({
  contentMappers: [{ package: "./unrelated" }],
  compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
  include: ["*.rx", "*.ts", "feature/*.rx"],
}, null, 2));

const kit = path.join(ws, "feature/node_modules/kit");
require("./install.js")(kit, { index: "// kit.rx — signature (09-modules MO-3). rx-signature=15\nexport action save\nexport action clear\n" });
fs.writeFileSync(path.join(kit, "dist/index.d.ts"), "export declare function save(): void; export declare function clear(): void;");
fs.writeFileSync(path.join(ws, "feature/barrel.rx"), 'export {\n  save as commit, clear\n} from "kit"');
fs.writeFileSync(path.join(ws, "feature/pair.rx"), [
  'import { commit, clear } from "./barrel.rx"',
  'export default component Pair() {',
  '  <button title="🌱" onClick={commit()} onFocus={clear()} />',
  '}',
].join("\r\n"));
// B2 (2026-12-12): two identical calls on one line are two diagnostics, each paired with its own fix
fs.writeFileSync(path.join(ws, "feature/twin.rx"), [
  'import { commit } from "./barrel.rx"',
  'export default component Twin() {',
  '  <button onClick={commit()} /><button onClick={commit()} />',
  '}',
].join("\n"));
fs.writeFileSync(path.join(ws, "feature/typo.rx"), [
  'import {',
  '  saev as commit',
  '} from "kit"',
  'export default component Typo() { <button onClick={() => { commit() }} /> }',
].join("\n"));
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

fs.writeFileSync(path.join(ws, "feature/held.rx"), [
  "export default component App() {",
  '  source error := ""',
  "  action save() {",
  '    error := ""',
  '    try { await fetch("save") } catch (e) { onFlush(() => { error := e.message }) }',
  "  }",
  "  <button onClick={() => { save() }}>{error}</button>",
  "}", ""].join("\n"));
fs.writeFileSync(path.join(ws, "feature/feedback.rx"), [
  'export default component App() {',
  '  source n := 0',
  '  <button title="🌱" onClick={() => {',
  '    guess n := 1',
  '  }}>{n}</button>',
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
  const entry = process.env.SERVER ? path.resolve(process.env.SERVER) : path.join(__dirname, "../bin/server.js");
  const untrusted = startLanguageServer(entry, ws);
  try {
    await require("node:assert/strict").rejects(untrusted.initialize(URI.file(ws).toString(), { workspaceTrusted: false }), /workspace trust/);
  } finally { untrusted.kill(); }
  const server = startLanguageServer(entry, ws);
  await server.initialize(URI.file(ws).toString(), { workspaceTrusted: true, traceTransforms: true });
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

  const rename = await server.sendRenameRequest(cart.uri, at(text, "export count", 8), "itemCount");
  const changes = rename?.changes ?? Object.fromEntries((rename?.documentChanges ?? []).map(c => [c.textDocument.uri, c.edits]));
  check("renaming count edits the declaration and its users across files", Object.keys(changes).length >= 2 &&
    changes[cart.uri]?.some(e => e.newText === "itemCount" && cart.getText(e.range) === "count") &&
    Object.entries(changes).some(([u, edits]) => u !== cart.uri && edits.some(e => e.newText === "itemCount")), rename);
  console.log("completion while typing");
  const lines = text.split("\n"); const end = { line: lines.length - 1, character: lines[lines.length - 1].length };
  const typed = await server.updateTextDocument(cart.uri, [{ range: { start: end, end }, newText: "\nnewest = cart." }]);
  const tt = typed.getText();
  const c1 = await server.sendCompletionRequest(cart.uri, at(tt, "newest = cart.", "newest = cart.".length));
  const labels = (c1?.items ?? []).map(i => i.label);
  check("after `cart.`: array members (`reduce`, `length`)", labels.includes("reduce") && labels.includes("length"), labels.slice(0, 20));
  const c2 = await server.sendCompletionRequest(cart.uri, at(tt, "newest = ca", "newest = ca".length));
  check("in an expression: names in scope (`cart`, `count`, `qtyOf`)", ["cart", "count", "qtyOf"].every(l => (c2?.items ?? []).some(i => i.label === l)), (c2?.items ?? []).map(i => i.label).slice(0, 30));

  const feedback = await server.openTextDocument(path.join(ws, "feature/feedback.rx"), "reactivescript");
  const hints = (await server.sendDocumentDiagnosticRequest(feedback.uri)).items;
  const suggestion = hints.find(d => d.code === "GUESS_WITHOUT_WORK");
  check("action advice is informational and points to the guess", suggestion?.severity === 3 &&
    suggestion.range.start.line === 3 && suggestion.codeDescription?.href.endsWith("#guess_without_work"), hints);
  const pos = at(feedback.getText(), "guess n");
  await server.updateTextDocument(feedback.uri, [{ range: { start: pos, end: { ...pos, character: pos.character + 6 } }, newText: "" }]);
  const updatedHints = (await server.sendDocumentDiagnosticRequest(feedback.uri)).items;
  check("a plain write clears the advice", !updatedHints.some(d => d.code === "GUESS_WITHOUT_WORK"), updatedHints);
  const heldDoc = await server.openTextDocument(path.join(ws, "feature/held.rx"), "reactivescript");
  const held = (await server.sendDocumentDiagnosticRequest(heldDoc.uri)).items;
  const early = held.find(d => d.code === "WRITE_BEFORE_AWAIT");
  check("a write before the `await` of a declared action gets advice on the write", early?.severity === 3 && early.range.start.line === 3 &&
    early.codeDescription?.href.endsWith("#write_before_await") && held.every(d => d.severity !== 1), held);
  const writeAt = at(heldDoc.getText(), 'error := ""\n    try');
  await server.updateTextDocument(heldDoc.uri, [{ range: { start: writeAt, end: { ...writeAt, character: writeAt.character + 11 } }, newText: 'onFlush(() => { error := "" })' }]);
  const shownNow = (await server.sendDocumentDiagnosticRequest(heldDoc.uri)).items;
  check("`onFlush` clears it", shownNow.length === 0, shownNow);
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
  const rx = (dg2.items ?? []).find(d => d.source === "rx" && d.severity === 1);
  check("an undeclared name is the crate's diagnostic, with its rule", rx && rx.range.start.line === at(nt, "newest = nope").line && unb2.getText(rx.range) === "nope" && /SCOPE|RG-/.test(rx.message), dg2.items);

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
  check("definition follows a barrel to the installed .d.rx", defs?.some(x => String(x.targetUri ?? x.uri).endsWith("/kit/dist/index.d.rx") && (x.targetSelectionRange ?? x.range).start.line === 1), defs);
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
  check("the diagnostic traces the barrel and package", err?.relatedInformation?.length === 2 && err.relatedInformation[1].location.uri.endsWith("/kit/dist/index.d.rx"), err);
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

  const pair = await server.openTextDocument(path.join(ws, "feature/pair.rx"), "reactivescript");
  const errors = (await server.sendDocumentDiagnosticRequest(pair.uri)).items.filter(d => d.source === "rx");
  const calls = errors.map(d => pair.getText(d.range));
  check("two handlers on one line underline only their own calls after an emoji",
    calls.length === 2 && calls.includes("commit()") && calls.includes("clear()"), errors);
  const commit = errors.find(d => pair.getText(d.range) === "commit()");
  if (commit) {
    const link = commit.relatedInformation?.[0]?.location;
    check("a multiline barrel points to the alias token", link?.range.start.line === 1 &&
      link.range.start.character === 10 && link.range.end.character === 16, link);
    const actions = await server.sendCodeActionsRequest(pair.uri, commit.range, { diagnostics: errors, only: ["quickfix"] });
    const fixes = actions.filter(x => x.kind === "quickfix");
    check("a fix excludes the neighboring handler with the same diagnostic code",
      fixes.length === 1 && /onClick/.test(fixes[0].title) && fixes[0].diagnostics?.length === 1, actions);
  }

  const twin = await server.openTextDocument(path.join(ws, "feature/twin.rx"), "reactivescript");
  const twins = (await server.sendDocumentDiagnosticRequest(twin.uri)).items.filter(d => d.source === "rx");
  const starts = twins.map(d => d.range.start.character);
  check("identical calls on one line are two diagnostics at their own ranges",
    twins.length === 2 && new Set(starts).size === 2 && twins.every(d => twin.getText(d.range) === "commit()"), twins);
  for (const [i, d] of twins.entries()) {
    const actions = await server.sendCodeActionsRequest(twin.uri, d.range, { diagnostics: twins, only: ["quickfix"] });
    const fixes = actions.filter(x => x.kind === "quickfix");
    const edits = fixes[0]?.edit?.changes?.[twin.uri];
    check(`identical call ${i + 1}: one fix, paired with its own diagnostic`, fixes.length === 1 && fixes[0].diagnostics?.length === 1
      && fixes[0].diagnostics[0].range.start.character === d.range.start.character
      && edits?.[0].range.start.character === d.range.start.character, actions);
  }
  if (twins.length === 2) {
    const [earlier, later] = [...twins].sort((a, b) => a.range.start.character - b.range.start.character);
    const first = await server.sendCodeActionsRequest(twin.uri, later.range, { diagnostics: twins, only: ["quickfix"] });
    const edits = first[0]?.edit?.changes?.[twin.uri];
    if (edits) {
      await server.updateTextDocument(twin.uri, edits);
      const left = (await server.sendDocumentDiagnosticRequest(twin.uri)).items.filter(d => d.source === "rx");
      check("fixing the second call leaves the first one's diagnostic, still paired with a fix", left.length === 1 && twin.getText(left[0].range) === "commit()"
        && left[0].range.start.character === earlier.range.start.character, left);
      const again = left.length === 1 ? await server.sendCodeActionsRequest(twin.uri, left[0].range, { diagnostics: left, only: ["quickfix"] }) : [];
      const rest = again[0]?.edit?.changes?.[twin.uri];
      if (rest) await server.updateTextDocument(twin.uri, rest);
      const none = (await server.sendDocumentDiagnosticRequest(twin.uri)).items.filter(d => d.source === "rx");
      check("fixing the first call too clears both", !!rest && none.length === 0, none);
    }
  }

  const typo = await server.openTextDocument(path.join(ws, "feature/typo.rx"), "reactivescript");
  const missing = (await server.sendDocumentDiagnosticRequest(typo.uri)).items.find(d => d.code === "NOT_EXPORTED");
  check("a misspelled installed export is underlined on its own line", missing && typo.getText(missing.range) === "saev", missing);
  if (missing) {
    const actions = await server.sendCodeActionsRequest(typo.uri, missing.range, { diagnostics: [missing] });
    const fix = actions.find(x => x.title === "Import save as commit");
    const edits = fix?.edit?.changes?.[typo.uri] ?? fix?.edit?.documentChanges?.[0]?.edits;
    check("the package fix retains the existing local alias", edits?.[0].newText === "save", actions);
    if (edits) {
      const corrected = await server.updateTextDocument(typo.uri, edits);
      const result = await server.sendDocumentDiagnosticRequest(typo.uri);
      check("the repaired import resolves without a caller edit", corrected.getText().includes("save as commit") &&
        !result.items.some(d => d.source === "rx"), result.items);
    }
  }

  for (const editable of [false, true]) {
    const doc = await server.openTextDocument(path.join(ws, editable ? "draft.rx" : "subtotal.rx"), "reactivescript",
      'export default component App() {\r\n  source tax := 2\r\n  fn price(n: number) => n + tax\r\n' +
      '  unit = "🍐"; source cost: number := price(3)\r\n' +
      (editable ? '  <button onClick={() => { cost := 0 }}>Reset</button>\r\n' : '') +
      '  <button onClick={() => { tax := n => n + 1 }}>{unit}{cost}</button>\r\n}');
    const issues = (await server.sendDocumentDiagnosticRequest(doc.uri)).items;
    const d = issues.find(d => d.code === "SNAPSHOT_INITIALIZER");
    check("underline the calculation which would run just once", d && doc.getText(d.range) === "price(3)", issues);
    if (!d) continue;
    const actions = await server.sendCodeActionsRequest(doc.uri, d.range, { diagnostics: issues, only: ["quickfix"] });
    const equation = actions.find(a => a.title.includes("in sync"));
    const draft = actions.find(a => a.title.includes("one-time snapshot"));
    check("only offer an equation when nothing writes the source", draft && !!equation === !editable, actions);
    const edits = (editable ? draft : equation)?.edit?.changes?.[doc.uri];
    if (edits) {
      const patched = await server.updateTextDocument(doc.uri, edits);
      const after = (await server.sendDocumentDiagnosticRequest(doc.uri)).items;
      const expected = editable ? "source cost: number := peek(price(3))" : "cost: number = price(3)";
      check("keep the type and recheck " + expected, patched.getText().includes('unit = "🍐"; ' + expected) &&
        !after.some(d => d.severity === 1), { text: patched.getText(), after });
    }
  }
  {
    const doc = await server.openTextDocument(path.join(ws, "toggle.rx"), "reactivescript",
      'export default component App() {\r\n  source mode: "short" | "full" := "short"\r\n  source hot := true\r\n' +
      '  result = await fetch(mode + (hot ? "hot" : "")) catch => null\r\n' +
      '  <button title="🌏" onClick={() => { mode := mode === "short" ? "full" : "short"; hot := !hot }}>{latest mode}</button>\r\n' +
      '  <p>{pending? result ? "waiting" : "ready"}</p>\r\n}');
    const issues = (await server.sendDocumentDiagnosticRequest(doc.uri)).items.filter(d => d.code === "LOST_UPDATE");
    const edits = [];
    for (const d of issues) {
      const actions = await server.sendCodeActionsRequest(doc.uri, d.range, { diagnostics: issues, only: ["quickfix"] });
      const fix = actions.find(a => a.title.includes("functional write"));
      const change = fix?.edit?.changes?.[doc.uri];
      if (change?.length === 1) edits.push(...change);
    }
    check("two held writes on one line get independent fixes", issues.length === 2 && edits.length === 2, { issues, edits });
    if (edits.length === 2) {
      // didChange applies edits sequentially. Both actions target the original document.
      edits.sort((a, b) => doc.offsetAt(b.range.start) - doc.offsetAt(a.range.start));
      const patched = await server.updateTextDocument(doc.uri, edits);
      const after = (await server.sendDocumentDiagnosticRequest(doc.uri)).items;
      check("a functional write keeps the conditional, the UTF-16 range and the inferred parameter type",
        patched.getText().includes('mode := mode => mode === "short" ? "full" : "short"; hot := hot => !hot') &&
        !after.some(d => d.severity === 1), { text: patched.getText(), after });
    }
    const manual = await server.openTextDocument(path.join(ws, "manual.rx"), "reactivescript",
      'export default component App() {\n  source n := 1\n  source step := 2\n' +
      '  fn more(i: number) => i + 1\n  answer = await fetch(str(n)) catch => null\n' +
      '  <button onClick={() => { n := n + step }}>Add</button>\n' +
      '  <button onClick={() => { n := more(n) }}>{pending? answer ? "wait" : "ready"}</button>\n}');
    const lost = (await server.sendDocumentDiagnosticRequest(manual.uri)).items.filter(d => d.code === "LOST_UPDATE");
    const suggestions = await Promise.all(lost.map(d => server.sendCodeActionsRequest(manual.uri, d.range, { diagnostics: lost, only: ["quickfix"] })));
    check("no automatic change in the timing of another read or a call", lost.length === 2 &&
      !suggestions.flat().some(a => a.title.includes("functional write")), { lost, suggestions });
  }
  {
    const doc = await server.openTextDocument(path.join(ws, "rank.rx"), "reactivescript",
      'export fn order(rows: number[]) => rows.toSorted((a, b) => a - b)\r\n' +
      'export fn other(box: { rows: number[] }) => box.rows.toReversed()\r\n' +
      'export fn ranking(xs: number[]) => (xs)\r\n  .filter(n => n > 0).map(n => n * 2).toSorted()\r\n' +
      'export fn optional(box?: { rows: number[] }) => box?.rows.toReversed()\r\n');
    const issues = (await server.sendDocumentDiagnosticRequest(doc.uri)).items;
    const fixes = async d => d && (await server.sendCodeActionsRequest(doc.uri, d.range, { diagnostics: issues, only: ["quickfix"] }))
      .filter(a => a.title.includes("ES2022 copy"));
    const sorted = issues.find(d => d.code === 2550 && doc.getText(d.range) === "toSorted");
    const reversed = issues.find(d => d.code === 2550 && doc.getText(d.range) === "toReversed");
    const edits = (await fixes(sorted))?.[0]?.edit?.changes?.[doc.uri];
    check("a copied sort preserves the comparator", edits?.length === 1 && doc.getText(edits[0].range) === "rows.toSorted" &&
      edits[0].newText === "[...rows].sort", { issues, edits });
    const field = (await fixes(reversed))?.[0]?.edit?.changes?.[doc.uri];
    const chain = issues.findLast(d => d.code === 2550 && doc.getText(d.range) === "toSorted");
    const full = (await fixes(chain))?.[0]?.edit?.changes?.[doc.uri];
    const optional = issues.findLast(d => d.code === 2550 && doc.getText(d.range) === "toReversed");
    check("copy a record field as a whole", field?.length === 1 && doc.getText(field[0].range) === "box.rows.toReversed" &&
      field[0].newText === "[...box.rows].reverse", { issues, field });
    check("copy a grouped multiline chain with its callbacks", full?.length === 1 &&
      full[0].newText === "[...(xs)\r\n  .filter(n => n > 0).map(n => n * 2)].sort", full);
    check("no partial edit through an optional chain", optional !== reversed && (await fixes(optional))?.length === 0, issues);
    if (edits && field && full) {
      await server.updateTextDocument(doc.uri, [...full, ...field, ...edits]);
      const left = (await server.sendDocumentDiagnosticRequest(doc.uri)).items;
      check("applying the copy fixes leaves only the optional chain", left.length === 1 &&
        left[0].range.start.line === optional.range.start.line && doc.getText(left[0].range) === "toReversed", left);
    }
  }

  {
    console.log("unsaved dependencies and UTF-16 edits");
    const start = server.transforms.length;
    const lib = await server.openTextDocument(path.join(ws, "new-lib.rx"), "reactivescript", 'export fn value() => "abc"\r\n');
    const source = 'import { value } from "./new-lib.rx"\r\nexport default component App() { <p>🌱 {value().toUpperCaze()}</p> }';
    const caller = await server.openTextDocument(path.join(ws, "new-client.rx"), "reactivescript", source);
    const diag = async () => (await server.sendDocumentDiagnosticRequest(caller.uri)).items;
    const first = await diag();
    const expected = first.length === 1 && first[0].code === 2551 && caller.getText(first[0].range) === "toUpperCaze";
    check("an unsaved import checks against its unsaved dependency after CRLF and an emoji", expected, first);
    if (!expected) {
      console.error("Unexpected first pull", JSON.stringify({ ws, load: require("node:os").loadavg(),
        backend: process.env.RXC || "wasm", config: fs.existsSync(path.join(ws, "tsconfig.json")),
        transforms: server.transforms.slice(start), first }, null, 2));
      await server.shutdown();
      process.exit(1);
    }
    const suggestions = await server.sendCodeActionsRequest(caller.uri, first[0].range, { diagnostics: first, only: ["quickfix"] });
    const fix = suggestions.find(a => a.edit?.changes?.[caller.uri]?.[0].newText === "toUpperCase");
    check("the TS2551 fix targets only the misspelled member", fix && caller.getText(fix.edit.changes[caller.uri][0].range) === "toUpperCaze", suggestions);
    const pos = at(source, "value()", 2);
    const loc = (await server.sendDefinitionRequest(caller.uri, pos))?.[0];
    check("definition lands on the new file's exported name", (loc?.uri ?? loc?.targetUri) === lib.uri &&
      lib.getText(loc.range ?? loc.targetSelectionRange) === "value", loc);
    await server.updateTextDocument(lib.uri, [{ newText: "export fn value() => 3" }]);
    const changed = await diag();
    check("editing just the dependency replaces the caller diagnostic", changed.length === 1 &&
      changed[0].code === 2339 && changed[0].message.includes("number"), changed);
    const updated = await server.sendHoverRequest(caller.uri, pos);
    check("hover sees the new signature", /value\(\): number/.test(hoverText(updated)), updated);
    await server.updateTextDocument(caller.uri, [{ range: changed[0].range, newText: "toFixed" }]);
    const fixed = await diag();
    check("a range edit clears the caller and leaves both files unsaved", !fixed.length &&
      ["new-client.rx", "new-lib.rx"].every(f => !fs.existsSync(path.join(ws, f))), fixed);
  }

  {
    // One import includes an asserted read and an already-declared read.
    // The command in the same draft keeps its ordinary restriction.
    const sdk = path.join(ws, "catalog.d.rx");
    fs.writeFileSync(path.join(ws, "catalog.js"), "export function find(n){return n} export function label(n){return String(n)} export function buy(n){} export const unit = 2; export async function price() {return unit} export class Offline extends Error{}");
    const rows = "export fn find(n: number): number\nexport pure fn label(n: number): string\nexport fn buy(n: number): void\nexport const unit: number\nexport error Offline\nexport pure fn price(): Promise<number> rejects(Offline)\n";
    fs.writeFileSync(sdk, "//@ generated catalog@1 (MO-8l, draft 9)\n" + rows);
    const source = 'import pure { find as lookup, label } from "./catalog.js"\nimport { buy, unit, price } from "./catalog.js"\n' +
      'export default component App() { action order() { try { let cost = await price(); buy(cost) } catch { buy(unit) } } <button onClick={order}>{label(lookup(1))}</button> }';
    const client = await server.openTextDocument(path.join(ws, "catalog-app.rx"), "reactivescript", source);
    const info = async name => hoverText(await server.sendHoverRequest(client.uri, at(source, name, 1)));
    for (const where of ["lookup,", "lookup(1)"]) {
      const read = await info(where);
      check("hover explains the asserted read at " + where, read.includes("Generated draft") && read.includes("find") &&
        read.includes("catalog.d.rx#L2") && read.includes("import pure") && read.includes("your assertion"), read);
    }
    const label = await info("label(");
    check("a declared pure sibling carries no extra assertion", label.includes("Generated draft") &&
      label.includes("catalog.d.rx#L3") && !label.includes("your assertion"), label);
    const unit = await info("unit,");
    check("the constant and formatter have no promise contract", unit.includes("Read directly") &&
      !unit.includes("May reject") && !label.includes("May reject"), { unit, label });
    const price = await info("price }");
    check("a real rejection names the declaring module and class", price.includes("May reject with") &&
      price.includes("`catalog.d.rx#Offline`"), price);
    const buy = await info("buy(");
    check("an ordinary command in the same file keeps its restriction", buy.includes("Generated draft") &&
      buy.includes("IO") && buy.includes("handler") && !buy.includes("your assertion"), buy);
    fs.writeFileSync(sdk, rows.replace("fn find", "pure fn find"));
    await server.fileChanged(sdk);
    const reviewed = await info("lookup(");
    check("declaring the read replaces its draft and removes the assertion", reviewed.includes("RX declaration") &&
      reviewed.includes("catalog.d.rx#L1") && !reviewed.includes("your assertion"), reviewed);

    const good = fs.readFileSync(sdk, "utf8");
    const prefix = good + "\n".repeat(8);
    fs.writeFileSync(sdk, prefix + "export async fn other()");
    await server.fileChanged(sdk);
    const [broken] = (await server.sendDocumentDiagnosticRequest(client.uri)).items.filter(d => d.code === "PARSE");
    const link = broken?.relatedInformation?.[0]?.location;
    check("a declaration error stays on the import and links to the bad row", broken &&
      client.getText(broken.range) === source.split("\n")[0] &&
      link?.uri === URI.file(sdk).toString() && link.range.start.line === prefix.split("\n").length - 1 && link.range.start.character === 7, broken);
    fs.writeFileSync(sdk, good);
    await server.fileChanged(sdk);
    const repaired = await server.sendDocumentDiagnosticRequest(client.uri);
    check("repairing the declaration clears the caller", repaired.items.length === 0, repaired);
  }

  {
    const sig = path.join(kit, "dist/index.d.rx");
    const target = path.join(kit, "dist/browser/index.js");
    const docs = [];
    for (const [kind, clause] of [["direct", 'import { save as commit } from "kit"'],
      ["barrel", 'import { commit } from "./barrel.rx"']]) {
      const text = '// 🌱\r\n' + clause + '\r\nexport default component Page() { <button onClick={commit}>Save</button> }';
      const doc = await server.openTextDocument(path.join(ws, "feature", kind + "-upgrade.rx"), "reactivescript", text);
      docs.push([kind, doc, clause]);
    }
    const errors = async doc => (await server.sendDocumentDiagnosticRequest(doc.uri)).items;
    for (const [file, corrupt] of [[sig, s => s.replace("rx-signature=15", "rx-signature=14")], [target, s => s.replace("// rx-entry browser", "// rx-entry server")]]) {
      const built = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, corrupt(built));
      await server.fileChanged(file);
      for (const [kind, doc, clause] of docs) {
        const ds = await errors(doc);
        const stale = ds.filter(d => d.code === "STALE_PACKAGE");
        check(kind + " import reports the changed " + path.basename(file), stale.length === 1 &&
          doc.getText(stale[0].range) === clause && /rebuild/i.test(stale[0].message) &&
          stale[0].relatedInformation?.[0]?.location.uri === URI.file(sig).toString(), ds);
      }
      fs.writeFileSync(file, built);
      await server.fileChanged(file);
      for (const [kind, doc] of docs) {
        const ds = await errors(doc);
        check(kind + " import recovers after restoring " + path.basename(file), ds.length === 0, ds);
      }
    }
  }

  const js = path.join(ws, "numbers.js");
  const declaration = path.join(ws, "numbers.d.rx");
  fs.writeFileSync(js, "export const calc = x => x;");
  fs.writeFileSync(declaration, "export pure fn calc(x: number): number\n");
  const virtual = await server.openTextDocument(path.join(ws, "virtual.rx"), "reactivescript",
    'import { calc } from "./numbers.js"\nexport default component App() { <p>{calc("bad")}</p> }');
  const before = (await server.sendDocumentDiagnosticRequest(virtual.uri)).items;
  check("a virtual declaration for untyped JS checks the argument", before.length === 1 &&
    before[0].code === 2345 && virtual.getText(before[0].range) === '"bad"', before);
  fs.writeFileSync(declaration, "export pure fn calc(x: string): string\n");
  await server.fileChanged(declaration);
  const after = (await server.sendDocumentDiagnosticRequest(virtual.uri)).items;
  check("a declaration edit invalidates the projection without writing TypeScript", !after.length &&
    !fs.existsSync(path.join(ws, "numbers.d.ts")), after);

  check("only the RX mapper ran and the project file is untouched", !fs.existsSync(path.join(sentinel, "ran")) &&
    JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"))).contentMappers[0].package === "./unrelated");
  await server.shutdown();
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
