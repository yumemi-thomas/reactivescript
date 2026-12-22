// G9 split (guide/packages.md "Keeping named exports out of JavaScript"): RX tools read a split package's named
// projection through the `rx-projection` condition, and TypeScript applies a condition to the whole program. A JS or TS
// host file that rx-tsc checks beside the `.rx` modules (a `.ts`, or a `.js` under `checkJs`) runs against the package's
// JavaScript, which has only the module factory: a named value read from it fails at link time (`import { f }`, `export
// { f } from`, a barrel's `export *`: "does not provide an export named") or is undefined (`ns.f`, `(await
// import(…)).f`), while the projection program accepts it.
//
// `hostViews` checks those host files twice, with the program's own options (the tsconfig's and the command line's): as
// JavaScript sees them (the condition taken out: `types`, the factory with every name exported `export type { … }`) and
// as the projection program sees them. TypeScript answers every value read of a type-only name itself — TS1362/TS1485
// (a named import, through any chain of re-exports and barrels), TS2339/TS7053 (a member of a namespace object or of
// `await import(…)`), TS1379 (`import a = ns.f`), TS1448 (`export { f } from`, which TypeScript reports only under
// `isolatedModules`, so both views are checked with it). A diagnostic the JavaScript view has and the projection view
// has not, at the same place with the same code, comes from a split module's missing run-time export and is reported.
// The files checked are the host files that reach a split module, directly or through other host files: the program's
// roots, and the host files its `.rx` modules import. Files TypeScript does not check (`.js` without `checkJs`,
// `// @ts-nocheck`) stay unchecked. A checked `.js` file keeps an unused import (only TypeScript erases one, from
// TypeScript), so its named import of a split name is reported at the import too; TypeScript does so itself (TS1485) only
// under `verbatimModuleSyntax`. `rx-tsc --watch` runs this on every rebuild with fresh native programs. Declarations (`.d.ts`) are left as they are: a split package's projection re-exports
// its split dependencies' values, and only types are used there.
const path = require("node:path");
const { PROJECTION } = require("./index.js");

const HOST = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const DECLARATION = /\.d\.(?:[cm]?ts|[^.]+\.ts)$/;
const RX = /\.rx$/;
const JS = /\.[cm]?jsx?$/;


function hostViews(api, program, options) {
  const ts = require("./native.js").backend();
  const others = (options.customConditions ?? []).filter(c => c !== PROJECTION);
  // both views with isolatedModules, so a value re-export of a type-only name is reported (TS1448), and noImplicitAny, so
  // a namespace member read by a string key is (TS7053, else silently `any`); what the flags add elsewhere is in both
  // views and cancels out
  const views = { noEmit: true, isolatedModules: true, noImplicitAny: true };
  const projected = { ...options, customConditions: [...others, PROJECTION], ...views };
  const plain = { ...options, customConditions: others, ...views };
  if (!others.length) delete plain.customConditions;
  for (const o of [projected, plain]) { delete o.build; delete o.watch; delete o.incremental; delete o.composite; delete o.tsBuildInfoFile; }

  // the module graph of the program's own files, as JavaScript resolves it: each host file's split specifiers (a
  // specifier that resolves to two files, with and without the condition), and the local files it imports
  const direct = new Map();   // file → its split specifiers
  const edges = new Map();    // file → local files it imports
  const host = api.createModuleResolver(plain);
  const rx = api.createModuleResolver(projected);
  // Start from the files the mapped program actually loaded. Native import
  // lists include export stars, dynamic imports and type queries.
  for (const file of program.getSourceFileNames()) {
    if (!HOST.test(file)) continue;
    const metadata = program.getSourceFileMetadata(file);
    if (metadata?.isFromExternalLibrary || metadata?.isDefaultLibrary) continue;
    const specs = new Set(), to = [];
    for (const node of program.getSourceFile(file).imports) {
      const spec = node.text;
      if (!spec) continue;
      const mode = program.getModeForUsageLocation(file, node);
      const b = host.resolveModuleName(spec, path.dirname(file), mode).resolvedModule;
      const a = rx.resolveModuleName(spec, path.dirname(file), mode).resolvedModule;
      if (a && b && path.resolve(a.resolvedFileName) !== path.resolve(b.resolvedFileName)) specs.add(spec);
      if (b && !b.isExternalLibraryImport) to.push(path.resolve(b.resolvedFileName));
    }
    if (specs.size) direct.set(file, [...specs]);
    edges.set(file, to);
  }
  if (!direct.size) return [];
  // the host files that reach a split module, and through which file they reach it
  const reach = new Map();   // file → { specs, via }
  for (const [file, specs] of direct) reach.set(file, { specs, via: null });
  for (let grew = true; grew;) {
    grew = false;
    for (const [file, to] of edges) {
      if (reach.has(file) || RX.test(file)) continue;
      const hit = to.find(t => reach.has(t)); if (!hit) continue;
      reach.set(file, { specs: reach.get(hit).specs, via: hit }); grew = true;
    }
  }
  const roots = [...reach.keys()];
  // verbatimModuleSyntax makes the native checker flag even unused
  // value imports. Apply that extra test to JS only (TS erases them).
  const viewsToCheck = [projected, plain];
  if (!plain.verbatimModuleSyntax && roots.some(f => JS.test(f))) {
    viewsToCheck.push({ ...projected, verbatimModuleSyntax: true }, { ...plain, verbatimModuleSyntax: true });
  }
  const programs = api.createSnapshot({ createPrograms: viewsToCheck.map(compilerOptions =>
    ({ rootFiles: roots, compilerOptions })) }).operation.createdPrograms;
  const diagnosticsOf = (p, file) => [...p.getSyntacticDiagnostics(file), ...p.getSemanticDiagnostics(file)];
  const why = (file, { specs, via }) => {
    const names = `${specs.map(s => `"${s}"`).join(", ")} ${specs.length === 1 ? "is a split package" : "are split packages"}`;
    const through = via ? ` (reached through ${JSON.stringify(path.relative(path.dirname(file), via).replace(/^(?!\.)/, "./"))})` : "";
    return `${names}${through}: this file runs against ${specs.length === 1 ? "its" : "their"} JavaScript, which exports only the module factory (import the default and call it with the app, or import the name from an .rx module) (G9)`;
  };
  const out = [];
  for (const file of roots) {
    if (DECLARATION.test(file)) continue;
    const seen = new Set();
    const key = d => [d.startPosition.line, d.startPosition.character, d.code].join("/");
    for (let i = 0; i < programs.length && (!i || JS.test(file)); i += 2) {
      for (const d of diagnosticsOf(programs[i], file)) if (d.startPosition) seen.add(key(d));
      for (const d of diagnosticsOf(programs[i + 1], file)) {
        if (!d.startPosition || seen.has(key(d)) || (i && d.code !== 1485)) continue;
        seen.add(key(d));
        const { line, character } = d.startPosition;
        const source = programs[i + 1].getSourceFile(file);
        const name = /^[\w$]*/.exec(source.text.split(/\r\n?|\n/)[line].slice(character))[0];
        const note = d.code === 1448 && !options.isolatedModules && !options.verbatimModuleSyntax ? " (TypeScript reports this one only under isolatedModules; it fails at link time either way)" : "";
        const message = i ? "'"+name+"' resolves to a type-only declaration: JavaScript keeps this import whether it is used or not (does not provide an export named '"+name+"')" : ts.flattenDiagnosticMessage(d, " ");
        out.push({ file, line: line + 1, column: character + 1, code: d.code, name, spec: reach.get(file).specs[0],
          message: message + note + " — " + why(file, reach.get(file)) });
      }
    }
  }
  return out;
}
module.exports = { hostViews };
