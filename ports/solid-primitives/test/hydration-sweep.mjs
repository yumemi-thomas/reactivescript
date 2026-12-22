// A generated SSR + hydration sweep over the exported `create*`/`use*` hosts of every entry point, in Chromium.
// Each module is one component that calls each host it can (arguments synthesized from the declared parameter types;
// a host whose arguments cannot be synthesized, or whose call does not compile, is listed as not covered), followed by
// a button. The page is rendered by the server runtime, then hydrated in development and production builds, and also
// mounted fresh. A host that makes an owner on one side only (a client-only effect or onSettled, a server early return)
// shifts the keys of the rest of its module's component, so that module's button is not adopted or not live. A
// returned non-function from an effect or onSettled callback halts reactivity; a mismatched text warns in development.
// Disposal must throw nothing and report nothing. Run: `node test/hydration-sweep.mjs [module...]` (against dist).
import "../../fresh.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { checkPage } from "../../hydration-check.mjs";
import { chromium } from "playwright";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const root = fileURLToPath(new URL("..", import.meta.url));
const dir = join(root, ".cache/hydration-sweep");
rmSync(dir, { recursive: true, force: true });
const installed = join(dir, "node_modules/@rx-ports/solid-primitives");
mkdirSync(installed, { recursive: true });
for (const file of ["package.json", "dist"]) cpSync(join(root, file), join(installed, file), { recursive: true });
writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
writeFileSync(join(dir, "tsconfig.json"), "{}");

// Hosts that need a live resource the page does not have (a socket server, a worker file, a device prompt) or that
// start a network request are left out by name, with the reason in the report.
const skip = {
  createWS: "opens a WebSocket", createWSState: "needs a WebSocket", createReconnectingWS: "opens a WebSocket",
  createWebSocketState: "needs a WebSocket", useWebSocket: "opens a WebSocket",
  createEventSource: "opens an EventSource", createSSE: "opens an EventSource (test/sse-hydration.mjs serves one)",
  createWorker: "needs a worker", createWorkerPool: "needs workers", createSignaledWorker: "needs a worker",
  createScriptLoader: "loads a script", createGraphQLClient: "fetches",
  createStream: "asks for a media device", createAmplitudeStream: "asks for a media device", createScreen: "asks for screen capture",
  createGeolocation: "asks for location", createGeolocationWatcher: "asks for location",
  createPermission: "asks for a permission", createDevices: "enumerates devices", createMicrophones: "enumerates devices",
  createSpeakers: "enumerates devices", createCameras: "enumerates devices", createNotification: "asks for a permission",
};
Object.assign(skip, {
  createClipboard: "navigator.clipboard needs a secure context the test page is not", createControlledProp: "needs a typed prop",
  createMaskPattern: "needs a mask", createMachine: "needs states", createSwitchTransition: "needs transition callbacks",
  createListTransition: "needs transition callbacks", createWorkerQuery: "needs a worker", createReactiveWorker: "needs a worker",
  createSortable: "needs a createDragContext provider (warns by design without one)",
});
// Hosts whose parameters are a spread of the upstream signature: the arguments are given by name.
const given = {
  createElementBounds: ["() => undefined"], createInputMask: ['"9999"'], createMutable: ["{ a: 1 }"],
  createURL: ['"https://example.com/a?b=1"'], createSearchParams: ['"a=1"'], createDismissableLayer: ["{ ref: () => undefined }"],
};
const args = {
  "string": '"x"', "number": "1", "string | number": "1", "Href": '"/a.png"', "MaybeAccessor<string>": '"x"',
  "MaybeAccessor<number>": "1", "MaybeAccessor<boolean>": "false", "MaybeAccessor<Frames>": '["/a.png", "/b.png"]',
  "MaybeAccessor<Icon>": '{ light: "/l.png", dark: "/d.png" }', "MaybeAccessor<FaviconBadgeValue>": "3",
  "MaybeAccessor<number | undefined>": "50", "Target": "() => undefined", "Target<Element>": "() => undefined",
  "Target<HTMLElement>": "() => undefined", "Maybe<Element | Falsy>": "undefined", "VoidFunction": "() => {}",
  "Maybe<number>": "1", "KbdKey": '"A"', "KbdKey[]": '["Control", "A"]', "TimeoutSource": "1000",
  "MaybeAccessor<CursorProperty>": '"pointer"', "Maybe<T[]>": "[1, 2]",
};
// `module` or `module.host` arguments narrow the sweep.
const names = process.argv.slice(2).map(arg => arg.split(".")[0]);
const only = process.argv.slice(2).filter(arg => arg.includes(".")).map(arg => arg.split(".")[1]);
const modules = new Map();
for (const file of readdirSync(join(root, "dist")).filter(f => f.endsWith(".d.rx") && !f.endsWith("-platform.d.rx")).sort()) {
  const name = file.slice(0, -5);
  if (names.length && !names.includes(name)) continue;
  const hosts = [], uncovered = [];
  for (const line of readFileSync(join(root, "dist", file), "utf8").split("\n")) {
    const m = /^export (?:pure )?fn ((?:create|use)\w*)(<[^(]*>)?\((.*?)\)(?: |$)/.exec(line);
    if (!m) continue;
    if (only.length && !only.includes(m[1])) continue;
    if (skip[m[1]]) { uncovered.push([m[1], skip[m[1]]]); continue; }
    let depth = 0, cur = "";
    const params = [];
    for (const ch of m[3]) {
      if ("<({[".includes(ch)) depth++;
      if (">)}]".includes(ch)) depth--;
      if (ch === "," && !depth) { params.push(cur.trim()); cur = ""; } else cur += ch;
    }
    if (cur.trim()) params.push(cur.trim());
    const required = params.filter(p => !/^\w+\?:/.test(p) && !p.startsWith("..."));
    const values = given[m[1]] ?? required.map(p => args[p.slice(p.indexOf(":") + 1).trim()]);
    if (values.some(v => v === undefined)) { uncovered.push([m[1], "arguments: " + required.join(", ")]); continue; }
    hosts.push([m[1], values]);
  }
  if (hosts.length || uncovered.length) modules.set(name, { hosts, uncovered });
}

const ident = name => "M_" + name.replace(/\W/g, "_");
function source(entries) {
  const imports = [], parts = [], uses = [];
  for (const [name, { hosts }] of entries) {
    if (!hosts.length) continue;
    imports.push(`import { ${hosts.map(([h]) => `${h} as ${ident(name)}_${h}`).join(", ")} } from "@rx-ports/solid-primitives/${name}"`);
    parts.push(`component ${ident(name)}() {
${hosts.map(([h, values], i) => `  h${i} = ${ident(name)}_${h}(${values.join(", ")})`).join("\n")}
  source n := 0
  <button id="${ident(name)}" data-check="${ident(name)}" onClick={() => { n := n + 1 }}>{n}</button>
}`);
    uses.push(`<${ident(name)} />`);
  }
  return imports.join("\n") + "\n\n" + parts.join("\n") + `\n\nexport default component App() {\n  <div>${uses.join("")}</div>\n}\n`;
}
const compile = (entries, tag) => {
  const file = join(dir, tag + ".rx");
  writeFileSync(file, source(entries));
  const out = {};
  for (const target of ["dom", "ssr"]) {
    const result = JSON.parse(app(file, target));
    if (!result.modules) return { error: (result.diagnostics ?? []).map(d => d.code + " " + (d.message ?? "")).join("; ") || JSON.stringify(result.error) };
    out[target] = result.modules[file].code;
  }
  return out;
};
// Drop what does not compile, host by host, and say why.
for (const [name, entry] of modules) {
  let attempt = compile([[name, entry]], "probe");
  if (!attempt.error) continue;
  const kept = [];
  for (const host of entry.hosts) {
    const one = compile([[name, { hosts: [host] }]], "probe");
    if (one.error) entry.uncovered.push([host[0], "does not compile: " + one.error.slice(0, 160)]);
    else kept.push(host);
  }
  entry.hosts = kept;
}
let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 1500).replaceAll("\n", "\n  ")}`);
};
// The page check (SSR, hydration and fresh mounts in both builds, adoption and liveness of the button after the hosts,
// reports, disposal, a remount) is the shared one in ports/hydration-check.mjs.
const browser = await chromium.launch();
const results = [];
try {
  for (const [name, mod] of modules) {
    if (!mod.hosts.length) continue;
    const id = ident(name);
    const one = compile([[name, mod]], id);
    if (one.error) { results.push([name, ["does not compile: " + one.error]]); continue; }
    writeFileSync(join(dir, id + ".ssr.js"), one.ssr);
    writeFileSync(join(dir, id + ".dom.js"), one.dom);
    const { problems } = await checkPage({
      browser, createApp, generateHydrationScript, dir, dom: "./" + id + ".dom.js", ssr: join(dir, id + ".ssr.js"),
    });
    results.push([name, problems]);
  }
} finally {
  await browser.close();
}
// Open findings, by module: every problem of the module must match, and the module must still have one, so a fix or
// a new problem fails the sweep until this list is updated.
// (url's STRICT_READ_UNTRACKED was closed on 2026-12-13: url-platform.js read an .rx factory's accessor in setup.)
const open = {};
for (const [name, problems] of results) if (open[name] && !names.length) {
  const [pattern, why] = open[name];
  check(`${name}: still open (${why})`, problems.length > 0 && problems.every(p => pattern.test(p)), problems.join("\n") || "now passes: update the open list");
  problems.length = 0;
}
for (const [name, problems] of results) check(`${name} (${modules.get(name).hosts.map(([h]) => h).join(", ")})`, !problems.length, problems.join("\n"));
const entries = [...modules].filter(([, e]) => e.hosts.length);
const covered = entries.reduce((n, [, e]) => n + e.hosts.length, 0);
const missing = [...modules].flatMap(([name, e]) => e.uncovered.map(([h, why]) => `${name}.${h}: ${why}`));
console.log(`covered ${covered} hosts in ${entries.length} modules; not covered ${missing.length}:`);
for (const line of missing) console.log("  - " + line);
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("hydration sweep ok");
