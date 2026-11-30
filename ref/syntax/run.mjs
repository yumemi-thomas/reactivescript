// Syntax coverage (re-check 10's A, 2026-12-05): every form of JavaScript a Solid developer's code uses is either read by
// .rx or refused with a message that prints the .rx spelling — never a bare PARSE. Re-check 10's fresh apps met two bare
// PARSEs on ordinary code (`import d, { X } from "m"`, `f(...xs)`), on ground no test reached: the parsers were tested on
// the forms .rx has, not on the forms people write.
// The forms are read from the code people copy: every code block of the documentation of the packages the benchmark
// installs and the reviews' apps import (ref/syntax/snippets.json, ref/syntax/extract.mjs), parsed by TypeScript, each node
// a form (its kind, refined where the kind holds several: an import's clause, an operator, a call with a spread, an
// arrow's parameters, an object literal's member, …); and ref/syntax/forms.json, the module, expression and statement
// forms of ECMAScript and TypeScript written out. Each form's instances (at most 3 a form, the shortest) are put where .rx
// would hold them — an import at the top of a module, a value in a handler (`let v = …`), a statement in a handler,
// markup in a view, a declaration in a component's body — and both parsers read the program (rxc check, ref's parser):
//   read     no PARSE (what the checker says of the names is not this suite's);
//   spelled  PARSE whose message prints the .rx spelling (a text in backticks);
//   bare     PARSE that prints none — what this suite counts down to 0.
// The two parsers must agree on whether the program parses (a disagreement is a failure of its own).
// ref/syntax/expected.json records each bare form; `--check` (scripts/ci) fails on one not recorded and on a recorded one
// that is not bare now (a ratchet toward none); `--record` writes it.
//   node ref/syntax/run.mjs [--check | --record] [--list] [--only <part of a form>]
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import os from "node:os";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const args = process.argv.slice(2), flag = n => args.includes(n), opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
// SYNTAX_TOOLS=<a checkout>: that checkout's parsers over the same forms (a before/after count)
const TOOLS = process.env.SYNTAX_TOOLS ? path.resolve(process.env.SYNTAX_TOOLS) : repo;
const rxc = process.env.RXC ?? path.join(TOOLS, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`);
if (!existsSync(rxc)) { console.log(`syntax: no rxc at ${rxc} — UNMEASURED`); process.exit(1); }
const ts = createRequire(import.meta.url)(path.join(repo, "compiler/node_modules/typescript"));
const { parseProgram } = await import(pathToFileURL(path.join(TOOLS, "ref/src/parse.ts")).href);
const RECORD = path.join(here, "expected.json");
const K = ts.SyntaxKind;

// ---------------------------------------------------------------- the forms
/** A node's form: [context, key], or undefined for a node that is no form of its own (a name, a type, a token). */
function formOf(n, top) {
  const k = K[n.kind];
  if (ts.isImportDeclaration(n)) { const c = n.importClause; return ["module", `import:${!c ? "side-effect" : [c.isTypeOnly ? "type" : "", c.name ? "default" : "", c.namedBindings ? (ts.isNamespaceImport(c.namedBindings) ? "namespace" : `named${c.namedBindings.elements.some(e => e.isTypeOnly) ? "+type" : ""}${c.namedBindings.elements.some(e => e.propertyName) ? "+as" : ""}`) : ""].filter(Boolean).join("+")}${n.attributes ? "+with" : ""}`]; }
  if (ts.isExportDeclaration(n)) return ["module", `export:${n.isTypeOnly ? "type+" : ""}${!n.exportClause ? "star" : ts.isNamespaceExport(n.exportClause) ? "star-as" : "named"}${n.moduleSpecifier ? "+from" : ""}`];
  if (ts.isExportAssignment(n)) return ["module", n.isExportEquals ? "export:equals" : "export:default-expr"];
  if (top) {
    const exp = n.modifiers?.some(m => m.kind === K.ExportKeyword) ? "export-" : "", dflt = n.modifiers?.some(m => m.kind === K.DefaultKeyword) ? "default-" : "";
    if (ts.isVariableStatement(n)) return ["module", `${exp}${["var", "let", "const"][n.declarationList.flags & 3] ?? "var"}${n.declarationList.declarations.some(d => !ts.isIdentifier(d.name)) ? "+destructure" : ""}`];
    if (ts.isFunctionDeclaration(n)) return ["module", `${exp}${dflt}function${n.modifiers?.some(m => m.kind === K.AsyncKeyword) ? "+async" : ""}${n.asteriskToken ? "+generator" : ""}`];
    if (ts.isClassDeclaration(n)) return ["module", `${exp}${dflt}class`];
    if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isModuleDeclaration(n)) return ["module", `${exp}${k}`];
    if (ts.isExpressionStatement(n)) return ["module", `statement:${K[n.expression.kind]}`];
    return ["module", k];
  }
  if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) return ["view", k];
  if (ts.isJsxSpreadAttribute(n)) return ["attr", k];
  if (ts.isVariableStatement(n)) return ["stmt", `${["var", "let", "const"][n.declarationList.flags & 3] ?? "var"}${n.declarationList.declarations.some(d => !ts.isIdentifier(d.name)) ? "+destructure" : ""}`];
  if (ts.isForOfStatement(n)) return ["stmt", `for-of${n.awaitModifier ? "+await" : ""}`];
  if (ts.isTryStatement(n)) return ["stmt", `try${n.catchClause && !n.catchClause.variableDeclaration ? "+catch-no-binding" : ""}${n.finallyBlock ? "+finally" : ""}`];
  if (ts.isExpressionStatement(n)) { const e = n.expression; if (ts.isBinaryExpression(e) && e.operatorToken.kind >= K.FirstAssignment && e.operatorToken.kind <= K.LastAssignment) return ["stmt", `assign:${ts.tokenToString(e.operatorToken.kind)}${ts.isIdentifier(e.left) ? "" : "+path"}`]; if (ts.isPostfixUnaryExpression(e) || ts.isPrefixUnaryExpression(e)) return ["stmt", `update:${ts.tokenToString(e.operator)}`]; if (ts.isDeleteExpression(e)) return ["stmt", "delete"]; return undefined; }
  if (ts.isStatement(n) && !ts.isBlock(n) && !ts.isEmptyStatement(n)) return ["stmt", k];
  if (ts.isBinaryExpression(n)) { const op = ts.tokenToString(n.operatorToken.kind); if (n.operatorToken.kind >= K.FirstAssignment && n.operatorToken.kind <= K.LastAssignment) return undefined; return ["expr", `binary:${op}`]; }
  if (ts.isCallExpression(n)) return ["expr", `call${n.arguments.some(a => ts.isSpreadElement(a)) ? "+spread" : ""}${n.questionDotToken ? "+optional" : ""}${n.typeArguments ? "+type-args" : ""}${n.expression.kind === K.ImportKeyword ? "+import" : ""}`];
  if (ts.isNewExpression(n)) return ["expr", `new${!n.arguments ? "+no-args" : ""}${n.arguments?.some(a => ts.isSpreadElement(a)) ? "+spread" : ""}${ts.isIdentifier(n.expression) ? "" : "+member"}`];
  if (ts.isArrowFunction(n)) return ["expr", `arrow${n.modifiers?.some(m => m.kind === K.AsyncKeyword) ? "+async" : ""}${n.parameters.some(p => !ts.isIdentifier(p.name)) ? "+destructure" : ""}${n.parameters.some(p => p.initializer) ? "+default" : ""}${n.parameters.some(p => p.dotDotDotToken) ? "+rest" : ""}${n.typeParameters ? "+generic" : ""}${ts.isBlock(n.body) ? "+block" : ""}`];
  if (ts.isFunctionExpression(n)) return ["expr", `function${n.asteriskToken ? "+generator" : ""}`];
  if (ts.isObjectLiteralExpression(n)) return ["expr", `object${[...new Set(n.properties.map(p => ts.isGetAccessor(p) ? "+get" : ts.isSetAccessor(p) ? "+set" : ts.isMethodDeclaration(p) ? "+method" : ts.isSpreadAssignment(p) ? "+spread" : ts.isShorthandPropertyAssignment(p) ? "+shorthand" : p.name && ts.isComputedPropertyName(p.name) ? "+computed" : ""))].sort().join("")}`];
  if (ts.isArrayLiteralExpression(n)) return ["expr", `array${n.elements.some(e => ts.isSpreadElement(e)) ? "+spread" : ""}${n.elements.some(e => ts.isOmittedExpression(e)) ? "+hole" : ""}`];
  if (ts.isPropertyAccessExpression(n)) return n.questionDotToken ? ["expr", "member+optional"] : undefined;
  if (ts.isElementAccessExpression(n)) return ["expr", `index${n.questionDotToken ? "+optional" : ""}`];
  if (ts.isNumericLiteral(n)) { const t = n.getText(); return ["expr", `number${t.includes("_") ? "+separator" : ""}${/^0[xob]/i.test(t) ? "+base" : ""}${/e/i.test(t) && !/^0x/i.test(t) ? "+exponent" : ""}`]; }
  if (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) return ["expr", `unary:${ts.tokenToString(n.operator)}`];
  if (ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n)) return ts.isTaggedTemplateExpression(n.parent) ? undefined : ["expr", "template"];
  if (ts.isTaggedTemplateExpression(n)) return ["expr", "tagged-template"];
  if (ts.isClassExpression(n)) return ["expr", "class"];
  if (ts.isMetaProperty(n)) return ["expr", `meta:${ts.tokenToString(n.keywordToken)}.${n.name.text}`];
  if (ts.isParenthesizedExpression(n) || ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isToken(n) || ts.isTypeNode(n) || ts.isPropertyAssignment(n) || ts.isSpreadElement(n) || ts.isSpreadAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isVariableDeclarationList(n) || ts.isBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n) || ts.isCaseBlock(n) || ts.isCatchClause(n) || ts.isTemplateSpan(n) || ts.isComputedPropertyName(n) || ts.isBindingElement(n) || ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n) || ts.isHeritageClause(n) || ts.isExpressionWithTypeArguments(n) || ts.isTypeParameterDeclaration(n) || ts.isDecorator(n) || ts.isImportClause(n) || ts.isNamedImports(n) || ts.isImportSpecifier(n) || ts.isNamespaceImport(n) || ts.isExportSpecifier(n) || ts.isNamedExports(n) || ts.isOmittedExpression(n) || K[n.kind].startsWith("Jsx") || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n) || ts.isPropertyDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isClassStaticBlockDeclaration(n) || ts.isEnumMember(n) || ts.isPropertySignature(n) || ts.isMethodSignature(n) || ts.isIndexSignatureDeclaration(n) || ts.isImportAttributes?.(n) || ts.isImportAttribute?.(n) || ts.isModuleBlock(n) || ts.isQualifiedName(n) || ts.isNamespaceExport(n) || ts.isExternalModuleReference(n)) return undefined;
  if (ts.isExpression(n)) return ["expr", k];
  return undefined;
}
/** Each form, with its instances (the shortest, at most 3), from the snippets and forms.json. */
function collect() {
  const forms = new Map();
  const add = (ctx, key, text, from) => { if (opt("--only") && !`${ctx}:${key}`.includes(opt("--only"))) return; const id = `${ctx}:${key}`; let f = forms.get(id); if (!f) forms.set(id, (f = { ctx, key, instances: [] })); if (f.instances.some(i => i.text === text)) return; f.instances.push({ text, from }); f.instances.sort((a, b) => a.text.length - b.text.length); f.instances.length = Math.min(f.instances.length, 3); };
  const snippets = JSON.parse(readFileSync(path.join(here, "snippets.json"), "utf8"));
  for (const sn of snippets) {
    const kind = /^(tsx|jsx|js|javascript|mjs)$/.test(sn.lang) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(`x.${kind === ts.ScriptKind.TSX ? "tsx" : "ts"}`, sn.code, ts.ScriptTarget.Latest, true, kind);
    if (sf.parseDiagnostics?.length) continue;   // (an example that is no program: a shell line, a fragment with `…`)
    const visit = (n, top) => {
      const f = formOf(n, top);
      if (f) { const text = n.getText(sf); if (text.length <= 240 && !text.includes("\n") || (f[0] !== "expr" && text.split("\n").length <= 12)) add(f[0], f[1], text, `${sn.pkg} (${sn.doc})`); }
      n.forEachChild(c => visit(c, false));
    };
    for (const st of sf.statements) visit(st, true);
  }
  for (const [ctx, text] of JSON.parse(readFileSync(path.join(here, "forms.json"), "utf8")).forms) add(ctx, `written:${text}`, text, "forms.json");
  return [...forms.values()];
}
/** The program an instance is read in: where .rx would hold a form of its context. */
function program(ctx, text) {
  const pad = s => s.split("\n").join("\n  ");
  if (ctx === "module") return `${text}\nexport default component App() {\n  <p>x</p>\n}\n`;
  if (ctx === "expr") return `export default component App() {\n  source z := 0\n  <button onClick={() => { let v = ${pad(text)}; z := 1 }}>x</button>\n}\n`;
  if (ctx === "stmt") return `export default component App() {\n  source z := 0\n  <button onClick={() => {\n    ${pad(pad(text))}\n    z := 1\n  }}>x</button>\n}\n`;
  if (ctx === "attr") return `export default component App() {\n  <div ${text} />\n}\n`;
  if (ctx === "view") return `export default component App() {\n  <div>\n    ${pad(pad(text))}\n  </div>\n}\n`;
  return `export default component App() {\n  ${pad(text)}\n  <p>x</p>\n}\n`;
}

// ---------------------------------------------------------------- the run
const forms = collect();
const dir0 = path.join(os.tmpdir(), `rx-syntax-${process.pid}`); rmSync(dir0, { recursive: true, force: true }); mkdirSync(dir0, { recursive: true }); const dir = realpathSync(dir0);   // (the crate names a file by its real path)
const items = [];
forms.forEach((f, i) => f.instances.forEach((inst, j) => { const file = path.join(dir, `f${i}_${j}.rx`); writeFileSync(file, program(f.ctx, inst.text)); items.push({ f, inst, file }); }));
// the crate, in batches
const crate = new Map();
for (let i = 0; i < items.length; i += 200) {
  const batch = items.slice(i, i + 200), r = spawnSync(rxc, ["check", "--json", ...batch.map(x => x.file)], { encoding: "utf8", maxBuffer: 1 << 28 });
  let ds; try { ds = JSON.parse(r.stdout).diagnostics; } catch { ds = batch.map(x => ({ file: x.file, code: "CRASH", message: (r.stderr || r.stdout).slice(0, 200) })); }
  for (const d of ds) { if (!crate.has(d.file)) crate.set(d.file, []); crate.get(d.file).push(d); }
}
const tick = m => /`[^`]+`/.test(m);
/** What the crate's parser refuses under a code of its own (compiler/src/parse.rs: the JavaScript it names, a form at the
 *  top of a module), as ref's parser throws a ParseError. */
const PARSE_CODES = new Set(["PARSE", "CRASH", "ASSIGNMENT", "CALL_AT_TOP", "JS_API", "JS_FUNCTION", "JS_LOCAL", "JS_RETURN", "MARKUP_AS_EXPRESSION", "TEXT_AT_TOP", "TYPE_AS_NAME"]);
const counts = { read: 0, spelled: 0, bare: 0, disagree: 0 };
const bare = [], disagree = [];
for (const it of items) {
  const c = (crate.get(it.file) ?? []).find(d => PARSE_CODES.has(d.code));
  let r; try { parseProgram(readFileSync(it.file, "utf8")); r = undefined; } catch (e) { r = String(e.message ?? e); }
  const id = `${it.f.ctx}:${it.f.key}`;
  if (!!c !== !!r) { counts.disagree++; disagree.push(`${id} — ${JSON.stringify(it.inst.text).slice(0, 120)}: crate ${c ? `PARSE ${c.message.slice(0, 100)}` : "parses"} / ref ${r ? `PARSE ${r.slice(0, 100)}` : "parses"}`); it.res = "disagree"; continue; }
  if (!c) { counts.read++; it.res = "read"; continue; }
  if (tick(c.message) && tick(r)) { counts.spelled++; it.res = "spelled"; it.msg = c.message; continue; }
  counts.bare++; it.res = "bare"; it.msg = c.message; bare.push(`${id} — ${JSON.stringify(it.inst.text).slice(0, 160)} (${it.inst.from})`);
}
rmSync(dir, { recursive: true, force: true });
const byForm = new Map(); for (const it of items) { const id = `${it.f.ctx}:${it.f.key}`; byForm.set(id, [...(byForm.get(id) ?? []), it.res]); }
const formsBare = [...byForm].filter(([, rs]) => rs.includes("bare")).map(([id]) => id);
console.log(`syntax: ${forms.length} forms (${forms.filter(f => !f.key.startsWith("written:")).length} from ${JSON.parse(readFileSync(path.join(here, "snippets.json"), "utf8")).length} code blocks of the packages' documentation, ${forms.filter(f => f.key.startsWith("written:")).length} written out), ${items.length} instances: ${counts.read} read, ${counts.spelled} refused printing the .rx spelling, ${counts.bare} bare PARSE (${formsBare.length} forms), ${counts.disagree} where the parsers disagree`);
if (flag("--list")) for (const it of items) console.log(`  ${it.res.padEnd(8)} ${it.f.ctx}:${it.f.key} — ${JSON.stringify(it.inst.text).slice(0, 140)}${it.msg ? `\n           ${it.msg.slice(0, 220)}` : ""}`);
for (const b of bare.slice(0, Number(opt("--show") ?? 30))) console.log(`  bare: ${b}`);
for (const d of disagree.slice(0, 20)) console.log(`  ✗ disagree: ${d}`);
if (flag("--record")) { writeFileSync(RECORD, JSON.stringify({ forms: forms.length, instances: items.length, ...counts, bareForms: formsBare.sort(), why: "ref/syntax/run.mjs: each form listed is met in the packages' documentation (or forms.json) and refused by a PARSE that prints no .rx spelling — a ratchet toward none" }, null, 1) + "\n"); console.log(`recorded ${path.relative(repo, RECORD)}`); }
if (flag("--check")) {
  const rec = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : { bareForms: [] };
  const fresh = formsBare.filter(k => !rec.bareForms.includes(k)), healed = rec.bareForms.filter(k => !formsBare.includes(k) && byForm.has(k));
  console.log(fresh.length ? `✗ ${fresh.length} form(s) refused by a bare PARSE, not recorded in ref/syntax/expected.json:\n${fresh.map(k => `    ${k}`).join("\n")}` : "✓ no bare PARSE that ref/syntax/expected.json does not record");
  if (healed.length) console.log(`✗ ${healed.length} recorded form(s) are read or spelled now — take them off (--record):\n${healed.map(k => `    ${k}`).join("\n")}`);
  if (counts.disagree) console.log(`✗ ${counts.disagree} instance(s) where the two parsers disagree`);
  process.exit(fresh.length || healed.length || counts.disagree ? 1 : 0);
}
process.exit(0);
