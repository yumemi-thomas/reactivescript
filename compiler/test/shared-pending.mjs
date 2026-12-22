// Run with node compiler/test/shared-pending.mjs after building rxc and runtime.
// The DOM compiler groups attributes and inserts child prop memos. Exercise the
// actual production graph as well as the frame table in S-shared-pending.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(join(root, "ref/package.json"));
const { chromium } = require("playwright");
const { buildSync } = require("esbuild");
const bin = resolve(process.env.RXC ?? join(root, "compiler/target/release/rxc"));
const dir = mkdtempSync(join(root, "runtime/.pending-"));
function compile(source) {
  writeFileSync(join(dir, "main.rx"), source);
  const app = JSON.parse(execFileSync(bin, ["app", "main.rx", "--spa"], { cwd: dir }));
  assert.ok(app.modules, JSON.stringify(app.diagnostics ?? app));
  return app.modules[app.entry].code;
}
const browser = await chromium.launch();
try {
  const guide = readFileSync(join(root, "guide/async.md"), "utf8");
  writeFileSync(join(dir, "quotes.js"), `
    const flights = globalThis.flights = [];
    globalThis.paints = [];
    export const seed = key => { paints.push(key); return "seed"; };
    export const ask = key => new Promise(resolve => (globalThis.answers ??= {})[key] = resolve);
    export const quote = service => new Promise(resolve => flights.push({service, resolve}));
    export const load = (service, kg, attempt) => kg ? quote(service) : Promise.resolve(0);
    export const review = pin => pin?.check ? quote(pin.service) : Promise.resolve(null);
  `);
  // Compile the guide text itself. Supply the surrounding declarations for fragments.
  writeFileSync(join(dir, "weather.js"), "export async function forecast(city) { return city }");
  const examples = [...guide.matchAll(/^```rx\n([\s\S]*?)\n```/gm)].map(m => m[1]);
  compile(examples.find(x => x.startsWith("// Visible retry")));
  const equation = name => examples.flatMap(x => x.split("\n")).find(line => line.startsWith(name + " = "));
  compile(`
import pure { fetchForecast, fetchIssue } from "./api"
error TooShort(city: string) => "Too short"
export default component App() {
  source city: string := ""
  source selected: number | null := null
  ${equation("forecast")}
  ${equation("detail")}
  errored fallback(e) { <p>Failed</p> } {
    loading fallback { <p>Loading</p> } { <p>{forecast} {detail}</p> }
  }
}`);
  const lost = readFileSync(join(root, "guide/diagnostics.md"), "utf8").split("### LOST_UPDATE")[1].split("\n### ")[0];
  const fixes = [...lost.matchAll(/```rx after\n([\s\S]*?)\n```/g)];
  assert.ok(fixes.length);
  for (const [, program] of fixes) {
    const [api, main] = program.split("-- main\n");
    if (main) {
      const [, name, declaration] = api.match(/^-- module: \.\/(\w+\.d\.rx)\n([\s\S]*)$/);
      writeFileSync(join(dir, name), declaration);
    }
    compile(main ?? program);
  }
  for (const conditional of [true, false]) {
    const answer = conditional
      ? "pin && pin.check ? (await quote(pin.service) catch (e) => null) : null"
      : "(await review(pin) catch (e) => null)";
    const code = compile(`
import pure { quote, load, review, seed, ask } from "./quotes"
type Offer = { service: string; price: number; check: boolean }
component Saved(props: { saved: Offer | null; live: number | null }) {
  { saved, live } = props
  <output id="saved">{saved ? saved.price : "-"}</output>
  <output id="delta">{saved && live !== null ? live - saved.price : "-"}</output>
}
export default component App() {
  // R-7: a lifted await owns its initializer. Neither the boolean probe
  // nor a nested consumer should evaluate the initializer a second time.
  probing = pending? (await ask("status") -> seed("status"))
  label = probing ? "busy" : "ready"
  formatted = "[" + (await ask("value") -> seed("value")) + "]"
  source attempt := 0
  source kg := 0
  source service: string := "economy"
  price = (await load(service, kg, attempt) catch (e) => -1)
  waiting = pending? price
  shown = latest price
  ready = !waiting && (latest kg) > 0 && shown !== -1
  source pin: Offer | null := null
  answer = ${answer}
  checking = pending? answer
  result = latest answer
  current = latest pin
  saved = current && current.check && !checking && result !== null ? { ...current, price: result } : current
  loading fallback { <p>Loading</p> } {
    <main>
      {errored fallback(e) { <p>error</p> } { <output id="paint">{label} {formatted}</output> }}
      <button id="start" onClick={() => { kg := 5 }}>Start</button>
      <button id="service" onClick={() => { service := (latest service) === "economy" ? "rush" : "economy" }}>{latest service}</button>
      <output id="price">{!(latest kg) ? "invalid" : waiting ? "waiting" : shown}</output>
      <button id="retry" onClick={() => { attempt := n => n + 1 }}>Retry</button>
      <button id="pin" disabled={!ready} onClick={() => { pin := { service, price, check: false } }}>Pin</button>
      <Saved saved={saved} live={ready ? shown : null} />
      <button id="review" disabled={!saved || checking} onClick={() => {
        if (saved) { pin := { ...saved, check: true } }
      }}>Review</button>
    </main>
  }
}`);
    writeFileSync(join(dir, "main.js"), code);
    const js = buildSync({
      stdin: { resolveDir: dir, contents: `
        import main from "./main.js";
        import { createApp } from "../dist/web.js";
        const app = createApp({ root: document.querySelector("div") });
        globalThis.dispose = app.mount(main(app));
      ` },
      bundle: true, write: false, platform: "browser", define: { "process.env.NODE_ENV": '"production"' },
    }).outputFiles[0].text;
    const page = await browser.newPage();
    page.setDefaultTimeout(2000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const click = async id => { await page.click("#" + id); await settle(); };
    const finish = async (i, price) => { await page.evaluate(([i, price]) => flights[i].resolve(price), [i, price]); await settle(); };
    const state = () => page.evaluate(() => [
      ...["price", "saved", "delta"].map(id => document.getElementById(id).innerText.trim()),
      document.getElementById("pin").disabled, document.getElementById("review").disabled,
    ]);
    await page.setContent("<div></div>");
    await page.addScriptTag({ content: js });
    await settle();
    assert.deepEqual(errors, []);
    assert.equal(await page.locator("#paint").textContent(), "ready [seed]");
    assert.deepEqual(await page.evaluate(() => paints.slice().sort()), ["status", "value"]);
    await page.evaluate(() => { answers.status("ok"); answers.value("done"); });
    await settle();
    assert.equal(await page.locator("#paint").textContent(), "ready [done]");
    await click("start"); await finish(0, 60); await click("pin");
    await click("service"); await finish(1, 95);
    assert.deepEqual(await state(), ["95", "60", "35", false, false]);
    await click("service");
    const pending = await state();
    await page.evaluate(() => document.getElementById("pin").click());
    await settle();
    assert.deepEqual(await state(), ["waiting", "60", "-", true, false]);
    assert.deepEqual(pending, await state());
    await finish(2, 75);
    assert.deepEqual(await state(), ["75", "60", "15", false, false]);
    await click("review");
    assert.deepEqual(await state(), ["75", "60", "15", false, true]);
    await finish(3, 80);
    assert.deepEqual(await state(), ["75", "80", "-5", false, false]);
    assert.deepEqual(await page.evaluate(() => flights.map(f => f.service)), ["economy", "rush", "economy", "economy"]);
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
    console.log("✓ shared pending", conditional ? "conditional" : "helper");
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
