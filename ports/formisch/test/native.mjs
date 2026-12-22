// The native consumer test. test/app.rx imports the port by its package name;
// it is compiled for the DOM and for SSR by the ReactiveScript compiler, the
// SSR build is streamed through @reactivescript/runtime, and the page is then
// mounted twice in Chromium: once from empty markup (client mount) and once
// over the streamed markup (hydration). backend.js holds every save until the
// test settles it.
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
const focused = page => page.evaluate(() => document.activeElement?.id);

async function exercise(page) {
  assert.equal(await page.inputValue("#email"), "ada@example.com");
  assert.equal(await page.inputValue("#tag-0"), "one");
  assert.equal(await text(page, "#state"), "clean valid idle new");
  assert.equal(await page.locator("#email-error").count(), 0);

  // validate: "blur" — typing alone shows nothing; leaving the field validates it.
  await page.fill("#email", "ada");
  await settle(page);
  assert.equal(await page.locator("#email-error").count(), 0);
  assert.equal(await text(page, "#state"), "dirty valid idle new");
  await page.locator("#email").blur();
  await until(page, "#email-error", "not an email");
  await until(page, "#state", "dirty invalid idle new");
  // revalidate: "input" — once shown, the error follows each keystroke.
  await page.fill("#email", "");
  await until(page, "#email-error", "email is required");
  await page.fill("#email", "grace@example.com");
  await settle(page);
  assert.equal(await page.locator("#email-error").count(), 0);
  await until(page, "#state", "dirty valid idle new");

  // A field array: add a row, leave it too short, submit — validation fails and focuses the registered element.
  await page.click("#add");
  await until(page, "#count", "2");
  await page.fill("#tag-1", "x");
  await page.click("#submit");
  await until(page, "#tag-error-1", "tag too short");
  assert.equal(await focused(page), "tag-1");
  assert.deepEqual(await page.evaluate(() => api.requests), []);
  await until(page, "#state", "dirty invalid idle submitted");

  // Remove the row; the next submit validates, then waits on the save.
  await page.click("#remove-1");
  await until(page, "#count", "1");
  assert.equal(await page.locator("#tag-1").count(), 0);
  await page.click("#submit");
  await requested(page, "save:grace@example.com");
  await until(page, "#state", "dirty valid submitting submitted");
  assert.equal(await text(page, "#saved"), "nothing");
  await page.evaluate(() => api.settle("save:grace@example.com"));
  await until(page, "#saved", "grace@example.com one");
  await until(page, "#state", "dirty valid idle submitted");

  // A failed save rejects the submit action's promise; Formisch's handleSubmit shows it as the form's error.
  assert.equal(await page.locator("#form-error").count(), 0);
  await page.click("#submit");
  await requested(page, "save:grace@example.com");
  await page.evaluate(() => api.fail("save:grace@example.com", "offline"));
  await until(page, "#form-error", "offline");
  assert.equal(await text(page, "#saved"), "grace@example.com one");
  await until(page, "#state", "dirty invalid idle submitted");   // a form-level error makes the form invalid

  // Reset returns to the initial input and clears the submitted flag (upstream's reset, keepSubmitted unset).
  await page.click("#reset");
  await settle(page);
  assert.equal(await page.inputValue("#email"), "ada@example.com");
  await until(page, "#state", "clean valid idle new");
  assert.equal(await page.locator("#form-error").count(), 0);
}

const html = await serverHtml();
for (const expected of ['value="ada@example.com"', 'value="one"', "clean valid idle new", "nothing", "novalidate"]) {
  assert.ok(html.replace(/<!--[^>]*-->/g, "").includes(expected), `server markup lacks ${expected}`);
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
      await exercise(page);
      await page.evaluate(() => api.dispose());
      await settle(page);
      assert.equal(await page.locator("main > *").count(), 0);
      assert.deepEqual(await page.evaluate(() => [...new Set(api.diagnostics)]), []);
      assert.deepEqual(problems, []);
      console.log(`✓ native consumer, ${mode}: blur and input validation, field array, focus on submit, save, rejected save as the form's error, reset, disposal`);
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
