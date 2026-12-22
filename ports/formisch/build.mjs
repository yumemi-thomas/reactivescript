// Builds the package. The framework-independent core (packages/core, with its
// Solid 2 signal layer) and the methods (packages/methods) are kept as they are
// at the pin: bundled from source into src/internals.js and src/methods.js as
// upstream's tsdown does (a relative `x.ts` resolves to `x.solid-2.ts` where one
// exists, `solid-js-2` is `solid-js`, the methods import the core), then the
// RX adapter is compiled with them (compiler/build-lib.mjs).
//   node build.mjs            core, methods, then the package
//   node build.mjs --hosts    core and methods only
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { here, pin, published, source } from "./pin.mjs";

const top = source();
const framework = {
  name: "formisch-solid-2",
  setup(b) {
    b.onResolve({ filter: /^solid-js-2$/ }, () => ({ path: "solid-js", external: true }));
    b.onResolve({ filter: /^\.{1,2}\/.*\.ts$/ }, args => {
      const path = join(args.resolveDir, args.path);
      const variant = path.replace(/\.ts$/, ".solid-2.ts");
      return { path: existsSync(variant) ? variant : path };
    });
  },
};
const banner = which => `// ${which} of Formisch at ${pin} (open-circle/formisch), Solid 2 build, bundled from source by build.mjs. Do not edit.`;
await build({
  entryPoints: [join(top, "packages/core/src/index.ts")], outfile: join(here, "src/internals.js"),
  bundle: true, format: "esm", platform: "neutral", target: "es2022", plugins: [framework], external: ["valibot"],
  banner: { js: banner("packages/core") }, logLevel: "warning",
});
await build({
  entryPoints: [join(top, "packages/methods/src/index.ts")], outfile: join(here, "src/methods.js"),
  bundle: true, format: "esm", platform: "neutral", target: "es2022", external: ["valibot", "solid-js"],
  plugins: [{ name: "core", setup(b) { b.onResolve({ filter: /^@formisch\/core$/ }, () => ({ path: "./internals.js", external: true })); } }],
  banner: { js: banner("packages/methods") }, logLevel: "warning",
});
// Their declarations: the published package's, as tsdown emitted them from the same sources (pin.mjs). The methods are
// the first region of dist/v2/index.d.ts, before the adapter's own types.
const npm = published();
writeFileSync(join(here, "src/internals.d.ts"), `// packages/core's declarations for Solid 2, from @formisch/solid 1.3.0's dist/v2/internals.d.ts. Do not edit.\n${readFileSync(join(npm, "dist/v2/internals.d.ts"), "utf8")}`);
{
  const lines = readFileSync(join(npm, "dist/v2/index.d.ts"), "utf8").split("\n");
  const start = lines.indexOf("//#region ../../packages/methods/dist/index.solid-2.d.ts");
  let depth = 0, end = -1;
  for (let i = start; i < lines.length; i++) { if (lines[i].startsWith("//#region")) depth++; else if (lines[i].startsWith("//#endregion") && --depth === 0) { end = i; break; } }
  if (start < 0 || end < 0) throw new Error("dist/v2/index.d.ts: the methods' region moved");
  const body = lines.slice(start, end + 1);
  const names = [...new Set(body.flatMap(l => { const m = /^(?:declare function|interface|type) ([A-Za-z_$][\w$]*)/.exec(l); return m ? [m[1]] : []; }))];
  writeFileSync(join(here, "src/methods.d.ts"), [`// packages/methods' declarations for Solid 2, from @formisch/solid 1.3.0's dist/v2/index.d.ts (its first region). Do not edit.`, lines[0], 'import * as v from "valibot";', ...body, `export { ${names.join(", ")} };`, ""].join("\n"));
}
// The methods' exported types: methods.d.ts's export list less its functions.
const methodTypes = (() => {
  const text = readFileSync(join(here, "src/methods.d.ts"), "utf8");
  const list = text.match(/^export \{([^}]*)\}/m)[1].split(",").map(n => n.trim()).filter(Boolean);
  const fns = new Set([...text.matchAll(/^declare function (\w+)/gm)].map(m => m[1]));
  // ResetBaseConfig is internal to the methods' declarations: the published `./v2` entry does not export it
  return list.filter(n => !fns.has(n) && n !== "ResetBaseConfig");
})();
// The adapter's types, as its source writes them (types/*.ts, and the props and config interfaces beside the
// components and primitives): text only, the module specifiers pointed at this package's files.
{
  const adapter = join(top, "frameworks/solid-2/src");
  const blocks = [];
  const take = (file, all) => {
    const text = readFileSync(join(adapter, file), "utf8");
    if (all) { blocks.push(text.replace(/^import[\s\S]*?;\n/gm, "")); return; }
    for (const m of text.matchAll(/^\/\*\*[\s\S]*?\*\/\nexport (?:interface|type) [\s\S]*?^}[^\n]*$/gm)) blocks.push(m[0]);
  };
  for (const f of ["types/utils.ts", "types/form.ts", "types/field.ts"]) take(f, true);
  for (const f of ["components/Form/Form.tsx", "components/Field/Field.tsx", "components/FieldArray/FieldArray.tsx", "primitives/useField/useField.ts", "primitives/useFieldArray/useFieldArray.ts"]) take(f, false);
  writeFileSync(join(here, "src/types.d.ts"), [
    `// The Solid 2 adapter's types at ${pin} (frameworks/solid-2/src: types/*.ts and the props and config interfaces), as`,
    "// written there; generated by build.mjs. Do not edit.",
    'import type { BaseFormStore, FieldElement, FormSchema, PartialValues, PathValue, RequiredPath, SubmitEventHandler, ValidArrayPath, ValidPath } from "./internals.js";',
    'import type { JSX } from "@solidjs/web";',
    "// index.tsx: the core's types the adapter re-exports",
    'export type { DeepPartial, FieldElement, FormConfig, PartialValues, PathValue, RequiredPath, FormSchema, Schema, SubmitEventHandler, SubmitHandler, ValidArrayPath, ValidationMode, ValidPath } from "./internals.js";',
    "// index.tsx: `export * from '@formisch/methods/solid-2'` — the methods' config types",
    `export type { ${methodTypes.join(", ")} } from "./methods.js";`,
    'import type * as v from "valibot";',
    ...blocks, ""].join("\n"));
}
if (!process.argv.includes("--hosts")) execFileSync(process.execPath, [join(here, "../../compiler/build-lib.mjs")], { cwd: here, stdio: "inherit" });
