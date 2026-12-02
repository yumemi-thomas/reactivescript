// The runtime's source is the reference's (ref/compile/rt-web.ts and rt-server.ts, spec/11 CP-4a), so the package
// runs what the scenarios run: each is transpiled to dist/ as it is (Solid stays external, a peer of the app's), with
// its declarations.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
// Solid's `DEV` (undefined in its production build) is what every development-only part of the runtime is behind: the
// words' checks (09 MO-15a FALSE_WORD's __rt.word, MO-15d's re-ask audit), the lending guard (MO-10i), EFFECT_LOOP's
// values (02 C-3c), the keys and hot replacement (14 DEV). The browser build is made twice: web.dev.js reads `DEV` from
// Solid as it runs (the `development` condition, where Solid's is solid.dev.js), and web.js, for every other condition
// (Solid's solid.js and solid.observe.js, where `DEV` is undefined), with `DEV` written as undefined, so what is behind
// it is not in the file at all and a production bundle does not ship it. Behaviour is the same: against Solid's
// production build `DEV` is undefined either way. The server build reads `DEV` as it runs.
const noDev = { name: "rx-no-dev", transform(code, id) {
  if (!id.startsWith(src + path.sep) || !/\bDEV\b/.test(code)) return null;
  let found = false;
  const out = code.replace(/import\s*\{([^}]*)\}\s*from\s*"solid-js";/g, (m, names) => {
    const list = names.split(",").map(s => s.trim()).filter(Boolean);
    if (!list.includes("DEV")) return m;
    found = true; const rest = list.filter(n => n !== "DEV");
    return `${rest.length ? `import { ${rest.join(", ")} } from "solid-js"; ` : ""}const DEV = undefined;`;
  });
  return found ? { code: out } : null;
} };
for (const [from, to, prod] of [["rt-web.ts", "web", true], ["rt-web.ts", "web.dev", false], ["rt-server.ts", "server", false]]) {
  await build({ input: path.join(src, from), platform: "neutral", tsconfig: false, logLevel: "warn", external: id => !id.startsWith(".") && !path.isAbsolute(id), transform: { target: "es2022" }, plugins: prod ? [noDev] : [], output: { file: path.join(next, `${to}.js`), format: "esm", codeSplitting: false, minify: prod ? "dce-only" : false, comments: { legal: true, annotation: true, jsdoc: false } } });
}
// nothing development-only is left in web.js: the words' messages are the test (an error code only a development
// build says)
const prodText = readFileSync(path.join(next, "web.js"), "utf8");
for (const s of ["FALSE_WORD", "MO-15d", "changed what it was given", "hot update failed"]) if (prodText.includes(s)) throw new Error(`runtime/dist/web.js (production) still holds "${s}": a development-only part is not behind Solid's DEV`);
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
