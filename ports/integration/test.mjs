// A compiled RX application on installed ports, through real SSR and Chromium hydration (development and production):
// the issue tracker in app/ composes Kobalte (tabs, text fields, buttons) and Solid Primitives (lifecycle) hosts on one
// page, with async data, a route source, forms and mutations. The shared check (ports/hydration-check.mjs) proves the
// markers are adopted and live, nothing is reported, disposal and a remount are clean; the probes below check the
// rendered values, a late write, out-of-order answers, route changes, a form's validation and two mutations.
// A negative control adds one deliberately one-sided reactive allocation (a JS host that makes an effect only in the
// browser) and must be caught: hydrated mounts fail, fresh mounts pass.
// Run: `node ports/integration/test.mjs` (after `npm run build` in ports/solid-primitives and ports/kobalte).
import "../fresh.mjs";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { chromium } from "playwright";
import { install, compileProgram, checkPage } from "../hydration-check.mjs";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const here = fileURLToPath(new URL(".", import.meta.url));
const ports = join(here, "..");
const cache = join(here, ".cache");
rmSync(cache, { recursive: true, force: true });

function project(name, edit) {
  const dir = join(cache, name);
  install(dir, [
    { name: "@rx-ports/solid-primitives", dir: join(ports, "solid-primitives") },
    { name: "@rx-ports/kobalte", dir: join(ports, "kobalte"), nested: true },
  ]);
  cpSync(join(here, "app"), join(dir, "src"), { recursive: true });
  edit?.(join(dir, "src"));
  return dir;
}

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 3000).replaceAll("\n", "\n  ")}`);
};

const text = (page, sel) => page.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
const until = async (page, what, ok, ms = 3000) => {
  for (let t = 0; t < ms; t += 25) { if (await ok()) return ""; await page.waitForTimeout(25); }
  return `${what} (page: ${(await text(page, "#app"))?.slice(0, 300)})`;
};
const items = page => page.evaluate(() => [...document.querySelectorAll("#issues li")].map(li => li.textContent));

async function probes(page, { hydrate, step }) {
  const problems = [];
  const fail = p => { if (p) problems.push(p); };
  if (step === "remount") {
    // the app's sources start again (route "list", filter "open", nothing saved); the in-memory store keeps the new #4
    fail(await until(page, "remount: the list renders again from the sources' defaults", async () =>
      (await items(page)).join("|") === "#1 Login fails on Safari|#3 Export finishes|#4 Fresh bug" && (await text(page, "#saved")) === "saved 0"));
    return problems;
  }
  // first values: the server's data, adopted, and the browser's own state once settled
  if (hydrate) {
    const same = await page.evaluate(() => window.__ul === document.getElementById("issues") && !!window.__ul);
    if (!same) problems.push("the server's <ul id=issues> was not adopted");
  }
  // requests: three independent questions (`issues`, `detail`, `count` over `fetch`). Hydrating starts none (the server
  // serialized every answer; Solid's dependency trace calls the functions with `fetch` and `Promise` mocked, which starts
  // nothing); a fresh mount starts each once.
  const sent = () => page.evaluate(() => ({ requests: globalThis.__requests ?? [], fetches: globalThis.__fetches ?? [] }));
  const first = await sent();
  const want = hydrate ? { requests: [], fetches: [] } : { requests: ["list:open", "issue:1"], fetches: ["count:open"] };
  if (JSON.stringify(first) !== JSON.stringify(want)) problems.push(`requests at the mount: ${JSON.stringify(first)}, expected ${JSON.stringify(want)}`);
  fail(await until(page, "isHydrated/createIsMounted settle", async () => (await text(page, "#hydration")) === "hydrated mounted"));
  const listed = await items(page);
  if (listed.join("|") !== "#1 Login fails on Safari|#3 Export hangs at 99%") problems.push(`first list: ${listed.join("|")}`);
  const countText = await text(page, "#count");
  if (countText !== "2 shown") problems.push(`count: ${countText}`);
  // a late write: the filter changes after hydration — one new request per question that reads it, nothing else
  await page.click("#f-closed");
  fail(await until(page, "late write: closed list", async () => (await items(page)).join("|") === "#2 Typo on pricing page" && (await text(page, "#count")) === "1 shown"));
  const late = await sent();
  const lateWant = { requests: [...want.requests, "list:closed"], fetches: [...want.fetches, "count:closed"] };
  if (JSON.stringify(late) !== JSON.stringify(lateWant)) problems.push(`requests after the late write: ${JSON.stringify(late)}, expected ${JSON.stringify(lateWant)}`);
  // out of order: "open" answers after "all"; the latest request wins, the stale answer never shows
  await page.evaluate(() => { globalThis.__latency = { "list:open": 400, "list:all": 30 }; });
  await page.click("#f-open");
  await page.click("#f-all");
  fail(await until(page, "out of order: all", async () => (await items(page)).length === 3));
  await page.waitForTimeout(550);
  const after = await items(page);
  const filterAttr = await page.evaluate(() => document.getElementById("issues")?.dataset.filter);
  if (after.length !== 3 || filterAttr !== "all") problems.push(`after the slow answer: ${filterAttr} ${after.join("|")}`);
  await page.evaluate(() => { globalThis.__latency = {}; });
  // a route change: open an issue
  await page.click("#open-3");
  fail(await until(page, "route: issue 3", async () => (await text(page, "#title")) === "#3 Export hangs at 99%"));
  const selectedTab = await page.evaluate(() => document.getElementById("tab-issue")?.getAttribute("aria-selected"));
  if (selectedTab !== "true") problems.push(`the Issue tab is not selected (${selectedTab})`);
  // a form's validation: an empty title is refused with the server's message
  await page.click("#save");
  fail(await until(page, "validation message", async () => (await text(page, "#rename-error")) === "a title is required"));
  // a mutation: rename, then the detail and the list are refreshed
  const before = (await sent()).requests.length;
  await page.fill("#rename-input", "Export finishes");
  await page.click("#save");
  fail(await until(page, "rename", async () => (await text(page, "#title")) === "#3 Export finishes" && (await text(page, "#saved")) === "saved 1"));
  // the save, then `refresh issues` and `refresh detail`: each asks again, once
  const refreshed = (await sent()).requests.slice(before);
  if (refreshed.join(",") !== "save:3,list:all,issue:3") problems.push(`requests for the rename: ${refreshed.join(",")}, expected save:3,list:all,issue:3`);
  const invalid = await page.evaluate(() => document.getElementById("rename")?.getAttribute("data-invalid"));
  if (invalid !== null) problems.push(`the field is still invalid after a save (${invalid})`);
  // a second mutation through the New tab
  await page.click("#tab-new");
  fail(await until(page, "route: new", async () => !!(await page.$("#create-input"))));
  await page.fill("#create-input", "Fresh bug");
  await page.click("#create-submit");
  fail(await until(page, "create", async () => (await text(page, "#title")) === "#4 Fresh bug"));
  await page.click("#tab-list");
  await page.click("#f-all");
  fail(await until(page, "the list holds the new and renamed issues", async () => (await items(page)).join("|").includes("#3 Export finishes|#4 Fresh bug")));
  return problems;
}

// count the page's real fetches: Solid swaps in its mock only while it traces, so the mock's calls are not counted
const prelude = `window.__ul = document.getElementById("issues"); { const send = window.fetch; window.fetch = (...a) => { const m = /^data:[^,]*,(.*)$/.exec(String(a[0])); (globalThis.__fetches ??= []).push(m ? "count:" + JSON.parse(decodeURIComponent(m[1])).filter : String(a[0])); return send(...a); }; }`;

const browser = await chromium.launch();
try {
  // the application
  const dir = project("app");
  const compiled = await compileProgram(app, join(dir, "src/main.rx"), dir);
  check("the tracker compiles (dom and ssr)", !compiled.error, compiled.error);
  if (!compiled.error) {
    const { html, problems } = await checkPage({
      browser, createApp, generateHydrationScript, dir, dom: compiled.dom, ssr: compiled.ssr, probes,
      prelude,
    });
    check("server render: the open issues, the server's lifecycle answer", html.includes("Login fails on Safari") && html.includes("Export hangs at 99%")
      && !html.includes("Typo on pricing") && /server.*unmounted/.test(html), html.slice(0, 800));
    // Formerly an open finding: `__calls` showed `list:open,issue:1` while hydrating. Those calls are Solid's dependency
    // trace (the compute runs once with `fetch` and `Promise` mocked and the server's answer is kept), not requests: the
    // probes now count requests and fetches, which must be none while hydrating and one per question on a fresh mount.
    const rest = problems;
    check("hydrated and fresh, development and production: adoption, values, late write, out-of-order answers, routes, form, mutations, disposal, remount", !rest.length, rest.join("\n"));
  }
  // control for the request count: a data layer that captured the native Promise when it loaded is out of reach of
  // Solid's trace mock, so the trace while hydrating starts real requests. The probes must see them (hydrated only).
  const traced = project("trace-control", src => {
    const api = readFileSync(join(src, "api.js"), "utf8");
    writeFileSync(join(src, "api.js"), "const NativePromise = Promise;\n" + api.replace("return new Promise((resolve, reject) => (globalThis.__requests", "return new NativePromise((resolve, reject) => (globalThis.__requests"));
  });
  const tc = await compileProgram(app, join(traced, "src/main.rx"), traced);
  if (!tc.error) {
    const { problems } = await checkPage({ browser, createApp, generateHydrationScript, dir: traced, dom: tc.dom, ssr: tc.ssr, prelude, probes: async (page, o) => o.step === "mount" ? (await probes(page, o)).filter(p => /^requests at the mount/.test(p)) : [] });
    const seen = m => problems.some(p => p.startsWith(m + ", hydrated: requests at the mount: {\"requests\":[\"list:open\",\"issue:1\"]"));
    check("control: requests started while hydrating are counted (both builds), fresh mounts unaffected",
      seen("development") && seen("production") && !problems.some(p => / fresh/.test(p) && /requests/.test(p)), problems.join("\n"));
  } else check("the request control compiles", false, tc.error);
  // the negative control: one one-sided allocation in the app's root component
  const control = project("control", src => {
    writeFileSync(join(src, "host.js"), 'import { createEffect } from "solid-js";\nimport { isServer } from "@solidjs/web";\n// deliberately one-sided: the browser makes an effect the server never makes\nexport function oneSided() { if (!isServer) createEffect(() => 0, () => {}); return 1; }\n');
    writeFileSync(join(src, "host.d.rx"), "export pure fn oneSided(): number instantiates\n");
    const main = readFileSync(join(src, "main.rx"), "utf8");
    writeFileSync(join(src, "main.rx"), main.replace('import { route,', 'import { oneSided } from "./host.js"\nimport { route,').replace("  mounted = createIsMounted()\n", "  mounted = createIsMounted()\n  shifted = oneSided()\n"));
  });
  const shifted = await compileProgram(app, join(control, "src/main.rx"), control);
  check("the control compiles", !shifted.error, shifted.error);
  if (!shifted.error) {
    const { problems } = await checkPage({ browser, createApp, generateHydrationScript, dir: control, dom: shifted.dom, ssr: shifted.ssr });
    const hydrated = problems.filter(p => / hydrated/.test(p)), fresh = problems.filter(p => / fresh/.test(p));
    check("control: the one-sided allocation is caught in both hydrated builds (key shift: markers not adopted, or the mount fails)",
      ["development", "production"].every(m => hydrated.some(p => p.startsWith(m + ", hydrated") && /not adopted|dead|mount threw|key miss|mismatch/i.test(p))), problems.join("\n") || "no problem reported");
    check("control: fresh mounts of the same page pass (the defect is the hydration key shift alone)", !fresh.length, fresh.join("\n"));
  }
  // EF-7b: a declared `() => void` callback, written expression-bodied, forwarded by its host to Solid's onSettled from
  // a handler. Before EF-7b the closure answered the action's promise and the click threw SETTLED_CLEANUP_UNOWNED in
  // development; the closure must now answer nothing, and the action must still run.
  const voids = join(cache, "void");
  install(voids, []);
  writeFileSync(join(voids, "host.js"), 'import { onSettled } from "solid-js";\nexport function afterSettle(callback) { onSettled(callback); }\n');
  writeFileSync(join(voids, "host.d.rx"), "export fn afterSettle(callback: handler () => void): void\n");
  writeFileSync(join(voids, "main.rx"), 'import { afterSettle } from "./host.js"\nsource n := 0\nsource m := 0\naction bump() { m := m + 1 }\nexport default component App() {\n  <button data-check="b" onClick={() => { n := n + 1; afterSettle(() => bump()) }}>{n} {m}</button>\n}\n');
  const v = await compileProgram(app, join(voids, "main.rx"), voids);
  check("void callback: compiles", !v.error, v.error);
  if (!v.error) {
    const { problems } = await checkPage({ browser, createApp, generateHydrationScript, dir: voids, dom: v.dom, ssr: v.ssr,
      probes: async page => { await page.waitForTimeout(50); const t = await text(page, "[data-check=b]"); return t === "1 1" ? [] : [`after the click: "${t}" (the settled action did not run)`]; } });
    check("void callback forwarded to onSettled from a handler: no SETTLED_CLEANUP_UNOWNED, the action runs (both builds, hydrated and fresh)", !problems.length, problems.join("\n"));
  }
  // EF-7c: the same host fed by name — a bound closure and an action — and a register/unregister pair: each name goes
  // as its void twin, one per function, so `unlisten(bump)` removes what `listen(bump)` added. Control: a host declared
  // to take `() => Promise<void>` keeps the action's promise, and forwarding it to onSettled is reported in development.
  const named = join(cache, "void-named");
  install(named, []);
  writeFileSync(join(named, "host.js"), `
import { onSettled } from "solid-js";
export function afterSettle(callback) { onSettled(callback); }
const listeners = globalThis.__listeners = new Set();
export function listen(callback) { listeners.add(callback); }
export function unlisten(callback) { listeners.delete(callback); }
export function keepPromise(callback) { onSettled(callback); }
const results = globalThis.__callbackResults = [];
export function read(cb) { const result = cb(); results.push(result); return result; }
export function drop(cb) { cb(); }
export function pick(spec) { return spec.kind === "read" ? read(spec.cb) : drop(spec.cb); }
export function both(cb) { return read(cb); }
export function tuple(items) { return read(items[0]); }
export function list(items) { items.forEach(drop); }
export const chooseLater = pick;
export function settle(cb) { results.push(cb() === undefined ? "void" : "unexpected"); }
export function hooks() {
  let registered;
  return {
    later: afterSettle,
    options: opts => afterSettle(opts.run),
    listen(fn) { registered = fn; listen(fn); },
    registered() { return registered; },
  };
}
`);
  writeFileSync(join(named, "host.d.rx"), `
export type Listener = handler () => void
export type Hooks = {
  later(callback: Listener): void
  options(opts: { run: Listener }): void
  listen(callback: Listener): void
  registered(): () => void
}
export pure fn hooks(): Hooks
export fn afterSettle(callback: handler () => void): void
export fn listen(callback: handler () => void): void
export fn unlisten(callback: handler () => void): void
export fn keepPromise(callback: handler () => Promise<void>): void
export fn pick(spec: { kind: "discard", cb: () => void } | { kind: "read", cb: () => number }): number | void
export fn read(cb: () => number): number
export fn drop(cb: () => void): void
export fn both(cb: (() => void) & (() => number)): number
export fn settle(cb: () => void): void
export fn tuple(items: [() => number]): number
export fn list(items: Array<() => void>): void
export type Later = handler () => number
export fn chooseLater(opts: { kind: "discard", cb: () => void } | { kind: "read", cb: Later }): number | void
`);
  const namedMain = control => `import { afterSettle, listen, unlisten, keepPromise, hooks, pick, read, drop, both, settle, tuple, list, chooseLater } from "./host.js"
source choose := true
source n := 0
source m := 0
action bump() { m := m + 1 }
export default component App() {
  host = hooks()
  <button data-check="b" onClick={() => {
    n := n + 1
    ${control ? "keepPromise(bump)" : `let later = () => bump()
    afterSettle(later)
    afterSettle(bump)
    host.later(bump)
    host.options({ run: bump })
    let selected = choose ? read : drop
    pick({ kind: "read", cb: () => 41 })
    selected(() => 42)
    both(() => 43)
    settle(() => 44)
    let fromArray = choose ? tuple : list
    fromArray([() => 45])
    chooseLater({ kind: "read", cb: () => 46 })
    listen(bump)
    unlisten(bump)
    host.listen(bump)
    unlisten(host.registered())
    listen(later)`}
  }}>{n} {m}</button>
}
`;
  for (const control of [false, true]) {
    writeFileSync(join(named, "main.rx"), namedMain(control));
    const nv = await compileProgram(app, join(named, "main.rx"), named);
    check(`void callbacks by name${control ? " (control)" : ""}: compiles`, !nv.error, nv.error);
    if (nv.error) continue;
    const { problems } = await checkPage({ browser, createApp, generateHydrationScript, dir: named, dom: nv.dom, ssr: nv.ssr,
      probes: async (page, { step }) => {
        await page.waitForTimeout(50);
        const t = await text(page, "[data-check=b]"), left = await page.evaluate(() => globalThis.__listeners.size);
        if (!control) {
          const results = await page.evaluate(() => globalThis.__callbackResults.slice(-6));
          if (JSON.stringify(results) !== '[41,42,43,"void",45,46]') return [`wrong callback results: ${JSON.stringify(results)}`];
        }
        // each click adds a new `later` closure and removes `bump`'s twin; the host's set outlives a mount
        const want = control ? "1 1" : "1 4", listeners = control ? 0 : step === "remount" ? 2 : 1;
        return t === want && left === listeners ? [] : [`after the click: "${t}", ${left} listeners (expected "${want}", ${listeners})`];
      } });
    if (!control) check("mixed callback contracts preserve results, definite void discards, actions run and unlisten removes the registered callback (both builds, hydrated and fresh)", !problems.length, problems.join("\n"));
    else check("control: an action handed to a `() => Promise<void>` parameter keeps its promise; onSettled reports it in development (hydrated and fresh)",
      ["hydrated", "fresh"].every(h => problems.some(p => p.startsWith("development, " + h) && /SETTLED_CLEANUP_UNOWNED/.test(p))), problems.join("\n") || "nothing reported");
  }
} finally {
  await browser.close();
}
if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log("integration ok");
