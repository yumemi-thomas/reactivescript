// B4 reproduction: server and browser render different text into one hole; Solid's development build hydrates without
// a word. Run with ref/'s dependencies installed (Solid at ref/SOLID_NEXT, Playwright Chromium):
//   node --conditions=development eval/results/pre-application-2026-12-12/followup/hydration-text-plain/drive.mjs
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const ref = path.resolve(here, "../../../../../ref");
const req = createRequire(path.join(ref, "package.json"));
const { build } = req("esbuild");
const { chromium } = req("playwright");
// --patched: the proposed upstream change, applied to the bundled copy of @solidjs/web's development build. Where
// `normalize` adopts a hydrating text node for a string (it never compares them), compare and report a difference.
const patched = process.argv.includes("--patched");
const adopt = "if ((t === \"string\" || t === \"number\") && prev && prev.nodeType === 3 && isHydrating(prev)) value[i] = prev;";
// …and where `insertExpression`, while its parent hydrates, keeps the server's nodes for strings in an array.
const keep = `} else if (arr && (typeof n === "string" || typeof n === "number")) {
          return current;`;
const keepChecked = `} else if (arr && (typeof n === "string" || typeof n === "number")) {
          // the hole's nodes, between its markers: its text nodes, in order, are the strings'
          const i = value.indexOf(n), node = Array.isArray(current) ? current.filter(x => x.nodeType === 3)[i] : undefined;
          if (node && node.nodeType === 3 && node.data !== String(n)) { console.warn(\`Hydration text mismatch: the server rendered \${JSON.stringify(node.data)}, the client \${JSON.stringify(String(n))}\`); node.data = String(n); }
          return current;`;
const patch = { name: "patch", setup(b) {
  b.onLoad({ filter: /@solidjs[\\/]web[\\/]dist[\\/]web\.dev\.js$|packages[\\/]web[\\/]dist[\\/]web\.dev\.js$/ }, async a => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(a.path, "utf8");
    if (!text.includes(adopt) || !text.includes(keep)) throw Error("the adoption lines moved: update the patch");
    return { contents: text.replace(keep, keepChecked).replace(adopt, "if ((t === \"string\" || t === \"number\") && prev && prev.nodeType === 3 && isHydrating(prev)) { if (prev.data !== String(item)) { console.warn(`Hydration text mismatch: the server rendered ${JSON.stringify(prev.data)}, the client ${JSON.stringify(String(item))}`); prev.data = String(item); } value[i] = prev; }"), loader: "js" };
  });
} };
const bundle = async (entry, conditions, platform, external) => (await build({ entryPoints: [path.join(here, entry)], bundle: true, write: false, format: "esm", platform, conditions, nodePaths: [path.join(ref, "node_modules")], external, logLevel: "silent", tsconfigRaw: "{}", plugins: patched && platform === "browser" ? [patch] : [] })).outputFiles[0].text;
// the server: render to a string with Solid's server build (development)
// (tsconfigRaw: not solid-next's tsconfig paths, which map solid-js to its source; Solid itself stays external, resolved from ref/ as one copy, under this process's `development` condition)
const server = await bundle("server-entry.js", ["node", "development"], "node", ["@solidjs/*", "solid-js"]);
const tmp = mkdtempSync(path.join(ref, ".hydration-"));
writeFileSync(path.join(tmp, "server.mjs"), server);
const { html } = await import(pathToFileURL(path.join(tmp, "server.mjs")).href).finally(() => rmSync(tmp, { recursive: true, force: true }));
const client = await bundle("client-entry.js", ["browser", "development"], "browser");
const browser = await chromium.launch();
const out = { served: html.body, warnings: [] };
try {
  const page = await browser.newPage();
  page.on("console", m => out.warnings.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", e => out.warnings.push(`pageerror: ${e.message}`));
  await page.setContent(`<!doctype html><html><head>${html.head}</head><body><div id="app">${html.body}</div></body></html>`);
  await page.addScriptTag({ type: "module", content: client });
  await page.waitForFunction(() => window.__hydrated === true, null, { timeout: 5000 }).catch(e => out.warnings.push("timeout: " + e.message.split("\n")[0]));
  out.shown = await page.locator("h1").innerText();
} finally { await browser.close(); }
console.log(JSON.stringify(out, null, 2));
const silent = out.shown.includes("the server") && !out.warnings.some(w => /mismatch|hydrat/i.test(w));
if (patched) console.log(!silent && out.shown.includes("the browser") ? "PATCHED: the mismatch is reported and the client's text is shown" : "PATCH INEFFECTIVE: see the output above");
else console.log(silent ? "REPRODUCED: the page shows the server's text after hydration, and nothing reports the mismatch"
  : "NOT REPRODUCED: see the output above");
