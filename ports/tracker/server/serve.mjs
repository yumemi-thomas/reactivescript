// Run the tracker as a person uses it: `node server/serve.mjs [port]` (after `node build.mjs`), then open the printed
// URL and sign in as alice (admin), bob (member of core, viewer of web) or carol (viewer of core). The app is
// installed and compiled as test.mjs does; each page request is rendered by the server runtime with the visitor's
// cookie and streamed, then hydrated by the client build. Two tabs signed in as different users show each other's
// writes live.
import "../../fresh.mjs";
import { cpSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { build } from "esbuild";
import { install, compileProgram } from "../../hydration-check.mjs";
import { startBackend } from "./backend.mjs";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const here = fileURLToPath(new URL("..", import.meta.url));
const ports = join(here, "..");
const dir = join(here, ".cache/serve");
rmSync(dir, { recursive: true, force: true });
install(dir, [
  ...["domain", "ui", "features"].map(n => ({ name: "@tracker/" + n, dir: join(here, "packages", n) })),
  ...["tanstack-solid-router", "tanstack-solid-query", "formisch"].map(n => ({ name: "@rx-ports/" + n, dir: join(ports, n), nested: true })),
  { name: "@rx-ports/solid-primitives", dir: join(ports, "solid-primitives") },
]);
symlinkSync(join(ports, "formisch/node_modules/valibot"), join(dir, "node_modules/valibot"), "dir");
symlinkSync(join(ports, "tanstack-solid-router/node_modules/@tanstack"), join(dir, "node_modules/@tanstack"), "dir");
cpSync(join(here, "app"), join(dir, "src"), { recursive: true });
const compiled = await compileProgram(app, join(dir, "src/app.rx"), dir);
if (compiled.error) { console.error(compiled.error); process.exit(1); }
const client = (await build({
  stdin: { contents: `import { createApp } from "@reactivescript/runtime";\nimport main from ${JSON.stringify(compiled.dom)};\nconst root = document.querySelector("main");\nconst rt = createApp({ root });\nrt.mount(main(rt), true);\n`, resolveDir: dir },
  bundle: true, write: false, format: "iife", platform: "browser", conditions: ["browser", "development"], tsconfig: join(dir, "tsconfig.json"), logLevel: "silent",
})).outputFiles[0].text;
const { default: main } = await import(pathToFileURL(compiled.ssr).href);

const backend = await startBackend({
  port: Number(process.argv[2] ?? 3000),
  page: (req, res, url) => {
    if (url.pathname === "/client.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(client); }
    res.writeHead(200, { "content-type": "text/html" });
    res.write(`<!doctype html><html><head><meta charset="utf-8"><title>Tracker</title>${generateHydrationScript()}</head><body><main>`);
    const rt = createApp({ request: new Request(new URL(req.url, "http://" + req.headers.host), { headers: { cookie: req.headers.cookie ?? "" } }) });
    let first = true;
    rt.stream(main(rt), {
      write: chunk => { res.write(chunk); if (first) { first = false; res.write(`</main><script src="/client.js" defer></script>`); } },
      end: () => res.end("</body></html>"),
    });
  },
});
console.log(`tracker at ${backend.origin}/  (users: alice, bob, carol)`);
