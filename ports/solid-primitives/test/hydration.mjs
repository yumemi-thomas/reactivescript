// Browser-only readings across SSR, hydration and fresh mounts, in Chromium: a real (CDP-emulated) landscape screen,
// an offline network and a 20px root font. The server cannot know any of them, so it renders its defaults (portrait,
// online, no connection details, 16px). While the page hydrates each reading must start from the server's answer
// (anything else is a text the server did not send: a silent mismatch in production and HYDRATION_MISMATCH in
// development), and the browser's actual value must then show without waiting for an event. The deferred reading must
// not take a hydration id the server did not take, or every later key misses and the rest of the page is detached
// (checked by a click on a later button). A fresh mount reads the browser at once. Later events update the page; after
// disposal every listener and observer is gone and nothing is written. Runs against the built package (dist):
// `node test/hydration.mjs`.
import "../../fresh.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { build } from "esbuild";
import { chromium } from "playwright";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const root = fileURLToPath(new URL("..", import.meta.url));
const dir = join(root, ".cache/hydration");
rmSync(dir, { recursive: true, force: true });
const installed = join(dir, "node_modules/@rx-ports/solid-primitives");
mkdirSync(installed, { recursive: true });
for (const file of ["package.json", "dist"]) cpSync(join(root, file), join(installed, file), { recursive: true });
writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
writeFileSync(join(dir, "tsconfig.json"), "{}");

const file = join(dir, "main.rx");
writeFileSync(file, `import { createOrientation, makeOrientation } from "@rx-ports/solid-primitives/orientation"
import { createConnectivitySignal, createNetworkInformation } from "@rx-ports/solid-primitives/connectivity"
import { createRemSize } from "@rx-ports/solid-primitives/styles"

export default component App() {
  source changes := 0
  source clicks := 0
  orientation = createOrientation()
  action turned() { changes := changes + 1 }
  stop = makeOrientation(turned)
  effect (stop) { return () => { $0() } }
  online = createConnectivitySignal()
  network = createNetworkInformation()
  rem = createRemSize()
  <div>
    <p id="orientation">{orientation.type()} {orientation.angle()}</p>
    <p id="changes">{changes}</p>
    <p id="online">{online ? "online" : "offline"}</p>
    <p id="network">{network.online() ? "on" : "off"} {network.rtt() ?? "none"}</p>
    <p id="rem">{rem}</p>
    <button id="click" onClick={() => { clicks := clicks + 1 }}>{clicks}</button>
  </div>
}
`);
for (const target of ["dom", "ssr"]) {
  const out = JSON.parse(app(file, target));
  assert(out.modules, JSON.stringify(out.diagnostics ?? out.error));
  writeFileSync(join(dir, target + ".js"), out.modules[file].code);
}
// Every host that defers a reading past hydration, or returns early on the server, in one page: a host that makes an
// owner on one side only shifts every later key, and the button after them is detached.
const keysFile = join(dir, "keys.rx");
writeFileSync(keysFile, `import { createOrientation } from "@rx-ports/solid-primitives/orientation"
import { createConnectivitySignal, useConnectivitySignal, createNetworkInformation, useNetworkInformation } from "@rx-ports/solid-primitives/connectivity"
import { createRemSize, useRemSize } from "@rx-ports/solid-primitives/styles"
import { createScrollPosition, useWindowScrollPosition } from "@rx-ports/solid-primitives/scroll"
import { createMousePosition, useMousePosition, createPositionToElement } from "@rx-ports/solid-primitives/mouse"
import { createMediaQuery, createPrefersDark, usePrefersDark, createBreakpoints } from "@rx-ports/solid-primitives/media"
import { createPageVisibility, usePageVisibility } from "@rx-ports/solid-primitives/page-utilities"
import { createVibrate, createPulse } from "@rx-ports/solid-primitives/vibrate"

export default component App() {
  a = createOrientation()
  b = createConnectivitySignal()
  c = useConnectivitySignal()
  d = createNetworkInformation()
  e = useNetworkInformation()
  f = createRemSize()
  g = useRemSize()
  h = createScrollPosition()
  i = createScrollPosition(() => undefined)
  j = useWindowScrollPosition()
  k = createMousePosition()
  l = createMousePosition(() => undefined)
  m = useMousePosition()
  o = createPositionToElement(() => undefined, () => { x: 0, y: 0 })
  p = createMediaQuery("(min-width: 10px)")
  q = createPrefersDark()
  r = usePrefersDark()
  s = createBreakpoints({ sm: "100px" })
  t = createPageVisibility()
  u = usePageVisibility()
  v = createVibrate(100)
  w = createPulse(2)
  source n := 0
  <div><p>{f} {g}</p><button id="keys" onClick={() => { n := n + 1 }}>{n}</button></div>
}
`);
const keys = {};
for (const target of ["dom", "ssr"]) {
  const out = JSON.parse(app(keysFile, target));
  assert(out.modules, JSON.stringify(out.diagnostics ?? out.error));
  writeFileSync(join(dir, "keys." + target + ".js"), out.modules[keysFile].code);
}
{
  const { default: main } = await import(pathToFileURL(join(dir, "keys.ssr.js")));
  keys.html = await new Promise(resolve => {
    const rt = createApp();
    let text = "";
    rt.stream(main(rt), { write(chunk) { text += chunk; }, end() { resolve(text); } });
  });
}
const { default: main } = await import(pathToFileURL(join(dir, "ssr.js")));
const html = await new Promise(resolve => {
  const rt = createApp();
  let text = "";
  rt.stream(main(rt), { write(chunk) { text += chunk; }, end() { resolve(text); } });
});
const strip = text => text.replace(/<!--.*?-->/g, "");
const server = { orientation: "portrait-primary 0", online: "online", network: "on none", rem: "16" };
for (const [id, value] of Object.entries(server)) {
  assert.match(strip(html), new RegExp(`id="${id}"[^>]*>${value}<`), "the server renders its default " + id);
}

const entry = `
  import { flush } from "solid-js";
  import { createApp } from "@reactivescript/runtime";
  import main from "./dom.js";
  const root = document.querySelector("main");
  const rt = createApp({ root });
  const button = document.getElementById("click");
  // Each text change the page makes from here on, as [old, new]: a hydrated hole that agreed with the server keeps its
  // node and its text until the deferred reading writes the browser's value.
  window.changed = [];
  new MutationObserver(records => {
    for (const r of records) if (r.type === "characterData") changed.push([r.oldValue, r.target.data]);
  }).observe(root, { characterData: true, characterDataOldValue: true, subtree: true });
  window.dispose = rt.mount(main(rt), root.hasChildNodes());
  window.adopted = !button || button === document.getElementById("click");
  window.first = Object.fromEntries(["orientation", "online", "network", "rem"].map(id => [id, document.getElementById(id).textContent]));
  window.flush = flush;`;
const bundles = {};
for (const dev of [true, false]) {
  for (const [name, contents] of [["main", entry], ["keys", entry.replace('"./dom.js"', '"./keys.dom.js"').replace(/window\.first = .*\n/, "")]]) {
    const out = await build({
      stdin: { contents, resolveDir: dir }, bundle: true, write: false, format: "iife", platform: "browser",
      conditions: dev ? ["browser", "development"] : ["browser"], tsconfig: join(dir, "tsconfig.json"), logLevel: "error",
    });
    bundles[name + (dev ? " development" : " production")] = out.outputFiles[0].text;
  }
}

// Counts what the hosts hold: listeners on the screen's orientation, the window's network events and the connection,
// and ResizeObserver targets.
const counter = () => {
  const live = [];
  const watched = (target, type) => target === screen.orientation || target === navigator.connection ||
    (target === window && ["orientationchange", "online", "offline"].includes(type));
  const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
  EventTarget.prototype.addEventListener = function (type, fn, ...rest) {
    if (watched(this, type)) live.push([this, type, fn]);
    return add.call(this, type, fn, ...rest);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, ...rest) {
    const at = live.findIndex(([target, name, listener]) => target === this && name === type && listener === fn);
    if (at >= 0) live.splice(at, 1);
    return remove.call(this, type, fn, ...rest);
  };
  const observers = new Set();
  const { observe, disconnect } = ResizeObserver.prototype;
  ResizeObserver.prototype.observe = function (...args) { observers.add(this); return observe.apply(this, args); };
  ResizeObserver.prototype.disconnect = function () { observers.delete(this); return disconnect.call(this); };
  window.held = () => live.length + observers.size;
};

const landscape = { width: 800, height: 400, screenOrientation: { type: "landscapePrimary", angle: 90 } };
const portrait = { width: 400, height: 800, screenOrientation: { type: "portraitPrimary", angle: 0 } };
const browserValues = { orientation: "landscape-primary 90", online: "offline", network: "off 0", rem: "20" };
let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 600)}`);
};

const browser = await chromium.launch();
async function open(mode, hydrate, after = "") {
  const context = await browser.newContext();
  const page = await context.newPage();
  const said = [];
  page.on("pageerror", error => said.push("pageerror: " + error.message));
  page.on("console", msg => { if (["error", "warning"].includes(msg.type())) said.push(msg.text()); });
  const cdp = await context.newCDPSession(page);
  const rotate = to => cdp.send("Emulation.setDeviceMetricsOverride", { deviceScaleFactor: 1, mobile: true, ...to });
  await rotate(landscape);
  await context.setOffline(true);
  await page.setContent(generateHydrationScript() + "<style>html { font-size: 20px }</style><main>" + (hydrate ? html : "") + "</main>");
  await page.addScriptTag({ content: `(${counter})()` });
  assert.deepEqual(await page.evaluate(() => [screen.orientation.type, navigator.onLine, getComputedStyle(document.documentElement).fontSize]),
    ["landscape-primary", false, "20px"], "the emulated browser");
  await page.addScriptTag({ content: bundles["main " + mode] + after });
  const texts = () => page.evaluate(() => {
    flush();
    return Object.fromEntries(["orientation", "online", "network", "rem"].map(id => [id, document.getElementById(id).textContent]));
  });
  const text = id => page.evaluate(id => { flush(); return document.getElementById(id).textContent; }, id);
  const until = (id, value) => page.waitForFunction(([id, value]) => {
    flush();
    return document.getElementById(id).textContent === value;
  }, [id, value], { timeout: 2000 }).catch(() => {});
  return { context, page, said, rotate, texts, text, until };
}

try {
  for (const mode of ["development", "production"]) {
    for (const hydrate of [true, false]) {
      const label = `${mode}, ${hydrate ? "hydrated" : "fresh mount"}`;
      const { context, page, said, rotate, texts, text, until } = await open(mode, hydrate);
      const first = await page.evaluate(() => window.first);
      if (!first) throw new Error(label + ": the page did not mount: " + said.join(" | "));
      if (hydrate) {
        // the deferred readings replaced the server's texts in place: the adopted nodes held the server's answers
        const changed = JSON.stringify(await page.evaluate(() => changed));
        for (const value of ["portrait-primary", "16"]) {
          check(`${label}: the adopted text "${value}" was rewritten, not replaced (${changed})`, changed.includes(`["${value}",`), changed);
        }
      } else {
        check(`${label}: first render reads the browser (${JSON.stringify(first)})`,
          JSON.stringify(first) === JSON.stringify(browserValues), JSON.stringify(first));
      }
      check(`${label}: the server's nodes were adopted`, await page.evaluate(() => adopted), "a new button");
      for (const [id, value] of Object.entries(browserValues)) await until(id, value);
      const now = await texts();
      check(`${label}: the browser's values show without an event (${JSON.stringify(now)})`,
        JSON.stringify(now) === JSON.stringify(browserValues), JSON.stringify(now));
      await page.click("#click");
      check(`${label}: a later element is live`, await text("click") === "1", await text("click"));
      check(`${label}: nothing reported (no HYDRATION_MISMATCH, no key miss)`, said.length === 0, said.join(" | "));
      const heldBefore = await page.evaluate(() => held());
      // orientation: create + make; connectivity: online + offline; network: online + offline + the connection's change;
      // rem: one ResizeObserver
      check(`${label}: listeners and observers held (${heldBefore})`, heldBefore === 8, heldBefore);
      await rotate(portrait);
      await context.setOffline(false);
      await page.evaluate(() => { document.documentElement.style.fontSize = "12px"; });
      await until("orientation", "portrait-primary 0");
      await until("online", "online");
      await until("rem", "12");
      const later = await texts();
      check(`${label}: events update the page (${JSON.stringify(later)})`,
        later.orientation === "portrait-primary 0" && later.online === "online" && later.network.startsWith("on ") && later.rem === "12",
        JSON.stringify(later));
      const changes = await text("changes");
      check(`${label}: makeOrientation delivered the rotation once (${changes})`, changes === "1", changes);
      await page.evaluate(() => dispose());
      check(`${label}: disposal releases every listener and observer`, await page.evaluate(() => held()) === 0, await page.evaluate(() => held()));
      await rotate(landscape);
      await context.setOffline(true);
      await page.waitForTimeout(100);
      check(`${label}: nothing after disposal`, said.length === 0, said.join(" | "));
      await context.close();
    }
    {
      const page = await browser.newPage();
      const said = [];
      page.on("pageerror", error => said.push("pageerror: " + error.message));
      page.on("console", msg => { if (["error", "warning"].includes(msg.type())) said.push(msg.text()); });
      await page.setContent(generateHydrationScript() + "<main>" + keys.html + "</main>");
      const button = await page.evaluate(() => { window.button = document.getElementById("keys"); return !!button; });
      await page.addScriptTag({ content: bundles["keys " + mode] });
      await page.click("#keys");
      const live = await page.evaluate(() => { flush(); return document.getElementById("keys") === button && button.textContent; });
      check(`${mode}: twenty-two hosts hydrate with aligned keys; the later button is adopted and live (${live})`, button && live === "1", live);
      check(`${mode}: and nothing reported`, said.length === 0, said.join(" | "));
      await page.close();
    }
    // Disposed in the same task as the hydrating mount, before the page settles: the deferred reads must not run.
    const { context, page, said } = await open(mode, true, ";window.dispose();");
    await page.waitForTimeout(150);
    const left = await page.evaluate(() => held());
    check(`${mode}: disposed before settling, nothing held (${left}) and nothing reported`, left === 0 && said.length === 0, said.join(" | "));
    await context.close();
  }
} finally {
  await browser.close();
}
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("hydration ok");
