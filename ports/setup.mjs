// Run after scripts/setup.sh. Resolve all adapters and the generated runtime
// against ref's exact Solid checkout so they use one ownership graph.
import { cpSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repo = fileURLToPath(new URL("../", import.meta.url));
const modules = path.join(repo, "ports/node_modules");
function link(source, name) {
  const from = realpathSync(path.join(repo, source));
  const to = path.join(modules, name);
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    symlinkSync(from, to, "junction");
  } catch (err) {
    if (err.code !== "EEXIST" || realpathSync(to) !== from) throw err;
  }
}

for (const name of ["tsrs", "esbuild", "playwright", "solid-js", "@solidjs"]) {
  link("ref/node_modules/" + name, name);
}
link("compiler", "@reactivescript/compiler");
for (const name of ["solid-primitives", "ui-sdk", "kobalte"]) {
  link("ports/" + name, "@rx-ports/" + name);
}
// A symlink here would pick up the runtime's private development dependencies.
// The copy is replaced whole, so a file the runtime no longer has does not linger; ports/fresh.mjs checks it by content.
const runtime = path.join(modules, "@reactivescript/runtime");
rmSync(runtime, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });
for (const file of ["package.json", "dist", "rx-lib.d.ts"]) {
  cpSync(path.join(repo, "runtime", file), path.join(runtime, file), { recursive: true });
}
