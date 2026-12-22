// The native consumer test. test/app.rx imports the port by its package name;
// it is compiled for the DOM and for SSR by the ReactiveScript compiler, the
// SSR build is streamed through @reactivescript/runtime, and the page is then
// mounted twice in Chromium: once from empty markup (client mount) and once
// over the streamed markup (hydration). backend.js holds every request until
// the test settles it, so the test picks the order in which responses land.
//
// Usage: node test/native.mjs   (after the package is built)
// Also runs rx-tsc (tooling/rx-language-server) over test/app.rx.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { build } from "esbuild";
import { chromium } from "playwright";
import { app } from "../../../compiler/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, "app.rx");
const work = resolve(here, "../.work/native");
mkdirSync(work, { recursive: true });

// The consumer's TypeScript view: the port's generics reach the .rx code.
execFileSync(process.execPath, [resolve(here, "../../../tooling/rx-language-server/bin/tsc.js")], { cwd: here, stdio: "inherit" });
console.log("✓ rx-tsc over the native consumer");

function compile(target) {
  const result = JSON.parse(app(entry, target));
  assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result.error, null, 1));
  return result.modules[entry].code;
}

async function bundle(target, contents) {
  const server = target === "ssr";
  const platform = server ? "node" : "browser";
  const code = compile(target);
  const result = await build({
    stdin: { contents, resolveDir: here, sourcefile: `${target}-entry.mjs` },
    bundle: true,
    // Solid is linked from a source checkout whose tsconfig maps "solid-js"
    // to its sources; ignore it so one Solid build is bundled.
    tsconfigRaw: {},
    write: false,
    format: server ? "esm" : "iife",
    platform,
    conditions: [platform, "solid", "development"],
    external: server ? ["solid-js", "@solidjs/*", "@reactivescript/*", "node:*"] : [],
    logLevel: "error",
    plugins: [{
      name: "compiled-app",
      setup(b) {
        b.onResolve({ filter: /^virtual:app$/ }, () => ({ path: "app", namespace: "rx" }));
        b.onLoad({ filter: /.*/, namespace: "rx" }, () => ({ contents: code, resolveDir: here, loader: "js" }));
      },
    }],
  });
  return result.outputFiles[0].text;
}

async function serverHtml() {
  const file = join(work, "ssr.mjs");
  writeFileSync(file, await bundle("ssr", `export { default } from "virtual:app"`));
  const { default: main } = await import(pathToFileURL(file));
  return new Promise((done, fail) => {
    const rt = createApp({ request: new Request("http://localhost/") });
    let body = "";
    try {
      rt.stream(main(rt), { write(chunk) { body += chunk }, end() { done(body) } });
    } catch (error) { fail(error) }
  });
}

const client = await bundle("dom", `
  import { flush, OBSERVE } from "solid-js"
  import { createApp } from "@reactivescript/runtime"
  import main from "virtual:app"
  const api = window.api = {
    requests: [], waiting: {}, diagnostics: [], flush,
    settle(key) {
      const next = api.waiting[key]?.shift()
      if (!next) throw new Error("no request waits on " + key)
      next.resolve()
    },
    fail(key, message) {
      const next = api.waiting[key]?.shift()
      if (!next) throw new Error("no request waits on " + key)
      next.reject(new Error(message))
    },
    observers(queryKey) {
      const query = api.client.getQueryCache().find({ queryKey, exact: true })
      return query ? query.getObserversCount() : -1
    },
  }
  OBSERVE?.diagnostics.subscribe(e => api.diagnostics.push(e.code))
  const root = document.querySelector("main")
  const original = Array.from(root.querySelectorAll("*"))
  const rt = createApp({ root })
  api.dispose = rt.mount(main(rt), root.hasChildNodes())
  flush()
  api.reused = original.every(node => node.isConnected)
`);

const settle = page => page.evaluate(() => new Promise(done => {
  api.flush();
  setTimeout(() => requestAnimationFrame(() => { api.flush(); done() }), 0);
}));
const text = (page, selector) => page.locator(selector).textContent();
const until = (page, selector, expected) => page.waitForFunction(([s, e]) => {
  api.flush();
  return document.querySelector(s)?.textContent === e;
}, [selector, expected]);
const requested = (page, key) => page.waitForFunction(k => api.waiting[k]?.length > 0, key);
async function answer(page, key) {
  await requested(page, key);
  await page.evaluate(k => api.settle(k), key);
  await settle(page);
}

async function exercise(page, hydrate) {
  const initial = ["item:1", "item:2", "name", "page:0", "user:1"];
  if (hydrate) {
    // Hydration answers from the server's values: no request, no fallback.
    assert.deepEqual(await page.evaluate(() => api.requests), [], "hydration refetched");
  } else {
    for (const key of initial) await requested(page, key);
    assert.deepEqual((await page.evaluate(() => api.requests)).sort(), initial);
    assert.equal(await text(page, "#user-wait"), "loading user");
    assert.equal(await text(page, "#wait"), "loading");
    assert.equal(await text(page, "#fetching"), "5");
    for (const key of initial) await answer(page, key);
  }
  await until(page, "#user", "user 1");
  await until(page, "#fetching", "0");
  assert.equal(await text(page, "#name"), "ada");
  assert.equal(await text(page, "#items"), "item 1,item 2");
  assert.equal(await text(page, "#pages"), "0");
  assert.equal(await text(page, "#has-next"), "more");

  // Out-of-order responses: user 3 lands before user 2. The stale answer
  // never replaces the newer one, and the previous user stays on screen
  // while both are in flight.
  await page.click("#next-user");
  await requested(page, "user:2");
  await page.click("#next-user");
  await requested(page, "user:3");
  await settle(page);
  assert.equal(await text(page, "#user"), "user 1");
  assert.equal(await page.locator("#user-wait").count(), 0);
  await page.evaluate(() => api.settle("user:3"));
  await until(page, "#user", "user 3");
  await page.evaluate(() => api.settle("user:2"));
  await settle(page);
  assert.equal(await text(page, "#user"), "user 3");

  // A mutation: pending while in flight, then its onSuccess writes the cache.
  const before = (await page.evaluate(() => api.requests)).length;
  await page.click("#rename");
  await requested(page, "rename:grace");
  await until(page, "#rename-status", "pending");
  await answer(page, "rename:grace");
  await until(page, "#rename-status", "success");
  assert.equal(await page.evaluate(() => window.api.savedName), "grace");
  await until(page, "#name", "grace");
  assert.equal((await page.evaluate(() => api.requests)).length, before + 1, "setQueryData refetched");

  // Infinite query pages.
  await page.click("#next-page");
  await answer(page, "page:1");
  await until(page, "#pages", "0,1");
  await page.click("#next-page");
  await answer(page, "page:2");
  await until(page, "#pages", "0,1,2");
  await until(page, "#has-next", "end");

  // Parallel queries grow by one row; useIsFetching counts the flight.
  await page.click("#more");
  await requested(page, "item:3");
  await until(page, "#fetching", "1");
  await answer(page, "item:3");
  await until(page, "#items", "item 1,item 2,item 3");
  await until(page, "#fetching", "0");

  // Observer cleanup: unmounting the infinite query removes its observer;
  // remounting answers from the cache without a request.
  assert.equal(await page.evaluate(() => api.observers(["pages"])), 1);
  await page.click("#toggle");
  await settle(page);
  assert.equal(await page.locator("#pages").count(), 0);
  assert.equal(await page.evaluate(() => api.observers(["pages"])), 0);
  const count = (await page.evaluate(() => api.requests)).length;
  await page.click("#toggle");
  await until(page, "#pages", "0,1,2");
  assert.equal(await page.evaluate(() => api.observers(["pages"])), 1);
  assert.equal((await page.evaluate(() => api.requests)).length, count);

  // A failed query shows in its own errored region.
  await page.click("#next-user");
  await requested(page, "user:4");
  await page.evaluate(() => api.fail("user:4", "user 4 is gone"));
  await until(page, "#user-error", "user 4 is gone");
  assert.equal(await text(page, "#name"), "grace");
}

const html = await serverHtml();
for (const expected of ["user 1", "ada", "item 1,item 2", ">0<", "more"]) {
  assert.ok(html.includes(expected), `server markup lacks ${expected}`);
}
console.log("✓ streamed SSR of the native consumer");

const browser = await chromium.launch();
try {
  for (const hydrate of [false, true]) {
    const mode = hydrate ? "SSR and hydration" : "client mount";
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const problems = [];
    page.on("pageerror", err => problems.push(err.stack ?? err.message));
    page.on("console", msg => { if (["error", "warning"].includes(msg.type())) problems.push(msg.text()) });
    try {
      const head = hydrate ? generateHydrationScript() : "";
      await page.setContent(`<!doctype html><head>${head}</head><body><main>${hydrate ? html : ""}</main></body>`);
      await page.addScriptTag({ content: client });
      await settle(page);
      assert.equal(await page.evaluate(() => api.reused), true, "hydration replaced server nodes");
      await exercise(page, hydrate);
      // Disposal: the tree empties and no query keeps an observer.
      await page.evaluate(() => api.dispose());
      await settle(page);
      assert.equal(await page.locator("main > *").count(), 0);
      assert.equal(await page.evaluate(() => api.client.getQueryCache().getAll().every(q => q.getObserversCount() === 0)), true);
      assert.deepEqual(await page.evaluate(() => [...new Set(api.diagnostics)]), []);
      assert.deepEqual(problems, []);
      console.log(`✓ native consumer, ${mode}: out-of-order responses, mutation, pages, parallel rows, cleanup, disposal`);
    } catch (error) {
      if (problems.length) console.error(problems.slice(0, 5));
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
