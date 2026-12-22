#!/usr/bin/env node
// Build a native npm package. rxc embeds this file and supplies its own executable.
// The npm bin uses the Node-API build of the same compiler.
import { createHash } from "node:crypto";
import { createRequire, isBuiltin, SourceMap } from "node:module";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { availableParallelism } from "node:os";
import { promisify } from "node:util";
import { Worker, parentPort } from "node:worker_threads";
import { readFileSync, lstatSync, realpathSync, mkdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const cli = process.env.RX_BUILD_CLI;
const root = realpathSync(process.argv[cli ? 1 : 2] ?? ".");
const manifest = path.join(root, "package.json");
const requireHere = createRequire(manifest);
const src = path.join(root, "src");
const dist = path.join(root, "dist");
const slash = p => p.replaceAll("\\", "/");
const relative = (a, b) => {
  const s = slash(path.relative(a, b));
  return s.startsWith("../") ? s : "./" + s;
};
const run = promisify(execFile);
const targets = [["dom", "browser"], ["ssr", "server"]];
// G9 (packages.md "Keeping named exports out of JavaScript"): the export condition RX tools add to TypeScript's
// (`customConditions`) to read a module's named projection, where a split row's `types` names the JavaScript view.
const PROJECTION = "rx-projection";

function native(file) {
  const { app } = createRequire(import.meta.url)("./index.js");
  return targets.map(([target]) => app(file, target, null, false, true));
}

async function command(file) {
  const output = [];
  for (const [target] of targets) {
    const { stdout } = await run(cli, ["app", file, "--lib", "--target", target], { maxBuffer: 128 << 20 });
    output.push(stdout);
  }
  return output;
}

async function compilePair(file, worker) {
  if (cli) return command(file);
  if (!worker) return native(file);
  const reply = once(worker, "message");
  worker.postMessage(file);
  return (await reply)[0];
}

// Bound both parallelism and buffered output. Workers take the next available
// entry, but validation and writes always follow manifest order.
async function* compileEntries(files) {
  const jobs = Number(process.env.RX_BUILD_JOBS ?? (files.length < 8 ? 1 : Math.min(4, availableParallelism())));
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw Error("RX_BUILD_JOBS must be a positive integer");
  const width = Math.min(files.length, jobs);
  // Prepare before parallel workers and both targets. The CLI prepares its own disk reads.
  if (!cli) {
    const drafts = createRequire(import.meta.url)("./src/drafts.cjs");
    for (const file of files) drafts(file);
  }
  const workers = [];
  try {
    if (!cli && width > 1) {
      for (let i = 0; i < width; i++) workers.push(new Worker(new URL(import.meta.url)));
    }
    const window = width === 1 ? 1 : width * 4;
    for (let start = 0; start < files.length; start += window) {
      const batch = files.slice(start, start + window);
      const results = [];
      let next = 0;
      async function consume(worker) {
        while (next < batch.length) {
          const i = next++;
          try { results[i] = await compilePair(batch[i], worker); }
          catch (error) { results[i] = { error }; return; }
        }
      }
      await Promise.all(Array.from({ length: width }, (_, i) => consume(workers[i])));
      for (const [i, result] of results.entries()) {
        if (result.error) throw result.error;
        yield [batch[i], result];
      }
    }
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

// A package export is a native module (`reactivescript` first) or a declared JS module: src/<stem>.js with its
// declaration src/<stem>.d.rx (spec/09 MO-10c) and its TypeScript view src/<stem>.d.ts, published at the same rows
// without `reactivescript`. Its declaration is written once, beside its `types` file, where an importing .rx module
// looks for it (MO-10c) and where the package's native signatures name it (`uses(./api.d.rx#router)`): one declaration,
// so a context it declares is one context to the package's modules and its consumers, and what it says
// (`renders(later)`, `instantiates`, rows) reaches them alike. Answers the native entries; `declared` collects the stems.
function entries(pkg, declared = [], splits = new Set()) {
  if (!pkg.name || !pkg.version || pkg.type !== "module") throw Error("expected name, version and type=module in package.json");
  const result = new Set();
  const ex = pkg.exports?.reactivescript ? { ".": pkg.exports } : pkg.exports;
  for (const [sub, row] of Object.entries(ex ?? {})) {
    if (row && typeof row === "object" && !("reactivescript" in row)) {
      const stem = /^\.\/dist\/browser\/([\w/-]+)\.js$/.exec(row.browser)?.[1];
      const conditions = Object.keys(row);
      if (!stem || stem === "__rx_prelude" || stem.split("/").some(p => !p || p === "node_modules") ||
          !/^\.\/[\w/-]+$/.test(sub) || row.types !== "./dist/" + stem + ".d.ts" ||
          row.node !== "./dist/server/" + stem + ".js" || row.default !== row.browser ||
          conditions.join() !== "types,browser,node,default") {
        throw Error("invalid declared export " + sub + " (expected types, browser, node, default)");
      }
      for (const ext of [".js", ".d.rx", ".d.ts"]) {
        if (!lstatSync(path.join(src, stem + ext), { throwIfNoEntry: false })?.isFile()) throw Error("declared export " + sub + " needs src/" + stem + ext);
      }
      declared.push(stem);
      continue;
    }
    const stem = /^\.\/dist\/([\w/-]+)\.d\.rx$/.exec(row?.reactivescript)?.[1];
    const conditions = Object.keys(row ?? {});
    const runtime = conditions.filter(k => k !== "reactivescript" && k !== "types" && k !== PROJECTION);
    // G9 split (opt-in): `rx-projection` names the named projection RX tools read, `types` the JavaScript view
    const split = !!row && Object.hasOwn(row, PROJECTION);
    if (!stem || stem === "__rx_prelude" || stem.split("/").some(p => !p || p === "node_modules") ||
        !/^(\.|\.\/[\w/-]+)$/.test(sub) ||
        row.types !== "./dist/" + stem + (split ? ".abi.d.ts" : ".d.ts") ||
        (split && (row[PROJECTION] !== "./dist/" + stem + ".d.ts" || conditions.indexOf(PROJECTION) > conditions.indexOf("types"))) ||
        row.browser !== "./dist/browser/" + stem + ".js" || row.node !== "./dist/server/" + stem + ".js" ||
        row.default !== row.browser || runtime.join() !== "browser,node,default" ||
        conditions.indexOf("types") > conditions.indexOf("browser")) {
      throw Error("invalid native export " + sub + " (expected reactivescript and types before browser, node, default; " +
        `with "${PROJECTION}", it names ./dist/<module>.d.ts before types, and types ./dist/<module>.abi.d.ts)`);
    }
    result.add(slash(path.join(src, stem + ".rx")));
    if (split) splits.add(stem);
  }
  if (!result.size) throw Error("no public package exports");
  return result;
}

function checkDependency(pkg, file, spec) {
  const name = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
  if (!Object.hasOwn(pkg.dependencies ?? {}, name) && !Object.hasOwn(pkg.peerDependencies ?? {}, name)) {
    throw Error(file + " imports " + spec + " outside the declared package dependencies");
  }
}

function local(file) {
  const rel = path.relative(src, file);
  if (!rel || rel.startsWith(".." + path.sep) || rel === ".." || path.isAbsolute(rel) ||
      rel.split(path.sep).includes("node_modules") || realpathSync(file) !== file) {
    throw Error("library helper must be a file under src: " + file);
  }
  return rel;
}

// Use TypeScript's module specifiers. A quote in a file name belongs to the path,
// and a string literal type spelling the same text must stay unchanged.
// Keep the tsrs service alive for the build. Each snapshot has its own
// resolver, including the two distinct consumer views of split packages.
let api;
function session() {
  if (requireHere("tsrs/package.json").version !== "7.1.0") throw Error("install tsrs@7.1.0 in the library workspace");
  const ts = { ...requireHere("tsrs/sync"), ...requireHere("tsrs/ast"), ...requireHere("tsrs/ast/is"), ...requireHere("tsrs/fs") };
  api = new ts.API({ cwd: root });
  return ts;
}
function importsOf(file, text) {
  const lease = api.createSourceFile(file, text);
  try {
    const source = lease.sourceFile;
    return (source.imports ?? []).map(n => ({ fileName: n.text, pos: n.getStart(source) }));
  } finally { lease.dispose(); }
}

function typeProject(ts, files, options, hidden = []) {
  const snapshot = api.createSnapshot({
    fileSystem: ts.createFileSystemLayer([...files], { removedPaths: hidden }),
    createPrograms: [{ rootFiles: [...files.keys()], compilerOptions: options }],
  });
  const program = snapshot.operation.createdPrograms[0];
  const errors = [...program.getConfigFileParsingDiagnostics(), ...program.getProgramDiagnostics(), ...program.getGlobalDiagnostics()];
  if (errors.length) throw Error(ts.formatDiagnostics(errors, program));
  return snapshot.getProject(program.id);
}

function compiledImports(text, imports) {
  for (const { fileName, pos } of imports) {
    if (!fileName.startsWith(".") || !fileName.endsWith(".rx")) continue;
    const at = pos + 1 + fileName.length - 3; // pos points to the opening quote
    if (text.startsWith(".rx", at)) text = text.slice(0, at) + ".js" + text.slice(at + 3);
  }
  return text;
}

// JS adapters keep their original specifiers on both targets. Follow their
// static module graph, without importing or executing user code at build time.
// A JS adapter may import one of the package's own .rx modules for its module
// factory (`import lib from "./index.rx"`, read through the runtime's
// `functions(lib)` or `components(lib)`, spec/11 CP-4e): the specifier becomes
// the compiled module's `.js` on each target, as a compiled module's own are.
function copyHelpers(pkg, modules, write, declared = []) {
  const visited = new Set();
  function visit(file, spec) {
    if (!spec.startsWith(".")) return checkDependency(pkg, file, spec);
    if (/\.rx$/.test(spec)) {
      const dep = path.resolve(path.dirname(file), spec);
      if (!modules.has(slash(dep))) throw Error(file + " imports " + spec + ", which is not one of the package's compiled .rx modules");
      return;
    }
    if (!/\.m?js$/.test(spec)) throw Error(file + " needs a .js or .mjs extension for " + spec);
    const dep = path.resolve(path.dirname(file), spec);
    if (visited.has(dep)) return;
    visited.add(dep);
    const rel = local(dep);
    const text = readFileSync(dep, "utf8");
    const imports = importsOf(dep, text);
    const copied = compiledImports(text, imports);
    for (const folder of ["browser", "server"]) write(path.join(dist, folder, rel), copied);
    for (const { fileName } of imports) visit(dep, fileName);
  }
  for (const [file, data] of modules) {
    for (const spec of data.helpers) visit(file, spec);
  }
  // a declared export: its module graph, its declaration beside it on each target, and its TypeScript view
  for (const stem of declared) {
    const at = path.join(src, stem);
    visit(at, "./" + path.basename(stem) + ".js");
    write(path.join(dist, stem + ".d.rx"), readFileSync(at + ".d.rx", "utf8"));
    write(path.join(dist, stem + ".d.ts"), readFileSync(at + ".d.ts", "utf8"));
  }
}

// Emit declarations from the same TSX the editor checks. Nothing is written until
// both compilation targets and the entire public type graph have passed.
function declarations(ts, pkg, modules, prelude, write, declared) {
  copyHelpers(pkg, modules, write, declared);
  const helpers = slash(path.join(src, "__rx_prelude.d.ts"));
  const files = new Map([[helpers, prelude]]);
  for (const [file, data] of modules) files.set(file + ".tsx", data.projection);
  const opts = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve, jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false,
    useUnknownInCatchVariables: false, skipLibCheck: true, types: [], allowImportingTsExtensions: true,
    paths: { __rx_prelude: [helpers] }, rootDir: src, outDir: dist, declaration: true, emitDeclarationOnly: true,
    customConditions: [PROJECTION],   // a dependency's named projection, as RX importers read it
  };
  // A companion declaration can use a published .js path before its
  // source has been emitted. Give that path a type-only forwarding module.
  const resolver = api.createModuleResolver(opts);
  for (const file of modules.keys()) {
    const stem = file.slice(0, -3);
    if (!resolver.resolveModuleName("./" + path.basename(stem) + ".js", path.dirname(file)).resolvedModule)
      files.set(stem + ".d.ts", 'export * from ' + JSON.stringify("./" + path.basename(file)) + ';');
  }
  const { program } = typeProject(ts, files, opts);
  for (const name of program.getSourceFileNames()) {
    const file = path.resolve(name);
    if (file.startsWith(src + path.sep) && !files.has(slash(file)) && program.getSourceFile(name).isDeclarationFile) {
      write(path.join(dist, local(file)), program.getSourceFile(name).text);
    }
  }
  const result = program.emitToString();
  const errors = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics(),
    ...program.getDeclarationDiagnostics(), ...result.diagnostics].filter(d => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    // Only the virtual .rx.tsx files have a projection. Keep diagnostics
    // on real TypeScript sources and companion declarations as they are.
    const maps = new Map();
    const display = errors.map(d => {
      if (!d.fileName?.endsWith(".rx.tsx") || !d.startPosition) return d;
      const fileName = slash(d.fileName.slice(0, -4));
      const data = modules.get(fileName);
      if (!data) return d;
      if (!maps.has(fileName)) maps.set(fileName, new SourceMap(JSON.parse(data.typeMap)));
      // findOrigin includes the offset within a copied token, e.g. the
      // property name after its dot. Both of its coordinates start at 1.
      const { line, character } = d.startPosition;
      const origin = maps.get(fileName).findOrigin(line + 1, character + 1);
      if (!origin.fileName) return d;
      return { ...d, fileName, startPosition: { line: origin.lineNumber - 1, character: origin.columnNumber - 1 } };
    });
    throw Error(ts.formatDiagnostics(display, program));
  }
  if (result.emitSkipped) throw Error("tsrs skipped declaration emission");
  for (const [file, { text }] of result.outputFiles) {
    const out = file.replace(/\.rx\.d\.ts$/, ".d.ts");
    const helper = relative(path.dirname(out), path.join(dist, "__rx_prelude.js"));
    const declared = text.replaceAll('"__rx_prelude"', JSON.stringify(helper));
    write(out, compiledImports(declared, importsOf(out, declared)));
  }
  write(path.join(dist, "__rx_prelude.d.ts"), prelude + ABI_PRELUDE);
}

// G9 (packages.md "What ships", "From JavaScript"): the module factory ABI as a JavaScript or TypeScript host sees it.
// Each module's `.d.ts` keeps its named projection (what RX importers and rx-tsc read) and gains a default export: the
// factory `module(rt)` the JS file default-exports, answering one member per export. A member's calling convention
// comes from the export's `.d.rx` row, which the `.d.ts` cannot say: a value (source, equation, JS value) is an
// accessor; an instantiating fn's `ref` parameter takes a getter or a plain value (E-9b) and its call answers an
// accessor of its result; a plain fn, an action, a server fn, a component and an error class are as projected; a
// context is opaque. Types and overloads are the projection's own declarations, rewritten; a name re-exported from
// another of the package's modules is that module's member.
const ABI_PRELUDE = `
/** G9: the module factory ABI of a compiled package (packages.md "From JavaScript"). */
/** A \`ref\` argument from JavaScript (E-9b): a getter, or a plain value read as a constant. A function value is always
 *  taken as its getter, so a \`ref\` parameter whose value is a function takes only a getter. */
export type RxRef<T> = (() => T) | Exclude<T, Function>;
/** An exported context, for JavaScript an opaque handle (provide and read it from .rx code). */
export interface RxContext<T> { readonly __rxContext?: (t: T) => T }
export type RxContextOf<C> = C extends Ctx<infer T> ? RxContext<T> : never;
/** An instantiating fn whose declaration is not a local function (one signature, generics erased): \`R\` lists its \`ref\`
 *  parameters' positions. */
export type RxFactory<F, R extends number> = F extends (...a: infer A) => infer T ? (...a: { [K in keyof A]: K extends \`\${R}\` ? RxRef<A[K]> : A[K] }) => () => T : F;
`;

// The rows of a .d.rx text an ABI member needs: kind, `ref` positions, whether it instantiates, the origin.
function abiRows(text) {
  const rows = [];
  // As in the signature reader, comments inside a generic may contain stray quotes or brackets.
  function* syntax(s, i) {
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (s.startsWith("//", j)) { j = s.indexOf("\n", j + 2); if (j < 0) return; continue; }
      if (s.startsWith("/*", j)) { j = s.indexOf("*/", j + 2); if (j < 0) return; j++; continue; }
      if (c === '"' || c === "'" || c === "`") { for (j++; j < s.length && s[j] !== c; j++) if (s[j] === "\\") j++; continue; }
      yield j;
    }
  }
  const close = (s, i) => {   // s[i] opens a bracket: the index after its match
    const stack = [];
    for (const j of syntax(s, i)) {
      const c = s[j];
      if ("([{<".includes(c)) stack.push(c);
      else if (")]}>".includes(c) && !(c === ">" && s[j - 1] === "=")) { stack.pop(); if (!stack.length) return j + 1; }
    }
    throw Error("unbalanced .d.rx row: " + s);
  };
  const top = (s, sep) => {   // split at a depth-0 separator
    const out = [];
    let depth = 0, at = 0;
    for (const j of syntax(s, 0)) {
      const c = s[j];
      if ("([{<".includes(c)) depth++;
      else if (")]}>".includes(c) && !(c === ">" && s[j - 1] === "=")) depth--;
      else if (depth === 0 && s.startsWith(sep, j)) { out.push(s.slice(at, j)); at = j + sep.length; }
    }
    out.push(s.slice(at));
    return out;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("origin ")) {
      const [name, key] = JSON.parse(line.slice(7));
      if (rows.at(-1)?.name === name) rows.at(-1).origin = key;
      continue;
    }
    if (!line.startsWith("export ")) continue;
    let body = line.slice(7);
    if (body.startsWith('"')) body = JSON.parse(body);
    const word = /^(type|source|context|error|action|component|server|pure fn)\s+([\w$]+)/.exec(body);
    if (!word) {
      const name = /^[\w$]+/.exec(body)?.[0];
      if (!name) throw Error("unread .d.rx row: " + line);
      rows.push({ name, kind: "value" });
      continue;
    }
    const [, kind, name] = word;
    if (kind === "source") { rows.push({ name, kind: "value" }); continue; }
    if (kind === "server") { rows.push({ name: /fn\s+([\w$]+)/.exec(body)[1], kind: "plain" }); continue; }
    if (kind !== "pure fn") { rows.push({ name, kind: { type: "type", context: "context" }[kind] ?? "plain" }); continue; }
    let at = word[0].length;
    if (body[at] === "<") at = close(body, at);
    const end = close(body, at);
    const params = body.slice(at + 1, end - 1).trim();
    const refs = params ? top(params, ",").flatMap((p, i) => p.trim().startsWith("ref ") ? [i] : []) : [];
    const tail = top(body.slice(end), " ").map(t => t.trim());
    rows.push({ name, kind: tail.includes("instantiates") ? "factory" : "plain", refs });
  }
  return rows;
}

// Append each compiled module's ABI default export to its `.d.ts` (checked with the rest by checkPublishedTypes).
function moduleAbis(ts, modules, outputs) {
  for (const [file, data] of modules) {
    const rel = path.relative(src, file);
    const out = path.join(dist, rel.replace(/\.rx$/, ".d.ts"));
    const text = outputs.get(out);
    if (text === undefined) throw Error("no declaration emitted for " + file);
    const self = "./" + path.basename(rel).replace(/\.rx$/, ".js");
    const H = `import(${JSON.stringify(relative(path.dirname(out), path.join(dist, "__rx_prelude.js")))})`;
    const lease = api.createSourceFile(out, text);
    const sf = lease.sourceFile;
    const fns = new Map();   // a local exported function's overloads, as the projection declares them
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.name && st.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
        fns.set(st.name.text, [...(fns.get(st.name.text) ?? []), st]);
      }
    }
    const members = [];
    for (const row of abiRows(data.signature)) {
      if (row.kind === "type") continue;
      const key = JSON.stringify(row.name);
      // `.name`, not `[name]`: an indexed access misses a name a split dependency exports type-only (G9 split)
      const own = /^[A-Za-z_$][\w$]*$/.test(row.name) ? `typeof import(${JSON.stringify(self)}).${row.name}` : `typeof import(${JSON.stringify(self)})[${key}]`;
      const [from, name] = row.origin?.split("#") ?? [];
      if (from && from.startsWith(".") && /\.rx$/.test(from) && !/\.d\.rx$/.test(from) &&
          path.resolve(path.dirname(file), from) !== path.resolve(file)) {
        // a re-export of another of the package's modules: the same member of that module's instance
        members.push(`readonly ${key}: ReturnType<typeof import(${JSON.stringify(from.replace(/\.rx$/, ".js"))}).default>[${JSON.stringify(name)}]`);
      } else if (row.kind === "value") {
        members.push(`readonly ${key}: () => ${own}`);
      } else if (row.kind === "context") {
        members.push(`readonly ${key}: ${H}.RxContextOf<${own}>`);
      } else if (row.kind === "factory" && fns.has(row.name)) {
        const sigs = fns.get(row.name).map(fn => {
          const tps = fn.typeParameters ? `<${fn.typeParameters.map(t => t.getText(sf)).join(", ")}>` : "";
          const ps = fn.parameters.map((p, i) => {
            const ty = p.type ? p.type.getText(sf) : "any";
            return `${p.dotDotDotToken ? "..." : ""}${p.name.getText(sf)}${p.questionToken ? "?" : ""}: ${row.refs.includes(i) ? `${H}.RxRef<${ty}>` : ty}`;
          });
          return `${tps}(${ps.join(", ")}): () => (${fn.type ? fn.type.getText(sf) : "any"})`;
        });
        members.push(`readonly ${key}: { ${sigs.join("; ")} }`);
      } else if (row.kind === "factory") {
        members.push(`readonly ${key}: ${H}.RxFactory<${own}, ${row.refs.length ? row.refs.join(" | ") : "never"}>`);
      } else {
        members.push(`readonly ${key}: ${own}`);
      }
    }
    lease.dispose();
    outputs.set(out, text + `/** The module factory ABI (G9): what this module's JavaScript default-exports, called with the app's runtime. */
declare const __rx_module: (rt: unknown) => {
${members.map(m => "    " + m + ";\n").join("")}};
export default __rx_module;
`);
  }
}

// G9 split (opt-in, packages.md "Keeping named exports out of JavaScript"): an entry whose row names its projection under
// \`rx-projection\` gets a JavaScript view at its \`types\`: every named export type-only, so TypeScript refuses a named
// value import that has no run-time binding (TS1362, or TS1485 under verbatimModuleSyntax) and keeps it for types and
// \`typeof\`; and the module factory as the default export. The projection itself is unchanged, beside it.
function jsViews(splits, write, { program, checker }) {
  for (const stem of splits) {
    // TS 6 loses the type-only flag through namespace reads and can crash
    // on aliased re-exports of an export type *. Enumerate the public API,
    // including names that arrived through barrels, from the checked module.
    const file = program.getSourceFile(path.join(dist, stem + ".d.ts"));
    const names = checker.getExportsOfModule(checker.getSymbolAtLocation(file))
      .map(symbol => symbol.name).filter(name => name !== "default").sort()
      .map(name => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name) ? name : JSON.stringify(name));
    const self = JSON.stringify("./" + path.basename(stem) + ".js");
    write(path.join(dist, stem + ".abi.d.ts"), `/** JavaScript's view of this module (G9): the module factory, \`make(createApp(…))\`; the named exports are its
 *  types only (the RX projection, with RX tools' \`${PROJECTION}\` condition, is ${self.slice(1, -1).replace(/\.js$/, ".d.ts")}). */
export type { ${names.join(", ")} } from ${self};
export { default } from ${self};
`);
  }
}

// TypeScript can infer import("dep").T in a public declaration even when
// the JS imports only a different package. A hoisted dependency would mask
// the broken declaration until a consumer installs with isolated dependencies.
function checkTypeDependencies(ts, pkg, source) {
  function visit(node) {
    const spec = ts.isImportTypeNode(node) ? node.argument.literal
      : ts.isExternalModuleReference(node) ? node.expression
      : ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : undefined;
    if (spec && ts.isStringLiteral(spec)) {
      const name = spec.text;
      if (!name.startsWith(".") && !name.startsWith("#") && !isBuiltin(name)
          && name !== pkg.name && !name.startsWith(pkg.name + "/")) {
        checkDependency(pkg, source.fileName, name);
      }
    }
    node.forEachChild(visit);
  }
  visit(source);
}

// A valid projection can still emit an invalid declaration, for instance
// when TS expands a recursive type from another file and loses a private
// alias. Check the package as its consumer will see it. Existing files under
// dist must not resolve missing imports from an earlier successful build.
function checkPublishedTypes(ts, pkg, outputs, conditions) {
  const files = new Map();
  for (const [file, text] of outputs) {
    if (!/\.d\.[cm]?ts$/.test(file)) continue;
    files.set(path.resolve(file), text);
  }
  const options = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noImplicitAny: false, skipLibCheck: false, noEmit: true, types: [], customConditions: conditions,
  };
  const project = typeProject(ts, files, options, [dist]);
  const { program } = project;
  const errors = [];
  for (const file of files.keys()) {
    const source = program.getSourceFile(file);
    if (!source) throw Error("cannot read generated declaration " + file);
    if (conditions.length && file !== path.join(dist, "__rx_prelude.d.ts")) checkTypeDependencies(ts, pkg, source);
    errors.push(...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file));
  }
  const fatal = errors.filter(d => d.category === ts.DiagnosticCategory.Error);
  if (fatal.length) throw Error("invalid published declarations" + (conditions.length ? "" : " (as JavaScript's TypeScript reads them, without " + PROJECTION + ")") + "\n" + ts.formatDiagnostics(fatal, program));
  return project;
}

// Only prune files matching the previous successful build. Identical
// browser/server scripts and .rx source maps alone do not prove ownership.
const LISTED = path.join(dist, ".rx-build.json");
const digest = data => createHash("sha256").update(data).digest("hex");
function checkPath(file) {
  for (let p = file; p !== root; p = path.dirname(p)) {
    if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink in library output path " + p);
  }
}
function obsolete(outputs) {
  for (const file of [LISTED, ...outputs.keys()]) checkPath(file);
  if (!lstatSync(LISTED, { throwIfNoEntry: false })) return [];
  const { files, hashes } = JSON.parse(readFileSync(LISTED, "utf8"));
  if (!Array.isArray(files) || !hashes) throw Error("invalid library output manifest " + LISTED);
  const stale = [];
  for (const name of files) {
    const file = path.resolve(dist, name);
    if (!file.startsWith(dist + path.sep) || slash(path.relative(dist, file)) !== name || file === LISTED) {
      throw Error("invalid library output path " + name);
    }
    if (outputs.has(file)) continue;
    checkPath(file);
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    if (digest(readFileSync(file)) !== hashes[name]) {
      throw Error("refusing to delete modified library output " + file + ". Move it out of dist before rebuilding.");
    }
    stale.push(file);
  }
  return stale;
}
function removeObsolete(files) {
  for (const file of files) {
    unlinkSync(file);
    for (let dir = path.dirname(file); dir !== dist; dir = path.dirname(dir)) {
      try { rmdirSync(dir); } catch (e) {
        if (!["ENOTEMPTY", "EEXIST"].includes(e.code)) throw e;
        break;
      }
    }
  }
}

async function build() {
  let last = performance.now();
  const timings = {};
  const mark = name => {
    const now = performance.now();
    timings[name] = Math.round(now - last);
    last = now;
  };
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  if (pkg.files && !pkg.files.some(f => /^(?:\.\/)?dist(?:\/\*\*?)?\/?$/.test(f))) throw Error("include dist in package.json files");
  const graph = new Map(), outputs = new Map();
  const write = (file, text) => {
    if (!path.resolve(file).startsWith(dist + path.sep)) throw Error("outside library output " + file);
    if (outputs.has(file) && outputs.get(file) !== text) throw Error("conflicting library output " + file);
    outputs.set(file, text);
  };
  const contracts = new Map();
  let prelude;
  const declared = [], splits = new Set();
  for await (const [entry, pair] of compileEntries([...entries(pkg, declared, splits)])) {
    let browser;
    for (const [index, [target, folder]] of targets.entries()) {
      const out = JSON.parse(pair[index]);
      if (out.error) throw Error(out.error);
      if (out.diagnostics) throw Error(out.diagnostics.map(d => d.file + ":" + (d.range ? d.range.start.line + ":" + (d.range.start.column + 1) : d.line) + " " + d.code + " " + d.msg).join("\n"));
      const contract = contracts.get(entry) ?? { abi: out.abi, rows: out.rows, trust: [] };
      // contract rows 3: the installed JS declarations it was checked against, by specifier (MO-9)
      contract[folder] = { dependencies: out.dependencies, declarations: out.declarations ?? {}, identities: out.identities, files: Object.keys(out.modules) };
      contracts.set(entry, contract);
      if (target === "dom") {
        browser = out.interfaces;
        prelude = out.prelude;
        if (!out.interfaces[entry]?.exports) throw Error(entry + " exports no public names");
        for (const [file, data] of Object.entries(out.interfaces)) {
          if (!file.startsWith(slash(src) + "/")) throw Error("library source outside src: " + file);
          if (data.projection.includes("export default __main")) throw Error("use named library exports in " + file);
          graph.set(file, data);
          for (const spec of data.imports) {
            if (!spec.startsWith(".")) checkDependency(pkg, file, spec);
          }
        }
      } else {
        for (const file of new Set([...Object.keys(browser), ...Object.keys(out.interfaces)])) {
          if (browser[file]?.signature !== out.interfaces[file]?.signature) {
            throw Error("incompatible browser and server signatures for " + file +
              " (both targets share one .d.rx file). Check conditional dependency exports.");
          }
        }
      }
      for (const [file, mod] of Object.entries(out.modules)) {
        const name = path.relative(src, file).replace(/\.rx$/, ".js");
        const js = path.join(dist, folder, name);
        const map = JSON.parse(mod.map);
        map.file = path.basename(js);
        map.sources = [relative(path.dirname(js), file)];
        map.sourcesContent = [readFileSync(file, "utf8")];
        // Equal-length extension replacement keeps every mapping valid.
        const code = mod.code.replace(/^(import (?:\w+|\{ s\$server as \w+ \}) from "\.{1,2}\/[^"]*)\.rx";/gm, '$1.js";');
        const css = mod.css && target === "dom" ? "\nimport " + JSON.stringify("./" + path.basename(js) + ".css") + ";\n" : "";
        write(js, code + css + "\n//# sourceMappingURL=" + path.basename(js) + ".map\n");
        write(js + ".map", JSON.stringify(map));
        if (mod.css) write(js + ".css", mod.css);
      }
    }
  }
  for (const [file, data] of graph) {
    write(path.join(dist, path.relative(src, file).replace(/\.rx$/, ".d.rx")), data.signature);
  }
  mark("compile");
  const ts = session();
  declarations(ts, pkg, graph, prelude, write, declared);
  moduleAbis(ts, graph, outputs);
  mark("declarations");
  // as RX importers read them (a dependency's projection), then as a JavaScript host's TypeScript does
  const projection = checkPublishedTypes(ts, pkg, outputs, [PROJECTION]);
  jsViews(splits, write, projection);
  checkPublishedTypes(ts, pkg, outputs, []);
  // The graph is per entry, including private .rx modules, re-exports and
  // the static imports of local JS helpers. No build-machine paths are published.
  for (const [entry, contract] of contracts) {
    const stem = slash(path.relative(src, entry)).slice(0, -3);
    contract.signature = digest(outputs.get(path.join(dist, stem + ".d.rx")));
    const trust = new Set();
    for (const [, folder] of targets) {
      const row = contract[folder], files = new Set();
      const root = path.join(dist, folder);
      function visit(file) {
        if (files.has(file)) return;
        const code = outputs.get(file);
        if (code === undefined) throw Error("missing compiled artifact " + file);
        files.add(file);
        if (file.endsWith(".css")) return;
        for (const { fileName: spec } of importsOf(file, code)) {
          if (spec.startsWith(".")) visit(path.resolve(path.dirname(file), spec));
        }
      }
      for (const file of row.files) {
        const data = graph.get(file);
        for (const spec of data.imports) {
          if (spec.startsWith(".") ? data.helpers.includes(spec) : !Object.hasOwn(row.dependencies, spec))
            trust.add(spec.startsWith(".") ? slash(path.relative(src, path.resolve(path.dirname(file), spec))) : spec);
        }
        visit(path.join(root, path.relative(src, file).replace(/\.rx$/, ".js")));
      }
      row.files = [...files].map(file => slash(path.relative(root, file))).sort();
      // Append so generated source positions stay valid. Private JS is patchable.
      const js = path.join(root, stem + ".js");
      outputs.set(js, outputs.get(js) + "// rx-entry " + folder + " " + contract.signature + "\n");
    }
    contract.trust = [...trust].sort();
    write(path.join(dist, stem + ".rx.json"), JSON.stringify(contract) + "\n");
  }
  mark("validation");
  const removed = obsolete(outputs);
  for (const [file, text] of outputs) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  removeObsolete(removed);
  const files = [...outputs.keys()].map(f => slash(path.relative(dist, f))).sort();
  const hashes = Object.fromEntries(files.map(name => [name, digest(outputs.get(path.join(dist, name)))]));
  writeFileSync(LISTED, JSON.stringify({ files, hashes }, null, 1) + "\n");
  mark("write");
  if (process.env.RX_BUILD_TIMINGS === "1") console.error(JSON.stringify({ package: pkg.name, milliseconds: timings }));
  console.log(pkg.name + " built " + graph.size + " modules (" + outputs.size + " files" + (removed.length ? ", " + removed.length + " obsolete removed" : "") + ")");
}
if (parentPort) {
  parentPort.on("message", file => parentPort.postMessage(native(file)));
} else {
  try { await build(); } catch (e) { console.error(e.message); process.exitCode = 1; } finally { api?.close(); }
}
