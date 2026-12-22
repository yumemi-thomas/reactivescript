// Offline consumer check. Only the generated package can be resolved here.
import "../fresh.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { buildSync } from "esbuild";
import { chromium } from "playwright";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const run = (...args) => execFileSync(process.execPath, args, { stdio: "inherit" });
run("../../compiler/build-lib.mjs");
// Sorting and splicing copies must leave the imported arguments immutable.
const immutable = readFileSync("dist/utils/immutable.d.rx", "utf8");
assert.match(immutable, /rx-signature=15\b/);
assert.doesNotMatch(immutable, / mutates\(/);
run("--conditions=browser", "test/transitions.mjs");
run("--conditions=browser", "test/scoped-resources.mjs");
run("--conditions=browser", "test/upload-lifetime.mjs");
run("--conditions=browser", "test/floating-lifetime.mjs");
run("--conditions=browser", "test/async-lifetime.mjs");
run("--conditions=browser", "test/mediastream-lifetime.mjs");
run("--conditions=browser", "test/favicon-autoplay.mjs");
run("test/hydration.mjs");
run("test/hydration-sweep.mjs");
run("test/sse-hydration.mjs");

const dir = join(process.cwd(), ".cache/smoke");
rmSync(dir, { recursive: true, force: true });
const installed = join(dir, "node_modules/@rx-ports/solid-primitives");
mkdirSync(installed, { recursive: true });
for (const file of ["package.json", "dist"]) cpSync(file, join(installed, file), { recursive: true });
writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
// Resolve every installed entry using both sets of package conditions, including
// the relay and worker subpaths that the DOM demo never imports.
const imports = Object.keys(manifest.exports).map((subpath, i) =>
  `export { default as port${i} } from "${manifest.name}${subpath.slice(1)}";`);
for (const platform of ["node", "browser"]) {
  const bundle = buildSync({
    stdin: { contents: imports.join("\n"), resolveDir: dir },
    platform, format: "esm", target: "esnext", tsconfigRaw: {},
    bundle: true, write: false, metafile: true, logOverride: { "ignored-bare-import": "silent" },
  });
  assert.equal(Object.values(bundle.metafile.outputs)[0].exports.length, imports.length);
  assert(!Object.keys(bundle.metafile.inputs).some(input => input.includes("@solid-primitives/")));
}
const typeImports = Object.keys(manifest.exports).map((subpath, i) =>
  `import type * as Port${i} from "${manifest.name}${subpath.slice(1)}";`);
writeFileSync(join(dir, "types.ts"), typeImports.join("\n") + "\n" + readFileSync("test/types.ts", "utf8"));
run("../node_modules/tsrs/bin/tsrs", "--ignoreConfig", "--noEmit", "--module", "ESNext", "--target", "ESNext",
  "--moduleResolution", "Bundler", "--strict", "--skipLibCheck", "false", join(dir, "types.ts"));
writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
  compilerOptions: {
    jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false,
    target: "ESNext", module: "ESNext", moduleResolution: "Bundler", types: [], skipLibCheck: true, noEmit: true,
  },
  include: ["main.rx", "jobs.rx"],
}));

const file = join(dir, "main.rx");
const source = readFileSync("test/demo.rx", "utf8");
writeFileSync(file, source);
for (const target of ["dom", "ssr"]) {
  const out = JSON.parse(app(file, target));
  assert(out.modules, JSON.stringify(out.diagnostics ?? out.error));
  writeFileSync(join(dir, target + ".js"), out.modules[file].code);
}

function rejects(text, code) {
  const bad = join(dir, "bad.rx");
  writeFileSync(bad, text);
  const errors = JSON.parse(app(bad, "dom")).diagnostics ?? [];
  assert(errors.some(d => d.code === code), "Expected " + code + ", got " + JSON.stringify(errors));
}
rejects(source.replace("  timer =", "  invalid = add()\n  timer ="), "ACTION_CALLED_IN_OWNED_SCOPE");
rejects(source.replace("sum(...[() => cycle[0], () => cycle[1]])", "sum(...cycle)"), "SNAPSHOT_ARGUMENT");
rejects(source.replace("{answer}", "{shared()}"), "INSTANTIATION_NOT_BOUND");
rejects(source.replace("pooled(12)", "pooled(hits)"), "SNAPSHOT_ARGUMENT");
for (const call of ['scores.set("level", 1)', 'recent.emit(1)', 'idle.start()', 'promiseTimeout(1)', 'displayMode.enter()', 'displayMode.exit()', 'backlog.add(3)', 'backlog.remove()', 'address.reset()']) {
  rejects(source.replace("  action score()", "  invalid = " + call + "\n  action score()"), "IO_IN_REACTIVE");
}
// Reading the root font is a browser question: the server answers its fallback. A view that rendered it would show the
// server's size and, while hydrating, the browser's (10 SV-7c); `getRemSize` is io, `createRemSize` is the reading.
rejects('import { getRemSize } from "@rx-ports/solid-primitives/styles"\nexport default component App() {\n  x = getRemSize()\n  <p>{x}</p>\n}', "IO_IN_REACTIVE");
rejects('import { isVibrationSupported } from "@rx-ports/solid-primitives/vibrate"\nexport default component App() {\n  x = isVibrationSupported()\n  <p>{x}</p>\n}', "IO_IN_REACTIVE");
// Synchronous SSR-capable setters still carry IO through an installed package.
for (const [port, factory, call] of [
  ["list-state", "createListState", 'createListState({ items: [1, 2] })\ninvalid = api.setActive(2)'],
  ["queue", "createTaskQueue", 'createTaskQueue<number>()\ninvalid = api.enqueue(() => 3)'],
  ["url", "useSharedLocationState", 'useSharedLocationState()\ninvalid = api[1].push("hash", "next")'],
  ["url", "createURLRecord", 'createURLRecord("https://example.org/")\ninvalid = api[1]("hash", "next")'],
  ["floating", "createFloating", 'createFloating({ floating: null, reference: null })\ninvalid = api.update()'],
  ["filesystem", "makeVirtualFileSystem", 'makeVirtualFileSystem()\ninvalid = api.writeFile("a", "b")'],
  ["video", "createVideoPlayer", 'createVideoPlayer("file.mp4")\ninvalid = api.setLoop(true)'],
  ["sse", "createSSE", 'createSSE("/events")\ninvalid = api.reconnect()'],
  ["analytics", "useAnalytics", 'useAnalytics()\ninvalid = api.track("opened")'],
  ["analytics", "createAnalytics", 'createAnalytics([])\ninvalid = api.page()'],
  ["animation", "makeSequence", 'makeSequence([])\ninvalid = api.play()'],
]) {
  rejects(`import { ${factory} } from "@rx-ports/solid-primitives/${port}"\napi = ${call}`, "IO_IN_REACTIVE");
}
const jobs = [
  'import { debounce } from "@rx-ports/solid-primitives/scheduled"',
  'import { createWritableMemo } from "@rx-ports/solid-primitives/memo"',
  'import { createEventDispatcher } from "@rx-ports/solid-primitives/event-dispatcher"',
  "action work() { log(1) }",
  "pair = createWritableMemo(() => 1)",
  "fire = debounce(work, 10)",
  "dispatch = createEventDispatcher({ onDone: work })",
  'action send() { fire.clear() fire() pair[1](2) dispatch("done") }',
  "export default component App() { <button onClick={send}>{pair[0]()}</button> }",
].join("\n");
const jobsFile = join(dir, "jobs.rx");
writeFileSync(jobsFile, jobs);
for (const target of ["dom", "ssr"]) {
  const result = JSON.parse(app(jobsFile, target));
  assert(result.modules, JSON.stringify(result.diagnostics ?? result.error));
}
for (const call of ["fire()", "fire.clear()", "pair[1](2)", 'dispatch("done")']) {
  rejects(jobs + "\ninvalid = " + call, "IO_IN_REACTIVE");
}
const controls = [
  'import { makeAutoUpdate } from "@rx-ports/solid-primitives/floating"',
  "component Floating(props: { anchor: HTMLElement; panel: HTMLElement }) {",
  "  source revision := 0",
  "  action update() { revision := n => n + 1 }",
  "  stop = makeAutoUpdate(peek(props.anchor), peek(props.panel), update)",
  "  <button onClick={stop}>{revision}</button>",
  "}",
  'import { createControllableBooleanSignal } from "@rx-ports/solid-primitives/controlled-signal"',
  "action changed(next: boolean) {}",
  "pair = createControllableBooleanSignal({ onChange: changed })",
  'import { makePausableTimer, createPausableTimer } from "@rx-ports/solid-primitives/timer"',
  'import { makeShortcutRegistry } from "@rx-ports/solid-primitives/keyboard"',
  "action save() {}",
  "first = makePausableTimer(save, 100)",
  "second = createPausableTimer(save, 100)",
  "third = makeShortcutRegistry()",
  "left = first.remaining()",
  "running = second.isActive()",
  "action command() { first.start() second.stop() third.clear() }",
  "export default component App() { <button onClick={command}>{running ? left : 0}</button> }",
].join("\n");
const check = join(dir, "controls.rx");
writeFileSync(check, controls);
for (const target of ["dom", "ssr"]) {
  const result = JSON.parse(app(check, target));
  assert(result.modules, JSON.stringify(result.diagnostics ?? result.error));
}
// Only the setter calls onChange. The two value readers still run in reactive scope.
for (const field of ["value", "defaultValue"]) {
  rejects(controls.replace("onChange: changed", field + ": changed"), "ACTION_CALLED_IN_OWNED_SCOPE");
}
for (const call of ["first.start()", "second.stop()", "third.clear()"]) {
  rejects(controls + "\ninvalid = " + call, "IO_IN_REACTIVE");
}
for (const call of ['store.setItem("volume", "3")', 'level.set(7)']) {
  rejects(source.replace("  pager =", "  invalid = " + call + "\n  pager ="), "IO_IN_REACTIVE");
}

// The relay packages are exported separately, with different calling conventions.
for (const [path, factory, name] of [
  ["analytics/relay", "createServerPlugin", "server"],
  ["analytics/relay/solidstart", "createSolidStartRelayPlugin", "solidstart"],
  ["analytics/relay/tanstack", "createTanStackRelayPlugin", "tanstack"],
]) {
  const { default: initialize } = await import(pathToFileURL(join(installed, "dist/server/" + path + ".js")));
  const received = [];
  const plugin = initialize(createApp())[factory](async value => { received.push(value); }, { events: ["track"] });
  assert.equal(plugin.name, name);
  assert.equal(plugin.page, undefined);
  assert.equal(plugin.identify, undefined);
  const payload = { type: "track", event: "open", meta: { rid: "42", ts: 0 }, properties: {} };
  await plugin.track({ payload });
  assert.deepEqual(received, [name === "tanstack" ? { data: payload } : payload]);
}

// An adapter without rename must finish each child before dropping the parent.
// A failed write must leave the original file and directory in place.
{
  const { default: initialize } = await import(pathToFileURL(join(installed, "dist/server/filesystem.js")));
  const fs = initialize(createApp());
  assert.equal(fs.limitPath("/base")("dir/../file"), "/base/file");
  assert.throws(() => fs.limitPath("/base")("../file"), /below base path/);
  for (const fail of [false, true]) {
    const operations = [];
    const adapter = {
      async: true,
      async getType(path) { return path === "src" ? "dir" : path === "src/a" ? "file" : null; },
      async readdir() { return ["a"]; },
      async mkdir(path) { operations.push("mkdir " + path); },
      async readFile() { return "content"; },
      async writeFile(path, value) {
        await Promise.resolve();
        if (fail) throw new Error("write failed");
        operations.push("write " + path + " " + value);
      },
      async rm(path) { operations.push("rm " + path); },
    };
    const move = fs.createFileSystem()(adapter).rename("src", "dest");
    if (fail) {
      await assert.rejects(move, /write failed/);
      assert.deepEqual(operations, ["mkdir dest"]);
    } else {
      await move;
      assert.deepEqual(operations, ["mkdir dest", "write dest/a content", "rm src/a", "rm src"]);
    }
  }
}

// An in-memory response should be readable before the next server round trip.
const { default: storage } = await import(pathToFileURL(join(installed, "dist/server/storage.js")));
const api = storage(createApp());
const response = new Headers();
const cookies = api.cookieStorage().withOptions({
  getRequestHeaders: () => new Headers({ cookie: "first=initial; a.b=old; another=2" }),
  getResponseHeaders: () => response,
});
const value = "📦 100% & ready; next";
cookies.setItem("a.b", value);
cookies.setItem("ax b", "other");
assert.equal(cookies.getItem("a.b"), value);
assert.equal(cookies.getItem("first"), "initial");
cookies.removeItem("first");
assert.equal(cookies.getItem("first"), null);
cookies.clear();
assert.equal(cookies.getLength(), 0);
const attempted = [];
api.addClearMethod({ key: i => ["blocked", "next"][i], removeItem: key => attempted.push(key) })().clear();
assert.deepEqual(attempted, ["blocked", "next"]);

// Exercise the shipped generators directly, including boundaries inside a UTF-8 character.
const { default: asyncModule } = await import(pathToFileURL(join(installed, "dist/server/async.js")));
const { fromStream, fromJSONStream } = asyncModule(createApp());
function chunksOf(...parts) {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}
const bytes = new TextEncoder().encode("a📦b");
const body = chunksOf(bytes.slice(0, 3), bytes.slice(3));
// The generated module returns a getter for each bound generator factory.
const readText = fromStream(() => body)();
const messages = [];
for await (const message of readText()) messages.push(message);
assert.deepEqual(messages, ["a", "a📦b"]);
assert.equal(body.locked, false);
const jsonBody = chunksOf('{"items":["a', '\\"}b",tr', 'ue]}');
const readJSON = fromJSONStream(() => jsonBody)();
const snapshots = [];
for await (const snapshot of readJSON()) snapshots.push(snapshot);
assert.deepEqual(snapshots, [{ items: ["a"] }, { items: ['a"}b', true] }, { items: ['a"}b', true] }]);
const unfinished = chunksOf("first", "second");
const readFirst = fromStream(() => unfinished)();
const iterator = readFirst();
assert.equal((await iterator.next()).value, "first");
await iterator.return();
assert.equal(unfinished.locked, false);

const { default: main } = await import(pathToFileURL(join(dir, "ssr.js")));
const render = () => new Promise(resolve => {
  const rt = createApp();
  let html = "";
  rt.stream(main(rt), { write(chunk) { html += chunk; }, end() { resolve(html); } });
});
const html = await render();
assert.match(html, /idle/);
assert.match(html.replace(/<!--.*?-->/g, ""), /id="cycle"[^>]*>63 188 251</);
assert.match(html.replace(/<!--.*?-->/g, ""), /id="roots"[^>]*>30 12</);
assert.match(html, /id="address-field"/);
assert.match(html, /aria-label="Email"/);
assert.equal(await render(), html);

const script = buildSync({
  stdin: {
    contents: `
      import { createRoot, flush } from "solid-js";
      import { createApp } from "@reactivescript/runtime";
      import main from "./dom.js";
      const root = document.querySelector("main");
      const rt = createApp({ root });
      const start = document.getElementById("start");
      const dispose = rt.mount(main(rt), root.hasChildNodes());
      flush();
      const act = rt.action(function* direct() {});
      Object.assign(globalThis, {
        dispose, flush, rt, createRoot, reused: !start || document.getElementById("start") === start,
        direct() { createRoot(close => { try { act(); } finally { close(); } }); },
      });`,
    resolveDir: dir,
  },
  platform: "browser", conditions: ["browser", "development"], tsconfigRaw: {}, bundle: true, write: false,
}).outputFiles[0].text;

const browser = await chromium.launch();
try {
  for (const hydrate of [true, false]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => {
      if (["error", "warning"].includes(msg.type()) && !msg.text().startsWith("[ACTION_CALLED_IN_OWNED_SCOPE]")) {
        errors.push(msg.text());
      }
    });
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
    await page.setContent(generateHydrationScript() + "<main>" + (hydrate ? html : "") + "</main>");
    await page.addScriptTag({ content: script });
    assert.deepEqual(errors, []);
    assert(await page.evaluate(() => reused));
    const text = id => page.evaluate(id => {
      flush();
      return document.getElementById(id).textContent;
    }, id);
    const click = id => page.evaluate(id => document.getElementById(id).click(), id);
    assert.equal(await text("state"), "idle");
    assert.equal(await text("cycle"), "63 188 251");
    assert.equal(await text("roots"), "30 12");
    assert.equal(await text("advance"), "2,1/100/right-start");
    await click("advance");
    assert.equal(await text("advance"), "3,2/200/right-start");
    assert.equal(await text("score"), "0/");
    assert.equal(await text("delay"), "0/0");
    assert.equal(await text("totals"), "[0]");
    await click("engine");
    assert.equal(await text("engine"), "blink");
    assert.equal(await text("visible"), "visible");
    assert.equal(await text("panel"), "normal");
    await page.evaluate(() => {
      document.getElementById("panel").requestFullscreen = async function (options) {
        if (options.navigationUI !== "hide") throw new Error("Missing navigationUI");
        Object.defineProperty(document, "fullscreenElement", { configurable: true, value: this });
        document.dispatchEvent(new Event("fullscreenchange"));
      };
    });
    await click("expand");
    assert.equal(await text("panel"), "full");
    await page.evaluate(() => {
      delete document.fullscreenElement;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    assert.equal(await text("panel"), "normal");
    const canLeave = () => page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
    assert.equal(await canLeave(), true);
    assert.equal(await text("rx-data"), "0");
    assert.equal(await text("smoothed"), "0");
    for (const expected of ["1/1", "2/1,2", "3/2,3"]) {
      await click("score");
      assert.equal(await text("score"), expected);
    }
    assert.equal(await text("delay"), "6/0");
    assert.equal(await text("totals"), "[0,1,2,3]");
    assert.equal(await canLeave(), false);
    assert.equal(await text("rx-data"), "6");
    assert.equal(await text("ticks"), "0");
    assert.equal(await text("registered"), "address-field");
    const email = page.locator("input[aria-label=Email]");
    assert.equal(await email.getAttribute("id"), "address-field");
    assert.equal(await text("measured"), "245");
    assert.equal(await text("segment"), "0-11-2");
    assert.equal(await text("volume"), "2");
    await page.evaluate(() => {
      const range = document.querySelector("input[type=range]");
      range.value = "7";
      range.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(await text("volume"), "7");
    assert.equal(await text("segment"), "0-11-3");
    await click("next");
    assert.equal(await text("segment"), "0-71-8");
    await page.evaluate(() => {
      const next = document.getElementById("next");
      next.focus();
      next.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
      next.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "ArrowRight" }));
    });
    assert.equal(await page.evaluate(() => document.activeElement.id), "toggle");
    await click("toggle");
    await page.evaluate(() => flush());
    assert.equal(await page.locator("#segment").count(), 0);
    assert.equal(await text("layout"), "desktop");
    for (const [width, mode] of [[740, "phone"], [390, "narrow"], [1200, "desktop"]]) {
      await page.setViewportSize({ width, height: 600 });
      await page.waitForFunction(mode => document.querySelector("#layout").textContent === mode, mode);
      assert.equal(await text("viewport"), String(width));
    }
    assert.equal(await text("activity"), "none");
    assert.equal(await page.locator("#activity").getAttribute("title"), "after");
    await page.dispatchEvent("#activity", "pointerdown");
    assert.equal(await text("activity"), "pointerdown");
    assert.equal(await text("watch"), "active");
    await click("watch");
    await click("wait");
    assert.equal(await text("wait"), "waiting");
    await click("start");
    assert.equal(await text("state"), "running");
    await page.clock.runFor(50);
    assert.equal(await text("delay"), "6/6");
    const intermediate = Number(await text("smoothed"));
    assert(intermediate > 0 && intermediate < 6, "expected a tween in progress, got " + intermediate);
    assert.equal(await text("watch"), "prompt");
    assert.equal(await text("wait"), "done");
    await click("pause");
    assert.equal(await text("state"), "paused");
    await page.clock.runFor(200);
    assert.equal(await text("watch"), "idle");
    assert.equal(await text("smoothed"), "6");
    await page.evaluate(() => document.dispatchEvent(new Event("pointermove")));
    assert.equal(await text("watch"), "active");
    assert.equal(await text("ticks"), "2");
    assert.equal(await text("hits"), "0");
    await click("resume");
    await page.clock.runFor(69);
    assert.equal(await text("hits"), "0");
    await page.clock.runFor(1);
    assert.equal(await text("hits"), "1");
    assert.equal(await text("state"), "idle");
    assert.equal(await text("registered"), "contact-field");
    assert.equal(await email.getAttribute("id"), "contact-field");

    // A host can dispatch an event synchronously from inside a Solid root.
    // The listener is an external boundary. Calling an action directly still fails.
    await assert.rejects(page.evaluate(() => direct()), /ACTION_CALLED_IN_OWNED_SCOPE/);
    const key = (key, down = true, ctrlKey = false) => page.evaluate(({ key, down, ctrlKey }) =>
      createRoot(close => {
        try {
          const e = new KeyboardEvent(down ? "keydown" : "keyup", { key, ctrlKey, bubbles: true, cancelable: true });
          document.dispatchEvent(e);
          return e.defaultPrevented;
        } finally { close(); }
      }), { key, down, ctrlKey });
    await key("Control", true, true);
    assert.equal(await text("keys"), "CONTROL");
    assert.equal(await key("k", true, true), true);
    assert.equal(await text("keys"), "CONTROL/K");
    assert.equal(await text("history"), "2");
    assert.equal(await text("hits"), "2");
    await key("k", false, true);
    await key("Control", false);
    assert.equal(await text("history"), "0");
    await key("Escape");
    assert.equal(await text("hits"), "3");
    await click("undo");
    assert.equal(await text("hits"), "2");
    await click("redo");
    assert.equal(await text("hits"), "3");
    await page.evaluate(() => dispose());
    assert.equal(await canLeave(), true);
    assert.equal(await page.locator("#rx-data").count(), 0);
    assert.equal(await key("k", true, true), false);
    assert.equal(await page.evaluate(() => rt.asyncError), null);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
run("../../tooling/rx-language-server/bin/tsc.js", "--noEmit", "-p", join(dir, "tsconfig.json"));
console.log("✓ solid-primitives installed consumer, SSR, hydration, client render, actions and cleanup");
