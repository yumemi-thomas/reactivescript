// The runtime's source is the reference's (ref/compile/rt-web.ts and rt-server.ts, spec/11 CP-4a), so the package
// runs what the scenarios run: each is transpiled to dist/ as it is (Solid stays external, a peer of the app's), with
// its declarations.
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { build } from "rolldown";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "../ref/compile");
// built beside dist/ and swapped in at the end: `npm pack` (runtime-test in scripts/ci) runs this build while other
// steps read dist/, which an in-place rebuild left missing for the length of a build
const dist = path.join(here, "dist"), next = path.join(here, "dist.next"), old = path.join(here, "dist.old");
rmSync(next, { recursive: true, force: true }); mkdirSync(next);
for (const [from, to] of [["rt-web.ts", "web"], ["rt-server.ts", "server"]]) {
  await build({ input: path.join(src, from), platform: "neutral", tsconfig: false, logLevel: "warn", external: id => !id.startsWith(".") && !path.isAbsolute(id), transform: { target: "es2022" }, output: { file: path.join(next, `${to}.js`), format: "esm", codeSplitting: false, comments: { legal: true, annotation: true, jsdoc: false } } });
}
// declarations, unchecked: the runtime uses Solid internals its types leave out (createErrorBoundary, sharedConfig,
// runInServerComponentScope); Solid's types resolve from this package's node_modules
const tsc = path.join(path.dirname(createRequire(import.meta.url).resolve("tsrs/package.json")), "bin/tsrs");
const config = path.join(here, ".tsconfig.build.json");
writeFileSync(config, JSON.stringify({
  compilerOptions: { declaration: true, emitDeclarationOnly: true, outDir: "dist.next/types", rootDir: src, module: "nodenext", moduleResolution: "nodenext", target: "es2022", skipLibCheck: true, allowImportingTsExtensions: true, noCheck: true, paths: { "*": ["./node_modules/*"] } },
  files: [path.join(src, "rt-web.ts"), path.join(src, "rt-server.ts")],
}));
try { execFileSync(process.execPath, [tsc, "-p", config], { stdio: "inherit", cwd: here }); }
finally { rmSync(config); }
for (const [from, to] of [["rt-web", "web"], ["rt-server", "server"]]) writeFileSync(path.join(next, `${to}.d.ts`), `export * from "./types/${from}.js";\n`);
rmSync(old, { recursive: true, force: true });
try { renameSync(dist, old); } catch (e) { if (e.code !== "ENOENT") throw e; }
renameSync(next, dist);
rmSync(old, { recursive: true, force: true });
