// A reusable SSR + Chromium hydration check for compiled ReactiveScript pages, shared by the port runners
// (solid-primitives' generated sweep, the cross-package integration app) and anything else that installs ports.
//
// A page is a compiled program: a server module and a browser module whose default export is `main(rt)`. Markers are
// elements with a `data-check` attribute: buttons whose text changes when clicked. The check:
//  - renders the page with the server runtime (optionally for a request URL); the render must throw and report nothing;
//  - for development and production builds, hydrates the server HTML in Chromium and also mounts fresh;
//  - while hydrating, every marker the server sent must be adopted (the same node after the mount: a one-sided owner,
//    a client-only effect or onSettled, or a server early return, shifts every later hydration key, so later nodes are
//    re-created or left dead) and live (a click changes its text);
//  - nothing may be reported while mounting (HYDRATION_MISMATCH, key misses, invalid cleanups, STRICT_READ_UNTRACKED,
//    REACTIVITY_HALTED, page errors);
//  - the page's own probes run (values, interactions, late writes, out-of-order async answers);
//  - disposal throws and reports nothing, and leaves no marker behind; a fresh remount into the same root works
//    (markers live, probes' `remount` step), and disposes cleanly again.
// Each problem is a string labelled with its build and mode; an empty list is a pass.
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

/** Copy built packages (each `{ name, dir, nested }`, a folder holding package.json and dist) into `dir/node_modules`,
 *  as a consumer installs them, and make `dir` a module project. `nested` links the package's own node_modules (its
 *  runtime dependencies, which must not include Solid) under it, as npm nests a dependency's dependencies. */
export function install(dir, packages) {
  mkdirSync(dir, { recursive: true });
  for (const { name, dir: from, nested } of packages) {
    const to = join(dir, "node_modules", name);
    mkdirSync(to, { recursive: true });
    for (const file of ["package.json", "dist"]) cpSync(join(from, file), join(to, file), { recursive: true });
    if (nested) symlinkSync(join(from, "node_modules"), join(to, "node_modules"), "dir");
  }
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  writeFileSync(join(dir, "tsconfig.json"), "{}");
}

/** Compile an `.rx` program (`app` from @reactivescript/compiler) for both targets and bundle each into one module,
 *  installed packages left external (they resolve by their export conditions). Answers `{ dom, ssr }` paths, or
 *  `{ error }` with the diagnostics. */
export async function compileProgram(app, entry, out) {
  const paths = {};
  for (const target of ["dom", "ssr"]) {
    const result = JSON.parse(app(entry, target));
    if (!result.modules) return { error: (result.diagnostics ?? []).map(d => `${d.file ?? ""}:${d.line ?? ""} ${d.code} ${d.msg ?? d.message ?? ""}`).join("\n") || JSON.stringify(result.error) };
    const dir = join(out, "compiled-" + target);
    mkdirSync(dir, { recursive: true });
    const names = new Map();
    for (const [source, { code }] of Object.entries(result.modules)) names.set(source, code);
    // keep relative layout: modules import each other as "./x.rx"
    const base = entry.slice(0, entry.lastIndexOf("/") + 1);
    for (const [source, code] of names) {
      const file = join(dir, source.startsWith(base) ? source.slice(base.length) : source.split("/").pop());
      mkdirSync(file.slice(0, file.lastIndexOf("/")), { recursive: true });
      writeFileSync(file, code);
    }
    paths[target] = join(out, target + ".js");
    await build({
      entryPoints: [join(dir, entry.slice(base.length))], outfile: paths[target], bundle: true, format: "esm",
      loader: { ".rx": "js" }, packages: "external", tsconfigRaw: {}, logLevel: "silent", absWorkingDir: out,
      // a program's own JS modules (hosts beside the .rx) are taken from the source folder
      plugins: [{ name: "sources", setup(b) {
        b.onResolve({ filter: /^\.\.?\// }, args => {
          if (args.path.endsWith(".rx") || !args.importer.startsWith(dir + "/")) return undefined;
          const rel = args.importer.slice(dir.length + 1);
          return { path: join(base, rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "", args.path) };
        });
      } }],
    });
  }
  return paths;
}

const said = (page, into, allow = []) => {
  page.on("pageerror", error => into.push("pageerror: " + error.message));
  page.on("console", msg => { if (["error", "warning"].includes(msg.type()) && !allow.some(a => a.test(msg.text()))) into.push(msg.text()); });
};

/** The server render: HTML and anything reported or thrown. `createApp` is the server runtime's. `headers` are the
 *  request's (a session cookie, as the browser would send it). */
export async function serverRender(createApp, ssr, { url, headers, timeout = 5000 } = {}) {
  const { default: main } = await import(pathToFileURL(ssr) + "?" + Math.random());
  const errors = [];
  const error = console.error, warn = console.warn;
  console.error = (...a) => { errors.push(a.map(String).join(" ")); };
  console.warn = (...a) => { errors.push(a.map(String).join(" ")); };
  try {
    const html = await new Promise((resolve, reject) => {
      const rt = createApp(url ? { request: new Request(url, { headers }) } : undefined);
      let text = "";
      try { rt.stream(main(rt), { write(chunk) { text += chunk; }, end() { resolve(text); } }); } catch (e) { reject(e); }
      setTimeout(() => reject(new Error("the stream did not end")), timeout).unref();
    });
    return { html, errors };
  } catch (e) {
    return { html: "", errors: [...errors, String(e && e.message || e)] };
  } finally {
    console.error = error; console.warn = warn;
  }
}

const entry = (js, prelude) => `
  import { flush } from "solid-js";
  import { createApp } from "@reactivescript/runtime";
  import main from ${JSON.stringify(js)};
  ${prelude}
  const root = document.querySelector("main");
  window.flush = flush;
  window.__before = [...document.querySelectorAll("[data-check]")].map(el => [el.getAttribute("data-check"), el]);
  window.__mount = hydrate => { const rt = createApp({ root }); window.dispose = rt.mount(main(rt), hydrate); };
  window.__mount(root.hasChildNodes());
  window.mounted = true;`;

// Every marker: adopted (when hydrating), then live (its text changes on a click).
const markers = () => {
  if (!window.mounted) return ["the mount threw"];
  const problems = [];
  const now = [...document.querySelectorAll("[data-check]")];
  for (const [name, el] of window.__before) {
    const current = document.querySelector(`[data-check="${name}"]`);
    if (current !== el) problems.push(`marker ${name} not adopted (${current ? "re-created" : "gone"})`);
  }
  for (const el of now) {
    const name = el.getAttribute("data-check"), before = el.textContent;
    try { el.click(); flush(); } catch (e) { problems.push(`marker ${name}: the click threw ${e}`); continue; }
    if (el.textContent === before) problems.push(`marker ${name} dead (still "${before}" after a click)`);
  }
  if (!now.length) problems.push("no marker rendered");
  return problems;
};

/**
 * Check one page. `browser` is a launched Chromium (playwright). `probes(page, { mode, hydrate, step })`, optional, is
 * called after the mount (`step: "mount"`) and after the remount (`step: "remount"`) and answers a list of problems.
 * `serve(html)` answers the URL to load (a real HTTP page, so `location` is real); without it the page is set inline.
 * `headers` go with the server render's request (`url`); a browser whose pages should send the same cookie is the
 * caller's to give (`browser.newPage` is all the check calls). `allow` lists patterns of console lines that are not
 * reports (the browser's own "Failed to load resource" line for an error status the probes ask for); keep each one
 * narrow. Answers `{ html, problems }`.
 */
export async function checkPage({ browser, createApp, generateHydrationScript, dom, ssr, dir, url, headers, serve, probes,
  modes = ["development", "production"], settle = 60, prelude = "", conditions = [], allow = [] }) {
  const problems = [];
  const { html, errors } = await serverRender(createApp, ssr, { url, headers });
  if (errors.length || !html) problems.push("server: " + (errors.join(" | ") || "nothing rendered"));
  for (const mode of modes) {
    const out = await build({
      stdin: { contents: entry(dom, prelude), resolveDir: dir }, bundle: true, write: false, format: "iife", platform: "browser",
      conditions: [...conditions, ...(mode === "development" ? ["browser", "development"] : ["browser"])],
      tsconfig: join(dir, "tsconfig.json"), logLevel: "silent",
    });
    const script = out.outputFiles[0].text;
    for (const hydrate of html && !errors.length ? [true, false] : [false]) {
      const label = `${mode}, ${hydrate ? "hydrated" : "fresh"}`;
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      const reports = [];
      said(page, reports, allow);
      const body = generateHydrationScript() + "<main>" + (hydrate ? html : "") + "</main>";
      if (serve) await page.goto(await serve(body, script), { waitUntil: "load" });
      else {
        await page.setContent(body, { waitUntil: "domcontentloaded" });
        await page.addScriptTag({ content: script }).catch(e => reports.push("script: " + e.message));
      }
      await page.waitForTimeout(settle);
      for (const p of await page.evaluate(markers)) problems.push(`${label}: ${p}`);
      if (reports.length) problems.push(`${label}: reported while mounting: ${reports.join(" | ")}`);
      let count = reports.length;
      if (probes) for (const p of await probes(page, { mode, hydrate, step: "mount", reports })) problems.push(`${label}: ${p}`);
      if (reports.length > count) problems.push(`${label}: reported during the probes: ${reports.slice(count).join(" | ")}`);
      count = reports.length;
      const dispose = async what => {
        const thrown = await page.evaluate(() => { if (!window.dispose) return "no dispose"; try { dispose(); flush(); return ""; } catch (e) { return String(e); } });
        await page.waitForTimeout(settle);
        const left = await page.evaluate(() => document.querySelectorAll("main [data-check]").length);
        if (thrown || left) problems.push(`${label}: ${what}: ${thrown}${left ? ` ${left} markers left in the page` : ""}`);
      };
      await dispose("disposal");
      // a fresh remount into the same root, then disposal again
      const remounted = await page.evaluate(() => { try { document.querySelector("main").textContent = ""; window.__before = []; window.__mount(false); return ""; } catch (e) { return String(e); } });
      if (remounted) problems.push(`${label}: remount threw ${remounted}`);
      else {
        await page.waitForTimeout(settle);
        for (const p of await page.evaluate(markers)) problems.push(`${label}, remounted: ${p}`);
        if (probes) for (const p of await probes(page, { mode, hydrate, step: "remount", reports })) problems.push(`${label}, remounted: ${p}`);
        await dispose("disposal after the remount");
      }
      if (reports.length > count) problems.push(`${label}: reported after mounting: ${reports.slice(count).join(" | ")}`);
      await page.close();
    }
  }
  return { html, problems };
}
