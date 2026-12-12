#!/usr/bin/env node
// Build a native npm package. rxc embeds this file and supplies its own executable.
// The npm bin uses the Node-API build of the same compiler.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, mkdirSync, writeFileSync } from "node:fs";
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
function compile(file, target) {
  const output = JSON.parse(cli
    ? execFileSync(cli, ["app", file, "--lib", "--target", target], { maxBuffer: 128 << 20 })
    : createRequire(import.meta.url)("./index.js").app(file, target, null, false, true));
  if (output.error) throw Error(output.error);
  if (output.diagnostics) throw Error(output.diagnostics.map(d => d.file + ":" + d.line + " " + d.code + " " + d.msg).join("\n"));
  return output;
}

function entries(pkg) {
  if (!pkg.name || !pkg.version || pkg.type !== "module") throw Error("expected name, version and type=module in package.json");
  const result = new Set();
  const ex = pkg.exports?.reactivescript ? { ".": pkg.exports } : pkg.exports;
  for (const [sub, row] of Object.entries(ex ?? {})) {
    const stem = /^\.\/dist\/([\w/-]+)\.d\.rx$/.exec(row?.reactivescript)?.[1];
    const conditions = Object.keys(row ?? {});
    const runtime = conditions.filter(k => k !== "reactivescript" && k !== "types");
    if (!stem || stem === "__rx_prelude" || stem.split("/").some(p => !p || p === "node_modules") ||
        !/^(\.|\.\/[\w/-]+)$/.test(sub) || row.types !== "./dist/" + stem + ".d.ts" ||
        row.browser !== "./dist/browser/" + stem + ".js" || row.node !== "./dist/server/" + stem + ".js" ||
        row.default !== row.browser || runtime.join() !== "browser,node,default" ||
        conditions.indexOf("types") > conditions.indexOf("browser")) {
      throw Error("invalid native export " + sub + " (expected reactivescript and types before browser, node, default)");
    }
    result.add(slash(path.join(src, stem + ".rx")));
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

// JS adapters keep their original specifiers on both targets. Follow their
// static module graph, without importing or executing user code at build time.
function copyHelpers(ts, pkg, modules, write) {
  const visited = new Set();
  function visit(file, spec) {
    if (!spec.startsWith(".")) return checkDependency(pkg, file, spec);
    if (!/\.m?js$/.test(spec)) throw Error(file + " needs a .js or .mjs extension for " + spec);
    const dep = path.resolve(path.dirname(file), spec);
    if (visited.has(dep)) return;
    visited.add(dep);
    const rel = local(dep);
    const text = readFileSync(dep, "utf8");
    for (const folder of ["browser", "server"]) write(path.join(dist, folder, rel), text);
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) visit(dep, fileName);
  }
  for (const [file, data] of modules) {
    for (const spec of data.helpers) visit(file, spec);
  }
}

// Emit declarations from the same TSX the editor checks. Nothing is written until
// both compilation targets and the entire public type graph have passed.
function declarations(ts, pkg, modules, prelude, write) {
  copyHelpers(ts, pkg, modules, write);
  const helpers = slash(path.join(src, "__rx_prelude.d.ts"));
  const files = new Map([[helpers, prelude]]);
  for (const [file, data] of modules) files.set(file + ".tsx", data.projection);
  const opts = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve, jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false,
    useUnknownInCatchVariables: false, skipLibCheck: true, types: [], allowImportingTsExtensions: true,
    paths: { __rx_prelude: [helpers] }, rootDir: src, outDir: dist, declaration: true, emitDeclarationOnly: true,
  };
  const host = ts.createCompilerHost(opts);
  const { readFile, fileExists } = host;
  host.readFile = p => files.get(slash(p)) ?? readFile(p);
  host.fileExists = p => files.has(slash(p)) || fileExists(p);
  // A companion .d.ts may import a native type by its published .js
  // path. Resolve that edge to the very same virtual .rx.tsx source.
  // Unresolved aliases in a skipped declaration otherwise become any or
  // leak the adapter's private type parameters into the emitted API.
  host.resolveModuleNameLiterals = (names, parent, _redirect, options) => names.map(({ text }) => {
    const resolved = ts.resolveModuleName(text, parent, options, host);
    if (!resolved.resolvedModule && /^\.\.?\/.*\.js$/.test(text)) {
      const file = slash(path.resolve(path.dirname(parent), text.slice(0, -3) + ".rx.tsx"));
      if (files.has(file)) return { resolvedModule: { resolvedFileName: file, extension: ts.Extension.Tsx } };
    }
    return resolved;
  });
  const program = ts.createProgram([...files.keys()], opts, host);
  // TypeScript reads, but never emits, hand-written declarations. Preserve
  // their transitive imports, including type-only edges without a JS file.
  for (const source of program.getSourceFiles()) {
    const file = path.resolve(source.fileName);
    if (source.isDeclarationFile && file.startsWith(src + path.sep) && source.fileName !== helpers) {
      write(path.join(dist, local(file)), source.text);
    }
  }
  const diagnostics = ts.getPreEmitDiagnostics(program);
  const result = program.emit(undefined, (file, text) => {
    const out = file.replace(/\.rx\.d\.ts$/, ".d.ts");
    const helper = relative(path.dirname(out), path.join(dist, "__rx_prelude.js"));
    write(out, text.replaceAll('"__rx_prelude"', JSON.stringify(helper))
      .replace(/((?:from |import\()["']\.{1,2}\/[^"']*)\.rx(["'])/g, "$1.js$2"));
  });
  const errors = [...diagnostics, ...result.diagnostics].filter(d => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw Error(ts.formatDiagnostics(errors, host));
  write(path.join(dist, "__rx_prelude.d.ts"), prelude);
}

// A valid projection can still emit an invalid declaration, for instance
// when TS expands a recursive type from another file and loses a private
// alias. Check the package as its consumer will see it. Existing files under
// dist must not resolve missing imports from an earlier successful build.
function checkPublishedTypes(ts, outputs) {
  const files = new Map(), dirs = new Set([dist]);
  for (const [file, text] of outputs) {
    if (!/\.d\.[cm]?ts$/.test(file)) continue;
    files.set(path.resolve(file), text);
    let dir = path.dirname(file);
    while (dir.startsWith(dist + path.sep)) {
      dirs.add(dir);
      dir = path.dirname(dir);
    }
  }
  const options = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noImplicitAny: false, skipLibCheck: false, noEmit: true, types: [],
  };
  const host = ts.createCompilerHost(options);
  const { readFile, fileExists, directoryExists, realpath } = host;
  const localOutput = p => p === dist || p.startsWith(dist + path.sep);
  host.readFile = p => localOutput(path.resolve(p)) ? files.get(path.resolve(p)) : readFile(p);
  host.fileExists = p => localOutput(path.resolve(p)) ? files.has(path.resolve(p)) : fileExists(p);
  host.directoryExists = p => localOutput(path.resolve(p)) ? dirs.has(path.resolve(p)) : directoryExists(p);
  host.realpath = p => localOutput(path.resolve(p)) ? path.resolve(p) : realpath(p);
  const program = ts.createProgram([...files.keys()], options, host);
  const errors = [];
  for (const file of files.keys()) {
    const source = program.getSourceFile(file);
    if (!source) throw Error("cannot read generated declaration " + file);
    errors.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source));
  }
  const fatal = errors.filter(d => d.category === ts.DiagnosticCategory.Error);
  if (fatal.length) throw Error("invalid published declarations\n" + ts.formatDiagnostics(fatal, host));
}

function build() {
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  if (pkg.files && !pkg.files.some(f => /^(?:\.\/)?dist(?:\/\*\*?)?\/?$/.test(f))) throw Error("include dist in package.json files");
  const graph = new Map(), outputs = new Map();
  const write = (file, text) => {
    if (!path.resolve(file).startsWith(dist + path.sep)) throw Error("outside library output " + file);
    if (outputs.has(file) && outputs.get(file) !== text) throw Error("conflicting library output " + file);
    outputs.set(file, text);
  };
  let prelude;
  for (const entry of entries(pkg)) {
    for (const [target, folder] of [["dom", "browser"], ["ssr", "server"]]) {
      const out = compile(entry, target);
      if (target === "dom") {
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
      }
      for (const [file, mod] of Object.entries(out.modules)) {
        const name = path.relative(src, file).replace(/\.rx$/, ".js");
        const js = path.join(dist, folder, name);
        const map = JSON.parse(mod.map);
        map.file = path.basename(js);
        map.sources = [relative(path.dirname(js), file)];
        map.sourcesContent = [readFileSync(file, "utf8")];
        // Equal-length extension replacement keeps every mapping valid.
        const code = mod.code.replace(/^(import \w+ from "\.{1,2}\/[^"]*)\.rx";/gm, '$1.js";');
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
  let ts;
  try { ts = requireHere("typescript"); }
  catch { throw Error("install TypeScript in the library workspace to emit declarations"); }
  declarations(ts, pkg, graph, prelude, write);
  checkPublishedTypes(ts, outputs);
  for (const [file, text] of outputs) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  console.log(pkg.name + " built " + graph.size + " modules (" + outputs.size + " files)");
}
try { build(); } catch (e) { console.error(e.message); process.exitCode = 1; }
