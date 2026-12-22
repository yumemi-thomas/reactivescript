import { withProgram, diagnostics, formatDiagnostics } from "../ref/type-program.mjs";
// G9 split (opt-in, guide/packages.md "Keeping named exports out of JavaScript"): the "." row names the RX projection
// under `rx-projection` (dist/index.d.ts) and JavaScript's view under `types` (dist/index.abi.d.ts: the module factory,
// every name type-only). Checked against the built package as an installed consumer resolves it (test/link.mjs):
//  - plain strict TypeScript: the factory and the exported types check; each named value use is TS1362, and the import
//    itself TS1485 under verbatimModuleSyntax;
//  - with `rx-projection` (what RX tools read): the same named imports check, as the projection;
//  - rx-tsc over an .rx module importing the names passes, and a TS host file beside it importing a name is refused;
//  - a dependent split package that imports and re-exports this one's values builds (build-lib: both published-type
//    checks), and a plain consumer reads its factory and is refused its named values;
//  - run time: the named import has no binding on either build, the factories run.
// Usage: node test/split.mjs   (after the package is built). Writes only to a temporary directory it removes.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function checkSplit(url, fixture) {
  const root = join(dirname(fileURLToPath(url)), "..");
  const repo = join(root, "../..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

  const { values, type, dependent, rxModule, runFactory, hostDeps = [], subpaths = {} } = fixture(pkg);

  let pass = 0, fail = 0;
  const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} split: ${name}${ok ? "" : `\n  ${String(detail).slice(0, 3000)}`}`); };
  const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { const p = join(dir, f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); } };
  const link = (dir, name, target) => { const p = join(dir, "node_modules", name); mkdirSync(dirname(p), { recursive: true }); if (!existsSync(p)) symlinkSync(target, p, "dir"); };

  const row = pkg.exports["."];
  check("the row names the projection before `types`, which names JavaScript's view",
    row["rx-projection"] === "./dist/index.d.ts" && row.types === "./dist/index.abi.d.ts" &&
    Object.keys(row).indexOf("rx-projection") < Object.keys(row).indexOf("types") && existsSync(join(root, "dist/index.abi.d.ts")), JSON.stringify(row));

  for (const subpath of Object.keys(subpaths)) {
    const row = pkg.exports["./" + subpath];
    const file = "./dist/" + subpath;
    check(subpath + " exposes its own typed factory", row?.["rx-projection"] === file + ".d.ts" &&
      row.types === file + ".abi.d.ts" && Object.keys(row).indexOf("rx-projection") < Object.keys(row).indexOf("types") &&
      existsSync(join(root, row.types)), JSON.stringify(row));
  }

  const ws = realpathSync(mkdtempSync(join(tmpdir(), "rx-split-")));
  process.on("exit", () => rmSync(ws, { recursive: true, force: true }));
  // the installation both consumers share: this package, the runtime the ports use, Solid, and this package's own deps
  const install = dir => {
    for (const name of hostDeps) {
      link(dir, name, realpathSync(join(root, "node_modules", name)));
      const file = `rx-types/${name}.d.rx`;
      put(dir, { [file]: readFileSync(join(root, file), "utf8") });
    }
    link(dir, pkg.name, realpathSync(root));
    link(dir, "@reactivescript/runtime", realpathSync(join(repo, "ports/node_modules/@reactivescript/runtime")));
    for (const d of ["solid-js", "@solidjs", "tsrs"]) link(dir, d, realpathSync(join(repo, "ref/node_modules", d)));
  };

  // a dependent split package
  const dep = join(ws, "dep");
  install(dep);
  put(dep, {
    "package.json": JSON.stringify({ name: "dep", version: "1.0.0", type: "module", files: ["dist"], peerDependencies: { [pkg.name]: pkg.version },
      exports: { ".": { reactivescript: "./dist/index.d.rx", "rx-projection": "./dist/index.d.ts", types: "./dist/index.abi.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }),
    "src/index.rx": dependent,
  });
  const built = spawnSync(process.execPath, [join(repo, "compiler/build-lib.mjs")], { cwd: dep, encoding: "utf8" });
  check("a dependent split package builds over it (both published-type checks)", built.status === 0, built.stderr + built.stdout);

  const app = join(ws, "app");
  install(app);
  link(app, "dep", dep);
  const subImports = Object.entries(subpaths).map(([path, name], i) =>
    `import factory${i}, { type ${name} } from "${pkg.name}/${path}";`).join("\n");
  const subChecks = Object.entries(subpaths).map(([path, name], i) =>
    `const member${i}: typeof ${name} = factory${i}(createApp({ root: null })).${name}; eq("${path}", typeof member${i}, "function");`).join("\n");
  const namedSubpaths = Object.entries(subpaths).map(([path, name]) =>
    `import { ${name} } from "${pkg.name}/${path}"; void ${name};`).join("\n");
  const named = values.map(v => `  // @ts-expect-error ${v}: no run-time binding (TS1362)\n  void ${v};`).join("\n");
  put(app, {
    "package.json": JSON.stringify({ name: "app", private: true, type: "module" }),
    // checked, not run (a named import has no run-time binding)
    "wrong.ts": `import { ${values.join(", ")} } from "${pkg.name}";
  import { keyOf } from "dep";
  export function wrong(): void {
${named}
    // @ts-expect-error a dependent package's own export, the same
    keyOf("x");
  }
  `,
    "main.ts": `import make, { type ${type.replace(/<.*/, "")} } from "${pkg.name}";
  import depMake, { type keyOf } from "dep";
${subImports}
  import { createApp } from "@reactivescript/runtime";
  const eq = (name: string, got: unknown, want: unknown): void => { if (got !== want) throw Error(name + ": " + String(got) + " !== " + String(want)); };
  const api = make(createApp({ root: null }));
  const d = depMake(createApp({ root: null }));
  export type T = ${type} | typeof keyOf;
${runFactory}
${subChecks}
  console.log("runtime ok");
  `,
    "verbatim.ts": `import { ${values[0]} } from "${pkg.name}";\nexport type A = typeof ${values[0]};\n`,
    "rxview.ts": `import { ${values.join(", ")} } from "${pkg.name}";\nimport { keyOf } from "dep";\nexport const all = [${values.join(", ")}, keyOf];\n${namedSubpaths}\n`,
    "named.mjs": `import { ${values[0]} } from "${pkg.name}";\nconsole.log(${values[0]});\n`,
  });
  const options = extra => ({ 
    strict: true, noEmit: true, skipLibCheck: true, types: [], allowImportingTsExtensions: true, lib: ["es2022", "dom"],
    jsx: "preserve", jsxImportSource: "@solidjs/web", ...extra });
  // Copy the published declarations away from the workspace. Linking the port
  // itself would let TypeScript find undeclared dependencies beside its sources.
  const isolated = join(ws, "isolated");
  const installed = join(isolated, "node_modules", pkg.name);
  put(installed, { "package.json": JSON.stringify(pkg) });
  cpSync(join(root, "dist"), join(installed, "dist"), { recursive: true });
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    const target = [root, join(repo, "ports"), join(repo, "ref")].map(dir => join(dir, "node_modules", name)).find(existsSync);
    if (target) link(isolated, name, realpathSync(target));
  }
  put(isolated, { "consumer.ts": [pkg.name, ...Object.keys(subpaths).map(path => pkg.name + "/" + path)]
    .map((spec, i) => `import make${i} from "${spec}"; void make${i};`).join("\n") });
  withProgram([join(isolated, "consumer.ts")], options({ skipLibCheck: false }), consumer => {
    const declarations = [pkg.exports["."], ...Object.keys(subpaths).map(path => pkg.exports["./" + path])];
    for (const entry of declarations) {
      if (!consumer.getSourceFile(join(installed, entry["rx-projection"]))) throw Error("Did not check " + entry["rx-projection"]);
    }
    const issues = diagnostics(consumer).filter(d => !d.fileName || d.fileName.startsWith(isolated + "/"));
    check("published declarations resolve with only direct dependencies and peers", !issues.length,
      formatDiagnostics(issues, { getCanonicalFileName: f => f, getCurrentDirectory: () => isolated, getNewLine: () => "\n" }));
  });
  const diagnose = (file, extra = {}) => withProgram([join(app, file)], options(extra), diagnostics);
  const format = diags => formatDiagnostics(diags, { getCanonicalFileName: f => f, getCurrentDirectory: () => app, getNewLine: () => "\n" });
  const plain = [...diagnose("main.ts"), ...diagnose("wrong.ts")];
  check("plain strict TypeScript: the factory and types check, every named value use is refused", plain.length === 0, format(plain));
  const verbatim = diagnose("verbatim.ts", { verbatimModuleSyntax: true });
  check("under verbatimModuleSyntax the named import itself is refused (TS1485)", verbatim.length === 1 && verbatim[0].code === 1485, format(verbatim));
  const rxView = diagnose("rxview.ts", { customConditions: ["rx-projection"] });
  check("with rx-projection (RX tools) the named values check as the projection", rxView.length === 0, format(rxView));
  const rxViewPlain = diagnose("rxview.ts");
  check("...and without it each is refused (TS1362 only)", rxViewPlain.length === values.length + Object.keys(subpaths).length + 1 && rxViewPlain.every(x => x.code === 1362), format(rxViewPlain));
  for (const conditions of [[], ["--conditions=browser", "--conditions=development"]]) {
    const where = conditions.length ? "browser" : "server";
    const r = spawnSync(process.execPath, [...conditions, "named.mjs"], { cwd: app, encoding: "utf8" });
    check(`the named import fails at run time on the ${where} build`, r.status !== 0 && /does not provide an export named/.test(r.stderr), r.stderr + r.stdout);
    const m = spawnSync(process.execPath, [...conditions, "main.ts"], { cwd: app, encoding: "utf8" });
    check(`the factories run on the ${where} build`, m.status === 0 && /runtime ok/.test(m.stdout), m.stderr + m.stdout);
  }

  // rx-tsc: an .rx module over the named projection checks; a TS host file beside it is refused its named import
  const rxTsc = join(repo, "tooling/rx-language-server/bin/tsc.js");
  if (existsSync(join(repo, "tooling/rx-language-server/node_modules"))) {
    const rx = join(ws, "rx");
    install(rx);
    link(rx, "dep", dep);
    const tsconfig = include => JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] }, include });
    put(rx, { "package.json": JSON.stringify({ name: "rx", private: true, type: "module" }), "tsconfig.json": tsconfig(["*.rx"]), "main.rx": rxModule,
      "host.ts": `import { ${values[0]} } from "${pkg.name}";\nexport const h = ${values[0]};\n` });
    const ok = spawnSync(process.execPath, [rxTsc], { cwd: rx, encoding: "utf8" });
    check("rx-tsc checks an .rx module over the named projection", ok.status === 0, ok.stdout + ok.stderr);
    put(rx, { "tsconfig.json": tsconfig(["*.rx", "*.ts"]) });
    const host = spawnSync(process.execPath, [rxTsc], { cwd: rx, encoding: "utf8" });
    check("rx-tsc refuses a TS host file's named value import (it runs against the factory)", host.status !== 0 && /^host\.ts:2:\d+ - error TS1362: .*split package/m.test(host.stdout) && !/main\.rx/.test(host.stdout), host.stdout + host.stderr);
  } else console.log("- rx-tsc not installed: skipped");

  console.log(`split: ${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}
