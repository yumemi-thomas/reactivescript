// TY-6: each `.d.rx` checked against the JS module it declares. The checker trusts a `.d.rx` (MO-8b); this pass makes
// TypeScript confirm what types can confirm: that every declared export exists, that a `ref` parameter or result is an
// accessor in the real types, that a component takes the declared props, that a fn's real signature fits the declared
// one. The crate writes the check (`boundary`); this file type-checks it in memory, beside the `.d.rx`, with the
// project's compiler options, and places each error on the declaration's line. Rows TypeScript cannot see (`pure`,
// `uses`, `pending`, `fails`) are not checked here.
const fs = require("node:fs");
const path = require("node:path");
const { boundary } = require("./rxc");
const { isDisposer } = require("./declare.js");
const { jsOf } = require("./beside.js");


/** The module a `.d.rx` declares, as an import from beside it: the JS module of the same name there, or, under a
 *  project's `rx-types/`, the package its path names. Undefined for an `.rx` module's signature (MO-9). */
function moduleOf(file) {
  const parts = path.resolve(file).split(path.sep), at = parts.lastIndexOf("rx-types");
  if (at >= 0 && at < parts.length - 1) return parts.slice(at + 1).join("/").slice(0, -".d.rx".length);
  const js = jsOf(path.resolve(file));
  if (js) return "./" + path.basename(js);
  const types = file.replace(/\.d\.rx$/, ".d.ts");
  return fs.existsSync(types) ? "./" + path.basename(types, ".d.ts") + ".js" : undefined;
}
/** A resolved file as an import from `dir`: relative, with the extension an import of its JavaScript has (`lib.d.ts`
 *  is `./lib.js`), so every module resolution TypeScript has accepts it. */
function importFrom(dir, file) {
  const js = file.replace(/\.d\.(m|c)?ts$/, (_, x) => `.${x ?? ""}js`).replace(/\.(m|c)?tsx?$/, (_, x) => `.${x ?? ""}js`);
  let rel = path.relative(dir, js).split(path.sep).join("/");
  if (!rel.startsWith(".")) rel = "./" + rel;
  return rel;
}
/** MO-8, TY-6: what the boundary check covers — each declaration the compiler consumed (`uses`: `{ file, importer,
 *  spec }` from the crate's analysis), checked against the module its importer's import resolves to, and each `.d.rx`
 *  the project names itself (`named`), against the module beside it. A declaration nothing imports and the project
 *  does not name is not the program's. */
function boundaryUnits(ts, uses, named, options, host) {
  const out = [], seen = new Set();
  const add = (file, module, why) => { const k = `${path.resolve(file)}\0${module}`; if (seen.has(k)) return; seen.add(k); out.push({ file, module, why }); };
  for (const u of uses) {
    const r = ts.resolveModuleName(u.spec, u.importer, options, host).resolvedModule;
    if (!r) { add(u.file, u.spec, { ...u, unresolved: true }); continue; }
    add(u.file, importFrom(path.dirname(u.file), r.resolvedFileName), u);
  }
  for (const f of named) { const m = moduleOf(f); if (m) add(f, m); }
  return out;
}

/** The `.d.rx` files that declare a JS module beside them, in the directories of the program's `.rx` modules. */
function declarations(rxFiles) {
  const out = [];
  for (const dir of new Set(rxFiles.map(f => path.dirname(f)))) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".d.rx")) continue;
      const js = jsOf(path.join(dir, f));
      if (js) out.push({ file: path.join(dir, f), module: "./" + path.basename(js) });   // a .d.rx with no JS beside it is an .rx module's signature (MO-9)
    }
  }
  // MO-8k: a project's declarations for packages, `rx-types/<spec>.d.rx` in a module's directory or one above it
  const seen = new Set();
  for (let dir of new Set(rxFiles.map(f => path.resolve(path.dirname(f))))) {
    for (;;) {
      const root = path.join(dir, "rx-types");
      if (!seen.has(root) && fs.existsSync(root) && fs.statSync(root).isDirectory()) {
        seen.add(root);
        const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith(".d.rx")) out.push({ file: f, module: path.relative(root, f).slice(0, -".d.rx".length).split(path.sep).join("/") }); } };
        walk(root);
      }
      const up = path.dirname(dir); if (up === dir) break; dir = up;
    }
  }
  return out;
}

/** @param {typeof import("typescript")} ts
 *  @param {{ uses?: { file: string, importer: string, spec: string }[], named?: string[], requireTypes?: boolean }} [scope] what to check: the
 *  declarations the program consumed and the ones the project names; without it, every `.d.rx` beside `rxFiles` (the
 *  older, directory-wide reading)
 *  @returns {{ file: string, line: number, name: string, message: string }[]} */
function checkBoundaries(ts, rxFiles, options, scope) {
  const found = [];
  const units = [];
  const host = ts.createCompilerHost(options);
  const list = scope ? boundaryUnits(ts, scope.uses ?? [], scope.named ?? [], options, host) : declarations(rxFiles);
  const taken = new Set();
  for (const d of list) {
    const r = boundary(d.file, d.module);
    if (r.error) { if (!found.some(f => f.file === d.file && f.message === r.error)) found.push({ file: d.file, line: 1, name: "", message: r.error }); continue; }
    // one declaration checked against two installed copies is two files
    let at = d.file.replace(/\.d\.rx$/, ".rx-boundary.ts");
    for (let n = 2; taken.has(path.resolve(at)); n++) at = d.file.replace(/\.d\.rx$/, `.rx-boundary-${n}.ts`);
    taken.add(path.resolve(at));
    units.push({ ...d, at, code: r.code, checks: r.checks, overlays: r.overlays ?? [] });
  }
  if (!units.length) return found;
  const byPath = new Map(units.map(u => [path.resolve(u.at), u]));
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (f, lang, ...rest) => byPath.has(path.resolve(f)) ? ts.createSourceFile(f, byPath.get(path.resolve(f)).code, lang) : getSourceFile.call(host, f, lang, ...rest);
  host.fileExists = f => byPath.has(path.resolve(f)) || fileExists.call(host, f);
  host.readFile = f => byPath.has(path.resolve(f)) ? byPath.get(path.resolve(f)).code : readFile.call(host, f);
  const program = ts.createProgram([...byPath.keys()], { ...options, noEmit: true }, host);
  for (const u of units) {
    const sf = program.getSourceFile(u.at);
    const typesOf = sf && ts.resolveModuleName(u.module, u.at, options, host).resolvedModule;
    // a module with no TypeScript types of its own is typed by its .d.rx (TY-4b): there is nothing to check it against
    if (u.why?.unresolved || !typesOf || /\.(?:[cm]?js|jsx)$/.test(typesOf.resolvedFileName) || require("./declarations.js").isVirtual(typesOf.resolvedFileName)) {
      const row = u.overlays[0];
      if (row) found.push({ file: u.file, line: row.line, name: row.name, message:
        "this overlay requires TypeScript declarations for " + (u.why?.spec ?? u.module) + ". Install its types or supply a complete .d.rx signature." });
      else if (scope?.requireTypes) found.push({ file: u.file, line: 1, name: "", message: "no TypeScript declarations found for " + u.module });
      continue;
    }
    const origin = typesOf.resolvedFileName;
    for (const row of u.overlays) if (row.kind === "fn") {
      for (const message of overlayErrors(ts, program.getTypeChecker(), sf, row))
        found.push({ file: u.file, line: row.line, name: row.name, message: message + " (from " + origin + ")" });
    }
    for (const dg of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) {
      const line = dg.start === undefined ? 0 : sf.getLineAndCharacterOfPosition(dg.start).line + 1;
      const c = u.checks.find(x => x.at === line) ?? u.checks.find(x => x.at === line + 1 && sf.text.split("\n")[line - 1]?.includes("type __decl_"));
      const text = ts.flattenDiagnosticMessageText(dg.messageText, "\n  ");
      const via = u.why && units.filter(x => x.file === u.file).length > 1 ? ` (as ${path.basename(u.why.importer)} imports ${u.why.spec})` : "";
      found.push(c ? { file: u.file, line: c.line, name: c.name, message: text + via + " (from " + origin + ")" } : { file: u.file, line: 1, name: "", message: `in a type the declaration states: ${text}${via}` });
    }
  }
  return found;
}

// An inline options record describes specific fields. Check those even when
// the real options also require unrelated fields. TS checks the complete call.
// Return undefined for a normal parameter, or the field diagnostics (possibly empty).
function optionErrors(ts, checker, typeOf, want, have, ref, position) {
  const record = ref ? want.getCallSignatures()[0]?.getReturnType() : want;
  if (!(record?.symbol?.flags & ts.SymbolFlags.TypeLiteral) || !record.getProperties().length) return;
  const input = checker.getNonNullableType(have);
  const targets = ref ? input.getCallSignatures().map(s => s.getReturnType()) : [input];
  if (!targets.length) return;
  const errors = [];
  for (const target of targets) {
    for (const prop of record.getProperties()) {
      const real = checker.getPropertyOfType(target, prop.name);
      const given = typeOf(prop);
      if (real && checker.isTypeAssignableTo(given, typeOf(real))) continue;
      const detail = real ? " accepts " + checker.typeToString(typeOf(real)) + ", the overlay supplies " + checker.typeToString(given) : " is absent";
      errors.push(position + "." + prop.name + detail + ". Check the option name and callback type.");
    }
  }
  return errors;
}

// An overlay is positional. Its named prefix must be meaningful for every
// overload. TypeScript still selects the overload and infers types at each use.
function overlayErrors(ts, checker, sf, row) {
  const key = row.name;
  const alias = sf.statements.find(n => ts.isTypeAliasDeclaration(n) && n.name.text === "__decl_" + key);
  const item = sf.statements.find(n => ts.isVariableStatement(n) && n.declarationList.declarations[0].name.text === "__check_" + key);
  if (!alias || !item) return ["cannot inspect the overlay signature"];
  const actual = checker.getTypeAtLocation(item.declarationList.declarations[0].initializer);
  const signatures = actual.getCallSignatures();
  if (!signatures.length) return ["expected a callable export, found " + checker.typeToString(actual)];
  const expected = checker.getTypeAtLocation(alias.type).getCallSignatures()[0];
  if (!expected) return ["cannot read the overlay signature. Check the parameter and result types."];
  const errors = [];
  const typeOf = p => checker.getTypeOfSymbolAtLocation(p, p.valueDeclaration ?? sf);
  for (const [i, sig] of signatures.entries()) {
    const which = "overload " + (i + 1) + " of " + signatures.length;
    const args = sig.getParameters();
    for (const [index, param] of expected.getParameters().entries()) {
      const position = which + ", parameter " + (index + 1) + " (" + row.params[index] + ")";
      if (!args[index]) { errors.push(position + " is absent. Use a wrapper when overloads take different arguments."); continue; }
      const want = typeOf(param), have = typeOf(args[index]);
      const options = optionErrors(ts, checker, typeOf, want, have, row.refs[index], position);
      if (options) { errors.push(...options); continue; }
      if (!checker.isTypeAssignableTo(want, have)) {
        const what = row.refs[index] ? "ref passes an accessor" : row.signals[index] ? "signal passes a Solid signal" : "the overlay supplies " + checker.typeToString(want);
        errors.push(position + " accepts " + checker.typeToString(have) + " but " + what + ". Check the parameter order and its reactive markers.");
      }
    }
    const result = sig.getReturnType(), want = expected.getReturnType();
    if (checker.getPromisedTypeOfPromise(result) && !row.promise)
      errors.push(which + " returns a promise. Keep : Promise<unknown> or rejects(...) so the checker can track it.");
    if (isDisposer(ts, result) && !row.disposer)
      errors.push(which + " returns a disposer. Keep : () => void so dropping the cleanup is diagnosed.");
    if (!checker.isTypeAssignableTo(result, want)) errors.push(which + " returns " + checker.typeToString(result) + ", expected " + checker.typeToString(want) + ". Check the result fields and ref markers.");
  }
  return errors;
}

module.exports = { checkBoundaries, declarations, moduleOf };
