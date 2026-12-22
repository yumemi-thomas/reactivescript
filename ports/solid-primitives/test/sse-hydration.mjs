// createSSE across SSR and hydration, in Chromium, against a real event stream. The generated sweep leaves createSSE out
// (it opens an EventSource), and the tracker app (ports/tracker) found that it made two owners in the browser that the
// server never made (the channel's derived read and the URL's tracked effect): every later hydration key on the page
// missed, so the rest of the page was re-created instead of adopted. The page here is a createSSE with an initial value
// and a marker after it: the marker must be adopted and live, the initial value hydrated as the server sent it, and an
// event from the server must then show. The control installs a copy whose platform makes those owners in the browser
// only, as before the fix, and the shared check must catch it. Runs against the built package (dist):
// `node test/sse-hydration.mjs`.
import "../../fresh.mjs";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { chromium } from "playwright";
import { compileProgram, checkPage } from "../../hydration-check.mjs";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const root = fileURLToPath(new URL("..", import.meta.url));
const cache = join(root, ".cache/sse-hydration");
rmSync(cache, { recursive: true, force: true });

const source = `import { createSSE } from "@rx-ports/solid-primitives/sse"
component Marker(props: { name: string }) {
  source n := 0
  <button data-check={props.name} onClick={() => { n := n + 1 }}>{props.name} {n}</button>
}
export default component App() {
  source got := 0
  events = createSSE("/events", { initialValue: "none", onMessage: () => { got := got + 1 } })
  <Marker name="before" />
  <p id="data">{events.data}</p>
  <p id="got">{got}</p>
  <Marker name="after" />
}
`;

function project(name, oneSided, waiting) {
  const dir = join(cache, name);
  const installed = join(dir, "node_modules/@rx-ports/solid-primitives");
  mkdirSync(installed, { recursive: true });
  for (const file of ["package.json", "dist"]) cpSync(join(root, file), join(installed, file), { recursive: true });
  if (oneSided) {
    // the platform before the fix: the server makes neither owner
    const file = join(installed, "dist/server/sse-platform.js");
    const text = readFileSync(file, "utf8")
      .replace("  if (isServer) {\n    createTrackedEffect(() => {});\n    return;\n  }", "  if (isServer) return;")
      .replace("    const [value] = createSignal(() => initial);\n", "    const value = () => initial;\n");
    if (!text.includes("if (isServer) return;") || text.includes("createSignal(() => initial)")) throw new Error("the control did not apply");
    writeFileSync(file, text);
  }
  // A waiting setup isolates its children from the page's following
  // siblings. Also compare a real hydration key in the *same* owner as
  // the signal, after creating it. Do this identically in both builds.
  const sidecar = join(installed, "dist/sse.rx.json");
  const contract = JSON.parse(readFileSync(sidecar, "utf8"));
  for (const target of ["browser", "server"]) {
    const file = join(installed, "dist", target, "sse-platform.js");
    const code = readFileSync(file, "utf8").replace("export function channel(", "function makeChannel(");
    writeFileSync(file, code + `
import { createUniqueId } from "solid-js";
export function channel(...args) {
  const result = makeChannel(...args);
  globalThis.__channelKey = createUniqueId();
  return result;
}
`);
    // Bind this isolated test package to its instrumented platform.
    contract[target].files["sse-platform.js"] = createHash("sha256").update(readFileSync(file)).digest("hex");
  }
  writeFileSync(sidecar, JSON.stringify(contract));
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  writeFileSync(join(dir, "tsconfig.json"), "{}");
  writeFileSync(join(dir, "main.rx"), waiting ? source.replace("component App()", "component App(props: { url?: string })")
    .replace('createSSE("/events"', 'createSSE(peek(props.url ?? "/events")') : source);
  return dir;
}

// the page and the event stream, from one origin: the test sends an event with `send`
let html = "";
const streams = new Set();
const server = createServer((req, res) => {
  if (req.url === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(": open\n\n");
    streams.add(res);
    req.on("close", () => streams.delete(res));
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(html);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const send = data => { for (const s of streams) s.write(`data: ${data}\n\n`); };
const serve = (body, script) => { html = `<!doctype html><html><body>${body}<script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`; return origin + "/"; };

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 3000).replaceAll("\n", "\n  ")}`);
};
const text = (p, sel) => p.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);

const browser = await chromium.launch();
try {
  for (const waiting of [false, true]) for (const oneSided of [false, true]) {
    const name = (waiting ? "waiting" : "settled") + (oneSided ? "-control" : "-fixed");
    delete globalThis.__channelKey;
    const dir = project(name, oneSided, waiting);
    const compiled = await compileProgram(app, join(dir, "main.rx"), dir);
    if (compiled.error) { check(`${name}: compiles`, false, compiled.error); continue; }
    const emitted = readFileSync(join(dir, "compiled-dom/main.rx"), "utf8");
    check(name + " uses the intended setup path", emitted.includes("__inst$v$events") === waiting, emitted);
    const { html: page, problems } = await checkPage({
      browser, createApp, generateHydrationScript, dir, dom: compiled.dom, ssr: compiled.ssr, serve, settle: 200,
      probes: async (p, { step, hydrate }) => {
        const found = [];
        if (step !== "mount") return found;
        const key = await p.evaluate(() => globalThis.__channelKey);
        if (!key || !globalThis.__channelKey) found.push("missing channel probe");
        else if (hydrate && key !== globalThis.__channelKey) found.push(`channel key mismatch: ${key} vs ${globalThis.__channelKey}`);
        for (let t = 0; t < 40 && !streams.size; t++) await p.waitForTimeout(25);
        if (!streams.size) found.push("no event stream opened");
        send("hello");
        for (let t = 0; t < 80 && (await text(p, "#data")) !== "hello"; t++) await p.waitForTimeout(25);
        if ((await text(p, "#data")) !== "hello" || (await text(p, "#got")) !== "1") found.push(`after an event: data "${await text(p, "#data")}", got ${await text(p, "#got")}`);
        return found;
      },
    });
    if (!oneSided) {
      check("server render: the initial value", page.replace(/<!--[^]*?-->/g, "").includes('id="data">none<'), page.slice(0, 800));
      check("hydrated and fresh (development and production): the markers after createSSE adopted and live, the initial value hydrated, an event shows", !problems.length, problems.join("\n"));
    } else {
      const hydrated = problems.filter(p => / hydrated/.test(p)), fresh = problems.filter(p => / fresh/.test(p));
      check("control: owners made in the browser only are caught when hydrating (both builds)",
        ["development", "production"].every(m => hydrated.some(p => p.startsWith(m + ", hydrated") && /not adopted|dead|mismatch|key miss/i.test(p))), problems.join("\n") || "no problem reported");
      check("control: fresh mounts of the same page pass", !fresh.length, fresh.join("\n"));
    }
  }
} finally {
  await browser.close();
  for (const s of streams) s.end();
  server.closeAllConnections?.();
  server.close();
}
console.log(failures ? `sse hydration: ${failures} failed` : "sse hydration: all checks pass");
process.exit(failures ? 1 : 0);
