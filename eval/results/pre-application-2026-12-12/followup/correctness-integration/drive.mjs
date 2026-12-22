// SSR + hydration integration run for the 2026-12-13 audit. Compiles app/main.rx for both sides with the real rxc and
// with the compiler package's Node-API binding, links the Solid 2.0.5 install + runtime dist, serves one app per request,
// hydrates in Chromium (PROD=1: production conditions), drives interactions and failure paths, then checks that the
// broken variants are refused by both compile entries.
// Needs: cargo build --release and npm run build in compiler/, node runtime/build.mjs, and the Solid 2.0.5 install that
// `node compiler/test/vite.mjs router` makes. Usage: node drive.mjs; PROD=1 node drive.mjs; CONTROL=1 node drive.mjs (expected to fail)
import { mkdirSync, rmSync, symlinkSync, writeFileSync, cpSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../../..");
const prod = process.env.PROD === "1";
const installed = path.join(repo, "compiler/test/.out/router/node_modules");
const out = path.join(repo, "compiler/test/.out/correctness-integration");
const ws = path.join(out, prod ? "ws-prod" : "ws");
rmSync(ws, { recursive: true, force: true }); mkdirSync(path.join(ws, "client"), { recursive: true });
mkdirSync(path.join(ws, "node_modules/@solidjs"), { recursive: true }); mkdirSync(path.join(ws, "node_modules/@reactivescript/runtime"), { recursive: true });
symlinkSync(path.join(installed, "solid-js"), path.join(ws, "node_modules/solid-js"));
for (const p of ["web", "signals"]) symlinkSync(path.join(installed, "@solidjs", p), path.join(ws, "node_modules/@solidjs", p));
for (const p of ["dist", "package.json"]) cpSync(path.join(repo, "runtime", p), path.join(ws, "node_modules/@reactivescript/runtime", p), { recursive: true });
writeFileSync(path.join(ws, "package.json"), `{ "type": "module" }`);
cpSync(path.join(here, "app/api.js"), path.join(ws, "api.js"));
const rxc = path.join(repo, "compiler/target/release/rxc");
for (const [target, dir, js] of [["ssr", ws, "./"], ["dom", path.join(ws, "client"), "../"]]) {
  const app = JSON.parse(execFileSync(rxc, ["app", path.join(here, "app/main.rx"), "--target", target], { encoding: "utf8", maxBuffer: 1 << 26 }));
  if (!app.modules) { console.error(JSON.stringify(app).slice(0, 2000)); process.exit(1); }
  // CONTROL=1: the lowering before the fix (catchMemo without the equation's memo), to show step 2/3b fail without it
  for (const [p, m] of Object.entries(app.modules)) writeFileSync(path.join(dir, path.basename(p) + ".mjs"), (process.env.CONTROL === "1" ? m.code.replace(/, (i\$\w+)\);/g, (s, i) => m.code.includes(`catchMemo(() => ${i}()`) ? ");" : s) : m.code).replace(/from "(\.\/[^"]+\.rx)"/g, `from "$1.mjs"`).replace(/from "\.\/([^"]+\.js)"/g, `from "${js}$1"`));
}
writeFileSync(path.join(ws, "client/entry.mjs"), `import main from "./main.rx.mjs";\nimport { createApp } from "@reactivescript/runtime";\nconst app = createApp({ root: document.getElementById("app") });\napp.mount(main(app), true);\nwindow.__hydrated = true;\n`);
const { buildSync } = createRequire(path.join(repo, "ref/package.json"))("esbuild");
const client = buildSync({ entryPoints: [path.join(ws, "client/entry.mjs")], bundle: true, write: false, format: "esm", platform: "browser", conditions: prod ? ["browser"] : ["browser", "development"], define: { "process.env.NODE_ENV": prod ? '"production"' : '"development"' }, logLevel: "silent", tsconfigRaw: "{}", nodePaths: [path.join(ws, "node_modules")] }).outputFiles[0].text;
const { createApp, generateHydrationScript } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
const main = (await import(pathToFileURL(path.join(ws, "main.rx.mjs")).href)).default;
await import(pathToFileURL(path.join(ws, "api.js")).href);
const serverApi = globalThis.__api;

const server = createServer((rq, res) => {
  if (rq.url === "/client.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(client); }
  if (rq.url.startsWith("/?down")) serverApi.quoteFails = 1;          // the server's quote fails for this render
  res.writeHead(200, { "content-type": "text/html" });
  res.write(`<!doctype html><html><head>${generateHydrationScript()}</head><body><div id="app">`);
  const app = createApp({ request: new Request("http://localhost" + rq.url) });
  let first = true;
  app.stream(main(app), { write: s => { res.write(s); if (first) { first = false; res.write(`</div><script type="module" src="/client.js"></script>`); } }, end: () => { if (!res.destroyed) res.end("</body></html>"); } });
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await createRequire(path.join(repo, "compiler/package.json"))("playwright").chromium.launch();
const page = await browser.newPage();
const problems = []; page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text().slice(0, 300)); }); page.on("pageerror", e => problems.push(String(e).slice(0, 300)));
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : `\n      ${JSON.stringify(got)}`}`); };
const t = sel => page.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
const state = async () => ({ quote: await t(".quote"), likes: await t(".like"), saved: await t(".saved"), viewed: await t(".viewed"), title: await t(".title"), missing: await t(".missing") });
const wait = ms => page.waitForTimeout(ms);

console.log(prod ? "production client" : "development client");
// 1. the server's quote fails: the caught answer is rendered on the server and hydrated as is
const served = await (await fetch(base + "/?down")).text();
check("server: caught failure and the post are in the served HTML", /quote unavailable/.test(served) && /First post/.test(served), served.slice(0, 600));
await page.goto(base + "/?down"); await page.waitForFunction(() => window.__hydrated, null, { timeout: 10000 }); await wait(400);
let s = await state();
check("hydrated: the server's caught answer kept, no re-ask, no warnings", s.quote === "quote unavailable" && s.title === "First post" && s.likes === "likes: 0" && !problems.length && (await page.evaluate(() => globalThis.__api.quoteN)) === 0, { s, problems, n: await page.evaluate(() => globalThis.__api.quoteN) });
check("effect launched its action after hydration (EF-3a fix form)", s.viewed === "viewed: 100", s);
// 2. refresh the caught equation: re-asks the memo (was INVALID_REFRESH_TARGET → REACTIVITY_HALTED)
await page.click(".again"); await wait(20);
const during = await t(".quote");
await wait(300); s = await state();
check("refresh on a caught equation: a quiet re-ask (S-solid-26), then the new answer", during === "quote unavailable" && s.quote === "quote #1" && !problems.length, { during, s, problems });
// 3. failure path on the client: the re-ask fails, the catch answers, the app keeps reacting
await page.evaluate(() => { globalThis.__api.quoteFails = 1; }); await page.click(".again"); await wait(300);
s = await state();
check("refresh that fails lands on the catch answer", s.quote === "quote unavailable" && !problems.length, { s, problems });
// 3b. an action that declares it affects the caught equation: pending until its work ends (was: never pending)
await page.click(".recheck"); await wait(20);
const held = await t(".quote"); await wait(400);
check("affects on a caught equation: pending while the action runs, then the new answer", held === "quote unavailable (refreshing)" && (await t(".quote")) === "quote #3" && !problems.length, { held, now: await t(".quote"), problems });
// 4. rapid likes: functional writes under holds count every click (AC-1h fix form)
for (let i = 0; i < 3; i++) await page.click(".like", { delay: 0 });
const mid = await t(".like");
await wait(700); s = await state();
check("three quick likes: all counted, all saved", s.likes === "likes: 3" && s.saved === "saved: 3" && (await page.evaluate(() => globalThis.__api.likes)) === 3, { mid, s, server: await page.evaluate(() => globalThis.__api.likes) });
// 5. effect → action, a slow older answer and a fast newer one: the later run wins
await page.evaluate(() => { globalThis.__api.slowView = 2; });
await page.click(".p2"); await wait(10); await page.click(".p1"); await wait(900);
s = await state();
check("effect-launched actions: the later run's answer wins over a slower earlier one", s.viewed === "viewed: 100" && s.title === "First post", { s, views: await page.evaluate(() => globalThis.__api.views) });
// 6. typed boundary for a missing post, and recovery from it
await page.click(".p9"); await wait(400); s = await state();
check("missing post: the typed boundary shows the error", s.missing === "no post 9", s);
check("still reacting after the error", (await page.click(".like"), await wait(300), await t(".like")) === "likes: 4", await state());
check("no console errors or warnings across the run", !problems.length, problems);
await browser.close(); server.close();

// 7. the broken variants are refused by the CLI (rxc app) and by the package binding (compiler/index.js `app`)
const src = readFileSync(path.join(here, "app/main.rx"), "utf8");
const { app: napiApp } = createRequire(path.join(repo, "compiler/package.json"))("./index.js");
const variants = [
  ["LOST_UPDATE", src.replace("likes := v => v + 1", "likes := likes + 1")],
  ["LOST_UPDATE", src.replace(`onClick={() => { like() }}`, `onClick={() => { likes := likes + 10; like() }}`)],
  ["AWAIT_IN_EFFECT", src.replace("effect (postId) { markView($0) }", "effect (postId) { let n = await logView($0) catch (e) => 0; viewed := n }")],
  ["PROMISE_CALLBACK", src.replace("effect (postId) { markView($0) }", "effect (postId) { logView($0).then((n) => { viewed := n }) }")],
];
const bad = path.join(out, "bad"); mkdirSync(bad, { recursive: true }); cpSync(path.join(here, "app/api.js"), path.join(bad, "api.js")); cpSync(path.join(here, "app/api.d.rx"), path.join(bad, "api.d.rx"));
for (const [code, v] of variants) {
  if (v === src) { check(`variant ${code}: replacement applied`, false, "no change"); continue; }
  const f = path.join(bad, "main.rx"); writeFileSync(f, v);
  for (const [entry, run] of [["rxc app", () => JSON.parse(execFileSync(rxc, ["app", f, "--target", "dom"], { encoding: "utf8" }))], ["binding app", () => JSON.parse(napiApp(f, "dom", null, true))]]) {
    const r = run(); const codes = (r.diagnostics ?? []).map(d => d.code);
    check(`${entry} refuses the ${code} variant`, !r.modules && codes.includes(code), codes);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
