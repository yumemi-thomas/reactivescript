// `rx-verify-browser [--record] <file.d.rx>...` (09 MO-8j, browser hosts): the lifecycle rows of a JS module that only a
// real browser can drive — a `matchMedia` list's `change`, a trusted key press reaching `window`, a visibility change —
// checked in Chromium (Playwright, resolved from the project or the repository's compiler/), never in Node's doubles.
// Opt-in per module: `lib.browser.mjs` beside `lib.d.rx` exports `probes`, by export name,
//   { exercise(invoke, h), late?: [[action, ...args]], after?: h => …, args?: () => [...], fields?: true, what?: string }
// `invoke` calls the export with the declaration's callbacks wrapped; `h.host(action, ...)` drives the browser itself
// (ACTIONS below). What the observations answer is decided by src/verify-browser-page.mjs, never by the probe.
// The record is `lib.browser.verified.json`, with its own inputs (the module, the probe, this runner, Solid, Playwright),
// so the Node runner's records keep their hashes. A run that could not start Chromium writes nothing and exits 2: a
// check that did not run is never evidence.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const hashOf = text => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
const RUNNER = ["./verify-browser.js", "./verify-browser-page.mjs"];
const runnerHash = () => hashOf(RUNNER.map(f => fs.readFileSync(require.resolve(f), "utf8")).join("\n"));
const repo = path.resolve(__dirname, "../../..");
/** A tool resolved from the project, then from the repository's packages that carry it. */
function tool(name, from) {
  const paths = [from, process.cwd(), path.join(repo, "compiler"), path.join(repo, "ref"), path.join(repo, "runtime"), __dirname];
  try { return require.resolve(name, { paths }); } catch { return null; }
}
const probeOf = file => file.replace(/\.d\.rx$/, ".browser.mjs");
const recordOf = file => file.replace(/\.d\.rx$/, ".browser.verified.json");

/** What the page needs of each row: its callbacks, as the declaration places them, and its result's shape. */
function metaOf(file) {
  const strict = require("./strict.js");
  const out = new Map();
  for (const row of strict.rowsOf(file)) {
    if (row.kind !== "fn") continue;
    const m = /\bfn\s+[\w$]+\s*(<[^(]*>)?\s*\(/.exec(row.text);
    if (!m) continue;
    const open = m.index + m[0].length - 1;
    let d = 0, close = open;
    for (let i = open; i < row.text.length; i++) { const c = row.text[i]; if ("({[".includes(c)) d++; else if (")}]".includes(c) && --d === 0) { close = i; break; } }
    const params = split(row.text.slice(open + 1, close));
    const ret = row.text.slice(close + 1).replace(/^\s*:\s*/, "");
    const cbs = [];
    params.forEach((p, index) => {
      const c = p.indexOf(":"); if (c < 0) return;
      const name = p.slice(0, c).replace(/^(ref|signal|draft)\s+|\?$/g, "").replace(/^\.\.\./, "").trim();
      const ty = p.slice(c + 1).trim().replace(/^ref\s+/, "");
      const kind = t => ({ handler: /^handler\s/.test(t), tracked: /^tracked\s/.test(t) });
      if (/^(?:(?:tracked|handler)\s+)?\(.*\)\s*=>/.test(ty)) cbs.push({ index, name, ...kind(ty) });
      else if (ty.startsWith("{")) for (const f of split(ty.slice(1, ty.lastIndexOf("}")))) {
        const k = /^\s*([A-Za-z_$][\w$]*)\??\s*:\s*([\s\S]*)$/.exec(f);
        if (k && /^(?:(?:tracked|handler)\s+)?\(.*\)\s*=>/.test(k[2].trim())) cbs.push({ index, field: k[1], name: `${name}.${k[1]}`, ...kind(k[2].trim()) });
      }
    });
    const named = new Set(cbs.map(c => "callbacks:" + c.name));
    // a position the crate reads but this parse did not place (a named callback type) is never answered here
    const unplaced = (row.obligations ?? []).filter(o => o.startsWith("callbacks:") && !named.has(o));
    out.set(row.name, { line: row.line, ob: row.obligations ?? ["exists"], cbs: unplaced.length ? [] : cbs, unplaced,
      ref: /^ref\s/.test(ret), instantiates: /\binstantiates\b/.test(ret),
      // MO-10a's run claim is for an answer that holds no cleanup function or promise, made with no arguments or the probe's
      required: params.filter(p => !/^((ref|draft|signal)\s+)?[\w$]+\?/.test(p)).length,
      holdsCleanup: /\bdispose\b|\bstop\b|VoidFunction|\(\) => void|Promise/.test(ret.replace(/\binstantiates\b.*$/, "")) });
  }
  return out;
}
function split(s) {
  const out = []; let d = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ("({[<".includes(c)) d++;
    else if (")}]".includes(c) || (c === ">" && s[i - 1] !== "=")) d--;
    else if ((c === "," || c === ";") && d === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out.map(x => x.trim()).filter(Boolean);
}

/** The browser actions a probe may ask for: real input and real media features, through Playwright. */
const ACTIONS = {
  colorScheme: (page, v) => page.emulateMedia({ colorScheme: v }),
  reducedMotion: (page, v) => page.emulateMedia({ reducedMotion: v }),
  press: (page, key) => page.keyboard.press(key),
  down: (page, key) => page.keyboard.down(key),
  up: (page, key) => page.keyboard.up(key),
  click: (page, selector) => page.click(selector),
  blur: page => page.evaluate(() => window.dispatchEvent(new FocusEvent("blur"))),
  hide: page => page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); }),
  show: page => page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => false }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); }),
};

/** The record's inputs: what the evidence was produced from. Any change makes it stale. */
function inputsOf(file, importer) {
  file = path.resolve(file);
  const { installed } = require("./versions.js");
  const js = require("./beside.js").jsOf(file), probe = probeOf(file), dir = path.dirname(file);
  const inputs = require("./strict.js").packageInputs(file, importer);
  if (js) inputs[`module ${path.basename(js)}`] = hashOf(fs.readFileSync(js, "utf8"));
  const hasProbe = fs.existsSync(probe);
  inputs.browserProbe = hasProbe ? hashOf(fs.readFileSync(probe, "utf8")) : "none";
  inputs.browserRunner = runnerHash();
  inputs.solid = installed("solid-js", dir) ?? "not installed";
  const pw = tool("playwright-core/package.json", dir);
  inputs.playwright = pw ? JSON.parse(fs.readFileSync(pw, "utf8")).version : "not installed";
  Object.assign(inputs, require("./static.js").dependencyInputs([js, hasProbe && probe].filter(Boolean), dir, hashOf));
  return inputs;
}

/** Run the browser probes of one declaration. Throws `NotRun` when Chromium or the bundler is unavailable. */
class NotRun extends Error {}
async function run(file, { log = () => {} } = {}) {
  file = path.resolve(file);
  const js = require("./beside.js").jsOf(file), probe = probeOf(file), dir = path.dirname(file);
  if (!js) throw new Error(`${path.basename(file)}: no JS module beside it`);
  if (!fs.existsSync(probe)) throw new Error(`${path.basename(file)}: no ${path.basename(probe)} beside it`);
  const esbuild = tool("esbuild", dir), playwright = tool("playwright", dir);
  if (!esbuild || !playwright) throw new NotRun(`needs ${!esbuild ? "esbuild" : "playwright"} (from the project or the repository's compiler/)`);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rx-verify-browser-")));
  try {
    fs.writeFileSync(path.join(tmp, "tsconfig.json"), "{}");   // a parent's paths (solid-next's own) would bundle a second Solid
    const entry = path.join(tmp, "entry.mjs");
    fs.writeFileSync(entry, [
      `import * as solid from ${JSON.stringify("solid-js")};`,
      `import * as lib from ${JSON.stringify(js)};`,
      `import { probes } from ${JSON.stringify(probe)};`,
      `import { install } from ${JSON.stringify(require.resolve("./verify-browser-page.mjs"))};`,
      "install(solid, lib, probes);",
    ].join("\n"));
    const out = path.join(tmp, "bundle.js");
    await require(esbuild).build({ entryPoints: [entry], outfile: out, bundle: true, format: "iife", platform: "browser",
      conditions: ["browser", "development"], tsconfig: path.join(tmp, "tsconfig.json"), logLevel: "error",
      absWorkingDir: dir, plugins: [{ name: "from-module", setup(b) {
        // the entry's bare imports resolve as the module's own would: one Solid for the module, the probe and the runner
        b.onResolve({ filter: /^[^./]/ }, async a => a.importer === entry && a.pluginData !== "rx" ? b.resolve(a.path, { resolveDir: dir, kind: a.kind, pluginData: "rx" }) : undefined);
      } }] });
    const bundle = fs.readFileSync(out, "utf8");
    const { INSTRUMENT } = await import(require("node:url").pathToFileURL(require.resolve("./verify-browser-page.mjs")).href);
    let browser;
    try { browser = await require(playwright).chromium.launch(); }
    catch (e) { throw new NotRun(`Chromium did not start (${String(e.message).split("\n")[0]})`); }
    const results = [];
    try {
      const meta = metaOf(file);
      const names = Object.keys(await import(require("node:url").pathToFileURL(probe).href).then(m => m.probes ?? {}));
      for (const name of names) {
        const m = meta.get(name);
        if (!m) { results.push({ line: 1, ob: undefined, status: "fail", what: `${name}: the browser probe names an export the declaration does not have` }); continue; }
        if (m.unplaced.length) { results.push({ line: m.line, ob: m.unplaced, status: "unverified", what: `${name}: callback ${m.unplaced.join(", ")} is behind a named type; the browser runner cannot place it` }); }
        const context = await browser.newContext();
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.exposeFunction("__rxHost", async (action, ...args) => {
          if (!ACTIONS[action]) throw new Error(`unknown browser action ${action}`);
          await ACTIONS[action](page, ...args);
        });
        await page.addInitScript(INSTRUMENT);
        await page.route("http://rx-verify.test/**", route => route.request().url().endsWith("/bundle.js")
          ? route.fulfill({ contentType: "text/javascript", body: bundle })
          : route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>rx-verify</title></head><body><input id="field"><script src="/bundle.js"></script></body></html>` }));
        await page.goto("http://rx-verify.test/");
        log(`${path.basename(file)}: ${name}`);
        let got;
        try { got = await Promise.race([page.evaluate(([n, x]) => window.__rxRun(n, x), [name, m]), new Promise((_, r) => setTimeout(() => r(new Error("the exercise did not finish in 10s")), 10000))]); }
        catch (e) { got = [{ line: m.line, ob: m.ob, status: "fail", what: `${name}: ${String(e.message).split("\n")[0]}` }]; }
        if (errors.length) got.push({ line: m.line, ob: m.ob, status: "fail", what: `${name}: the page threw: ${errors[0]}` });
        results.push(...got);
        await context.close();
      }
      return { results, version: browser.version() };
    } finally { await browser.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** Write `lib.browser.verified.json`: each row's worst status by its evidence key, the unanswered claims as not
 *  verified (strict.js `unanswered`), like the Node runner's record. */
function writeRecord(file, results, chromium) {
  const strict = require("./strict.js");
  const all = strict.rowsOf(file, true);
  const browserRows = new Set(results.map(r => r.line));
  const rank = { fail: 3, unverified: 2, ok: 1, na: 0 };
  const answered = results.concat(strict.unanswered(file, results).filter(u => browserRows.has(u.line) && !results.some(r => r.line === u.line && r.ob === u.ob)));
  const rows = {};
  for (const r of answered) {
    const row = all.find(x => r.line >= x.line && r.line <= x.end); if (!row) continue;
    const h = row.evidenceKey, prev = rows[h];
    if (!prev || rank[r.status] > rank[prev.status]) rows[h] = { line: row.line, status: r.status, what: r.what };
    else if (prev.status === r.status) prev.what += `; ${r.what}`;
  }
  const at = recordOf(file);
  fs.writeFileSync(at, JSON.stringify({ verifiedBy: "rx-verify-browser", version: strict.RECORD_VERSION, chromium, inputs: inputsOf(file), rows }, null, 2) + "\n");
  return at;
}

module.exports = { run, writeRecord, inputsOf, recordOf, probeOf, metaOf, NotRun, ACTIONS };
