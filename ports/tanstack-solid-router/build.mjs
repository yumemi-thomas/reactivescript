// Builds the package.
//
// The RX modules (src/*.rx) are the adapter's hooks and the components that render elements. The rest of
// packages/solid-router/src at the pin is kept as it is, in src/upstream/: the router class and its Solid-backed
// stores, the SSR registry transfer, flight data, observe attribution, the Transitioner, routes and file routes, lazy
// components, link props, blockers, the head-tag computation, the SSR entries, and the components that render
// components they are given (Match, Matches, RouterProvider, CatchBoundary, …: `.rx` has no way to apply a component
// value, spec/09 MO-11c, so a component taken from a route's options is rendered by JavaScript). Each kept file is
// transpiled — types removed by esbuild, then its JSX, which applies only components, compiled by Solid's own compiler
// (`@solidjs/compiler`, universal output: `createComponent` with getters, the same on both builds; a kept file that
// renders an element fails the build) — and its imports of modules this package ports are pointed at the RX module
// through src/rx.js (the runtime's `functions`/`components`, spec/11 CP-4e). A declaration the RX port replaces in a
// file otherwise kept is removed from it (`drop`), and imported from src/rx.js instead.
//
// Declarations of the whole upstream source are emitted beside them (src/upstream/**/*.d.ts) for types.
//   node build.mjs            generate, then build
//   node build.mjs --hosts    generate only
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import { here, pin, source } from "./pin.mjs";

const solid = createRequire(import.meta.url)("@solidjs/compiler");
const top = source();
const upstream = join(top, "packages/solid-router/src");
const out = join(here, "src/upstream");

// upstream modules (without extension) ported whole, and what of the port replaces their exports (relative to src/)
const ported = ["useRouter", "useRouterState", "useMatch", "useParams", "useSearch", "useLoaderData", "useLoaderDeps",
  "useRouteContext", "useLocation", "useCanGoBack", "useNavigate", "ClientOnly", "Asset", "ScriptOnce", "index"];
// declarations removed from files otherwise kept, which the RX port supplies
const drop = { "CatchBoundary.tsx": ["ErrorComponent"], "not-found.tsx": ["DefaultGlobalNotFound"], "link.tsx": ["Link"],
  "Matches.tsx": ["useMatches", "useParentMatches", "useChildMatches"] };
// the names src/rx.js answers (it fails the build to import any other from it)
const bridged = readFileSync(join(here, "src/rx.js"), "utf8").match(/^export const (\w+)/gm).map(l => l.slice(13));

const files = dir => readdirSync(dir).flatMap(name => statSync(join(dir, name)).isDirectory() ? files(join(dir, name)).map(f => join(name, f)) : [name]);
const kept = files(upstream).filter(f => /\.tsx?$/.test(f) && !ported.includes(f.replace(/\.tsx?$/, "")));
const keptStems = new Set(kept.map(f => f.replace(/\.tsx?$/, "")));

// a top-level declaration, `export function Name(…) {…}`, `function Name`, or `export const Name = …;` ending at column 0
function remove(code, name, file) {
  const start = code.search(new RegExp(`^(export )?(function ${name}\\b|const ${name}\\b)`, "m"));
  assert.ok(start >= 0, `${file}: no declaration ${name} to drop`);
  const rest = code.slice(start);
  const end = rest.search(/^(};?)\n/m);
  assert.ok(end > 0, `${file}: ${name} has no end at column 0`);
  return code.slice(0, start) + code.slice(start + end + rest.slice(end).indexOf("\n") + 1);
}

rmSync(out, { recursive: true, force: true });
const banner = file => `// packages/solid-router/src/${file} of TanStack Router at ${pin} (@tanstack/solid-router 2.0.0-rc.12): types removed\n// and JSX compiled by build.mjs. Do not edit.\n`;
for (const file of kept) {
  let code = transformSync(readFileSync(join(upstream, file), "utf8"), { loader: file.endsWith(".tsx") ? "tsx" : "ts", format: "esm", target: "es2022", jsx: "preserve" }).code;
  const dropped = drop[file] ?? [];
  for (const name of dropped) code = remove(code, name, file);
  if (file.endsWith(".tsx")) {
    const result = solid.transform(code, { filename: file.replace(/\.tsx$/, ".jsx"), generate: "universal", moduleName: "@solidjs/web", hydratable: false, dev: false, sourceNames: false });
    code = typeof result === "string" ? result : result.code;
    // an element needs a renderer: universal output calls the module's createElement, insert, … for it
    if (/\b_\$(createElement|insert|insertNode|setProp|spread|createTextNode|effect)\b/.test(code)) throw new Error(`${file} renders an element: port it to RX`);
  }
  if (dropped.length) code = `import { ${dropped.join(", ")} } from "${relative(dirname(join(out, file)), join(here, "src/rx.js")).replace(/^(?!\.)/, "./")}";\n` + code;
  const self = dirname(join(out, file));
  code = code.replace(/(from\s*["'])(\.{1,2}\/[^"']+)(["'])/g, (_, a, spec, b) => {
    if (spec.endsWith("rx.js")) return a + spec + b;
    const name = relative(upstream, join(dirname(join(upstream, file)), spec));
    if (ported.includes(name)) return a + relative(self, join(here, "src/rx.js")).replace(/^(?!\.)/, "./") + b;
    if (keptStems.has(name)) return a + spec + ".js" + b;
    throw new Error(`${file} imports ${spec}, which build.mjs neither keeps nor ports`);
  });
  for (const [, names, spec] of code.matchAll(/^import \{([^}]*)\} from "([^"]*rx\.js)";/gm)) {
    for (const n of names.split(",").map(s => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
      if (!bridged.includes(n)) throw new Error(`${file} imports ${n} from ${spec}, which src/rx.js does not answer`);
    }
  }
  mkdirSync(self, { recursive: true });
  writeFileSync(join(out, file.replace(/\.tsx?$/, ".js")), banner(file) + code);
}

// declarations of the whole upstream source, for types
const tsc = join(here, "../../ref/node_modules/tsrs/bin/tsrs");
const config = join(top, "packages/solid-router/tsconfig.decl.json");
writeFileSync(config, JSON.stringify({
  extends: "./tsconfig.json",
  compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: out, rootDir: "./src", isolatedDeclarations: false, typeRoots: [join(here, "../../ref/node_modules/@types")] },
  include: ["src"],
}, null, 2));
const decl = spawnSync(process.execPath, [tsc, "-p", config, "--pretty", "false"], { cwd: dirname(config), encoding: "utf8" });
if (decl.status !== 0) { console.error(decl.stdout + decl.stderr); throw new Error("upstream declarations"); }

// index.rx re-exports upstream index.tsx's type exports as upstream writes them: the same names from the same modules
// (a kept module's at its build output, ./upstream/<file>.js), so an upstream change to the list fails the build
const typeExports = (code, at) => new Set([...code.matchAll(/^export type \{([^}]*)\}\s*from\s*["']([^"']+)["']/gm)]
  .flatMap(([, names, spec]) => names.split(",").map(n => n.replace(/\/\/.*$/gm, "").trim()).filter(Boolean).map(n => `${at(spec)} ${n}`)));
const upstreamTypes = typeExports(readFileSync(join(upstream, "index.tsx"), "utf8"), spec => spec.startsWith(".") ? `./upstream/${spec.slice(2)}.js` : spec);
const portTypes = typeExports(readFileSync(join(here, "src/index.rx"), "utf8"), spec => spec);
assert.deepEqual([...portTypes].filter(t => !upstreamTypes.has(t)), [], "src/index.rx re-exports types upstream index.tsx does not");
assert.deepEqual([...upstreamTypes].filter(t => !portTypes.has(t)), [], "src/index.rx is missing type exports of upstream index.tsx");

if (!process.argv.includes("--hosts")) execFileSync(process.execPath, [join(here, "../../compiler/build-lib.mjs")], { cwd: here, stdio: "inherit" });
