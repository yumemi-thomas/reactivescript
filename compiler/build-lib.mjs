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

// Emit declarations from the same TSX the editor checks. Nothing is written until
// both compilation targets and the entire public type graph have passed.
function declarations(modules, prelude, write) {
  let ts;
  try { ts = requireHere("typescript"); }
  catch { throw Error("install TypeScript in the library workspace to emit declarations"); }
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
  const program = ts.createProgram([...files.keys()], opts, host);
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

function build() {
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  if (pkg.files && !pkg.files.some(f => /^(?:\.\/)?dist(?:\/\*\*?)?\/?$/.test(f))) throw Error("include dist in package.json files");
  const graph = new Map(), outputs = new Map();
  const write = (file, text) => {
    if (!path.resolve(file).startsWith(dist + path.sep)) throw Error("outside library output " + file);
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
            if (spec.startsWith(".") && spec.endsWith(".rx")) continue;
            const name = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
            if (!pkg.dependencies?.[name] && !pkg.peerDependencies?.[name]) {
              throw Error(file + " imports " + spec + " outside the declared package dependencies");
            }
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
  declarations(graph, prelude, write);
  for (const [file, text] of outputs) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  console.log(pkg.name + " built " + graph.size + " modules (" + outputs.size + " files)");
}
try { build(); } catch (e) { console.error(e.message); process.exitCode = 1; }
