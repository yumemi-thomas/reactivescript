// The same program as the interpreter and both universal lowerings, through
// the production DOM compiler. Assert the request payloads as well as the UI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(join(root, "ref/package.json"));
const { chromium } = require("playwright");
const { buildSync } = require("esbuild");
const bin = resolve(process.env.RXC ?? join(root, "compiler/target/release/rxc"));
const dir = mkdtempSync(join(root, "runtime/.reconcile-"));
const put = (name, text) => writeFileSync(join(dir, name), text);
const scenario = readFileSync(join(root, "scenarios/S-action-reconcile.md"), "utf8");
const program = 'import { ship } from "./api.js"\n' + scenario.split("```rx\n")[1].split("\n```")[0].replace("await fetch(", "await ship(");
const browser = await chromium.launch();
try {
  put("api.js", `
    const requests = globalThis.requests = [];
    export const ship = body => new Promise((resolve, reject) => requests.push({ body, resolve, reject }));
  `);
  put("api.d.ts", "export function ship(body: string): Promise<string>;");
  put("api.d.rx", "export fn ship(body: string): Promise<string>\n");
  put("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true, jsx: "preserve",
    jsxImportSource: "@solidjs/web", skipLibCheck: true, module: "ESNext", moduleResolution: "Bundler", target: "ES2022", types: [] }, include: ["main.rx"] }));
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, encoding: "utf8", env: { ...process.env, RXC: bin } });
  const typecheck = () => run(process.execPath, [join(root, "tooling/rx-language-server/bin/tsc.js"), "-p", "."]);
  const guide = readFileSync(join(root, "guide/async.md"), "utf8").split("## Clearing a draft")[1].split("```rx\n")[1].split("\n```")[0];
  put("main.rx", 'import { ship } from "./api.js"\n' +
    guide.replace("source a:", "export default component App() {\nsource a:") +
    '\n<button onClick={submit} disabled={pending? status || a.text === "-"}>Ship</button>\n}');
  assert.equal(typecheck(), "");
  assert.ok(JSON.parse(run(bin, ["app", "main.rx", "--spa"])).modules);
  async function mount() {
    const app = JSON.parse(run(bin, ["app", "main.rx", "--spa"]));
    put("main.js", app.modules[app.entry].code);
    const js = buildSync({ stdin: { resolveDir: dir, contents: `
      import main from "./main.js";
      import { createApp } from "../dist/web.js";
      const app = createApp({ root: document.querySelector("div") });
      globalThis.dispose = app.mount(main(app));
    ` }, bundle: true, write: false, platform: "browser", define: { "process.env.NODE_ENV": '"production"' } }).outputFiles[0].text;
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.setContent("<div></div>");
    await page.addScriptTag({ content: js });
    const click = id => page.evaluate(id => document.getElementById(id).click(), id);
    return { page, errors, click };
  }
  put("main.rx", `export default component App() {
    source rows key name := [{ name: "x", closed: false }]
    <button id="direct" onClick={() => { rows := [{ name: "x", closed: true }] }}>Replace</button>
    <button id="functional" onClick={() => { rows := old => old.map(row => ({ ...row, closed: !row.closed })) }}>Update</button>
    <button id="append" onClick={() => { rows := old => [...old, { name: "y", closed: false }] }}>Append</button>
    <button id="swap" onClick={() => { rows := old => [old[1], old[0]] }}>Swap</button>
    <main>{for row in rows {
      source note := ""
      <input value={note} onInput={e => { note := e.currentTarget.value }} />
      <output>{row.closed ? "closed" : "open"}</output>
    }}</main>
  }`);
  assert.equal(typecheck(), "");
  const rail = await mount();
  await rail.page.locator("input").fill("keep");
  await rail.page.evaluate(() => { globalThis.note = document.querySelector("input"); });
  for (const [button, expected] of [["direct", "closed"], ["functional", "open"]]) {
    await rail.click(button);
    await rail.page.waitForFunction(text => document.querySelector("output").textContent === text, expected);
    assert.deepEqual(await rail.page.evaluate(() => [document.querySelector("input") === note, note.value]), [true, "keep"]);
  }
  await rail.click("append");
  await rail.page.waitForFunction(() => document.querySelectorAll("input").length === 2);
  // Programmatic clicks isolate the reorder from pointer focus on the button.
  await rail.page.evaluate(() => { note.focus(); note.setSelectionRange(1, 1); });
  for (const index of [1, 0]) {
    await rail.click("swap");
    await rail.page.waitForFunction(i => document.querySelectorAll("input")[i] === note, index, { timeout: 2000 });
    assert.deepEqual(await rail.page.evaluate(() =>
      [document.activeElement === note, note.selectionStart, note.selectionEnd, note.value]), [true, 1, 1, "keep"]);
  }
  await rail.page.evaluate(() => dispose());
  assert.deepEqual(rail.errors, []);
  await rail.page.close();
  console.log("✓ whole and functional replacements keep the keyed row's input and draft");
  // The value of a helper in a handler is a plain value, and a view
  // recomputes it. A function that answers later keeps that behaviour
  // when selected through a local record. An early alias used to render
  // "[object Promise]1" here.
  put("quotes.js", "export const quote = n => Promise.resolve(n * 2);");
  put("quotes.d.ts", "export function quote(n: number): Promise<number>;");
  put("main.rx", `import pure { quote } from "./quotes.js"
    fn load(n: number) => await quote(n) catch => 0
    api = { read: load }
    fn ask(n: number) => api.read(n)
    fn score(n: number) {
      total = item.price
      item = { price: n + n }
      unused = [item][10].price
      total + (item === item ? 1 : 0)
    }
    export default component App() {
      source n := 2
      source last := 0
      got = ask(n) + 1
      loading fallback { <i>wait</i> } {
        <button id="save" onClick={() => { last := score(n) }}>{got}/{score(n)}/{last}</button>
        <button id="raise" onClick={() => { n := 4 }}>Raise</button>
      }
    }`);
  assert.equal(typecheck(), "");
  const calculations = await mount();
  const save = calculations.page.locator("#save");
  await save.filter({ hasText: "5/5/0" }).waitFor();
  await calculations.click("save");
  await save.filter({ hasText: "5/5/5" }).waitFor();
  await calculations.click("raise");
  await save.filter({ hasText: "9/9/5" }).waitFor();
  await calculations.page.evaluate(() => dispose());
  assert.deepEqual(calculations.errors, []);
  await calculations.page.close();
  console.log("✓ calculations share lazy locals per call, track inputs and preserve waits through aliases");
  // Run the examples as printed. Each SDK has public TS types and no .d.rx.
  const examples = readFileSync(join(root, "guide/app.md"), "utf8").split("```rx\n").slice(1).map(s => s.split("\n```")[0]);
  {
    put("main.rx", examples[0]);
    assert.equal(typecheck(), "");
    const { page, errors } = await mount();
    const add = page.getByRole("button", { name: "Add" });
    const draft = page.getByLabel("Tag");
    assert(await add.isDisabled());
    await draft.fill(" Test ");
    await add.click();
    assert.equal(await draft.inputValue(), "");
    await draft.fill("TEST");
    assert(await add.isDisabled());
    await draft.fill("Next");
    await add.click();
    assert.equal(await page.locator("output").textContent(), "test, next");
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
  }
  const example = async (name, types, js, code = examples.find(code => code.includes(`from "${name}"`))) => {
    const sdk = "node_modules/" + name;
    mkdirSync(join(dir, sdk), { recursive: true });
    put(sdk + "/package.json", JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js", types: "index.d.ts" }));
    put(sdk + "/index.d.ts", types);
    put(sdk + "/index.js", js);
    put("main.rx", code);
    assert.equal(typecheck(), "");
    return mount();
  };
  // S-solid-27 / H-9. Neither naming a probe nor a pending second
  // question should delay showing the answer to the first.
  {
    const code = readFileSync(join(root, "guide/async.md"), "utf8")
      .split("### When one answer starts")[1].split("```rx\n")[1].split("\n```")[0];
    const { page, errors } = await example("stockroom",
      "export function findItem(code: string): Promise<{id: number; name: string}>; export function warehouse(id: number): Promise<string>;", `
      const requests = globalThis.requests = [];
      export const findItem = key => new Promise((resolve, reject) => requests.push({ key, resolve, reject }));
      export const warehouse = findItem;
    `, code);
    const show = async (first, second) => assert.deepEqual(await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Array.from(document.querySelectorAll("output"), el => el.textContent);
    }), [first, second]);
    const ask = code => page.locator("input").fill(code);
    const finish = (index, value) => page.evaluate(([index, value]) => {
      value === null ? requests[index].reject(Error("offline")) : requests[index].resolve(value);
    }, [index, value]);
    await show("-", "-");
    await ask("A");
    await show("looking", "-");
    await finish(0, { id: 7, name: "Pencil" });
    await show("Pencil", "checking");
    await ask("B");
    await show("looking", "-");
    await finish(1, "stale");
    await show("looking", "-");
    await finish(2, { id: 8, name: "Pen" });
    await show("Pen", "checking");
    await finish(3, null);
    await show("Pen", "offline");
    await ask("C");
    await finish(4, null);
    await show("missing", "-");
    await ask("D");
    await finish(5, { id: 9, name: "Book" });
    await show("Book", "checking");
    await finish(6, "Tokyo");
    await show("Book", "Tokyo");
    await ask("");
    await show("-", "-");
    assert.deepEqual(await page.evaluate(() => requests.map(r => r.key)), ["A", 7, "B", 8, "C", "D", 9]);
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
    console.log("✓ named probes show each answer during a dependent request");
  }
  const parallel = readFileSync(join(root, "guide/async.md"), "utf8").split("### Showing answers as they arrive")[1];
  const [pair, retry] = [...parallel.matchAll(/^```rx\n([\s\S]*?)\n```/gm)].map(m => m[1]);
  for (const independent of [false, true]) {
    const code = independent ? pair.replace(/<output id="together".*/, retry) : pair;
    const { page, errors } = await example("warehouse",
      "export function stock(item: string): Promise<number>; export function price(item: string): Promise<number>;", `
      const requests = globalThis.requests = [];
      const ask = kind => item => new Promise((resolve, reject) => requests.push({ kind, item, resolve, reject }));
      export const stock = ask("stock"), price = ask("price");
    `, code);
    const state = async (text, stock, price, pair) => {
      const found = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return [
          document.querySelector("input").value,
          ...["stock", "price", "together"].map(id => document.getElementById(id).textContent),
        ];
      });
      assert.deepEqual(found, [text, stock, price, pair]);
    };
    const ask = item => page.locator("input").fill(item);
    const settle = (kind, item, value) => page.evaluate(([kind, item, value]) => {
      const call = requests.findLast(r => r.kind === kind && r.item === item);
      value === null ? call.reject(Error("offline")) : call.resolve(value);
    }, [kind, item, value]);
    await state("", "-", "-", "-/-");
    await ask("A");
    await state("A", "checking", "checking", independent ? "checking/checking" : "-/-");
    await settle("price", "A", 60);
    await state("A", "checking", "60", independent ? "checking/60" : "-/-");
    await settle("stock", "A", 4);
    await state("A", "4", "60", "4/60");
    await ask("B");
    await settle("stock", "B", null);
    await state("B", "offline", "checking", independent ? "offline/checking" : "4/60");
    if (independent) {
      await page.evaluate(() => document.querySelector("button").click());
      await state("B", "checking", "checking", "checking/checking");
      await page.evaluate(() => document.querySelector("button").click());
      await settle("stock", "B", 7);
      await state("B", "7", "checking", "7/checking");
    }
    await ask("C");
    await settle("price", "B", 12);
    await state("C", "checking", "checking", independent ? "checking/checking" : "4/60");
    await ask("");
    await settle("price", "C", null);
    await settle("stock", "C", 7);
    await state("", "-", "-", "-/-");
    assert.deepEqual(await page.evaluate(() => requests.map(r => r.kind + r.item).sort()),
      ["priceA", "priceB", "priceC", "stockA", "stockB", ...independent ? ["stockB"] : [], "stockC"]);
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
    console.log("✓ two questions share an input and", independent ? "retry independently" : "commit together");
  }
  {
    const { page, errors, click } = await example("room-desk",
      "export function vacancies(room: string): Promise<number>; export function book(room: string): Promise<void>;", `
      const requests = globalThis.requests = [];
      const request = kind => room => new Promise((resolve, reject) => requests.push({ kind, room, resolve, reject }));
      export const vacancies = request("read"), book = request("book");
    `);
    const state = async (status, canBook = false) => {
      assert.deepEqual(await page.evaluate(() => [
        document.getElementById("status").textContent, !document.getElementById("book").disabled,
        document.getElementById("room").disabled,
      ]), [status, canBook, status === "booking"]);
    };
    await state("idle");
    const room = page.locator("#room");
    await room.fill("R");
    await click("find");
    await state("checking");
    await click("find");
    await page.evaluate(() => requests[1].resolve(2));
    await state("2", true);
    await page.evaluate(() => requests[0].reject(Error("late")));
    await state("2", true);
    await room.fill("S");
    await state("idle");
    await click("find");
    await page.evaluate(() => requests[2].reject(Error("offline")));
    await state("error");
    await click("find");
    await page.evaluate(() => requests[3].resolve(1));
    await click("book");
    await state("booking");
    await click("book");
    await page.evaluate(() => requests[4].reject(Error("offline")));
    await state("failed", true);
    await click("book");
    await page.evaluate(() => requests[5].resolve());
    await state("booked");
    assert.deepEqual(await page.evaluate(() => requests.map(r => r.kind + " " + r.room)),
      ["read R", "read R", "read S", "read S", "book S", "book S"]);
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
  }
  {
    const { page, errors } = await example("meter-api",
      "export function listen(receive: (packet: { count: number }) => void): () => void;", `
      const listeners = globalThis.listeners = new Set();
      export function listen(f) { listeners.add(f); return () => { listeners.delete(f) } }
    `);
    assert.equal(await page.evaluate(() => listeners.size), 1);
    await page.evaluate(() => { for (const count of [1, 2, 7]) for (const receive of listeners) receive({ count }); });
    assert.equal(await page.locator("#total").textContent(), "10");
    await page.evaluate(() => dispose());
    assert.equal(await page.evaluate(() => listeners.size), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("✓ app guide handles repeat requests, stale failures, retries, batched packets and cleanup");
  // The guide's own server, as its `api.d.rx` declares it: every example that imports it checks, types included.
  put("tasks.d.rx", examples.find(code => code.startsWith("// api.d.rx")) + "\n");
  put("tasks.d.ts", `export type Task = { id: number; title: string };
    export function fetchTasks(list: string): Promise<Task[]>; export function fetchCount(list: string): Promise<number>;
    export function saveNote(text: string): Promise<string>; export function moveTask(id: number, to: string): Promise<void>;`);
  put("tasks.js", `
    const requests = globalThis.requests = [];
    const request = kind => (...args) => new Promise((resolve, reject) => requests.push({ kind, args, resolve, reject }));
    export const fetchTasks = request("tasks"), fetchCount = request("count"), saveNote = request("save"), moveTask = request("move");
  `);
  const taught = async (word, steps) => {
    put("main.rx", examples.find(code => code.includes(word)).replaceAll('"./api"', '"./tasks.js"'));
    assert.equal(typecheck(), "");
    const { page, errors } = await mount();
    const answer = (kind, args, value) => page.evaluate(([kind, args, value]) => {
      const at = requests.findIndex(r => r.kind === kind && JSON.stringify(r.args) === args);
      const [r] = requests.splice(at, 1);
      value === "refused" ? r.reject(Error(value)) : r.resolve(value);
    }, [kind, JSON.stringify(args), value]);
    const shows = async text => {
      const found = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return document.querySelector("div").innerText.replace(/\s+/g, " ").trim();
      });
      assert.equal(found, text);
    };
    await steps(page, answer, shows);
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
  };
  await taught("Promise.all(", async (page, answer, shows) => {
    await shows("todaylater loading");
    await answer("tasks", ["today"], [{ id: 1, title: "Mow" }]);
    await answer("count", ["later"], 3);
    await shows("todaylater loading");
    await answer("count", ["today"], 1);
    await shows("todaylater today Mow 1 + 3");
    await page.getByRole("button", { name: "later" }).click();
    await shows("todaylater today … Mow 1 + 3");
    await answer("tasks", ["later"], "refused");
    await shows("todaylater refused");
  });
  await taught("affects stored", async (page, answer, shows) => {
    const save = page.getByRole("button", { name: "Save" });
    await page.locator("input").fill("a");
    await save.click();
    await shows("Save saving");
    assert(await save.isDisabled());
    await page.locator("input").fill("ab");
    assert.equal(await page.locator("input").inputValue(), "ab");
    await answer("save", ["a"], "refused");
    await shows("Save not saved: refused");
    await save.click();
    await shows("Save saving");
    await answer("save", ["ab"], "ab kept");
    await shows("Save ab kept");
  });
  await taught("guess later", async (page, answer, shows) => {
    const mow = { id: 1, title: "Mow" }, sow = { id: 2, title: "Sow" };
    await answer("tasks", ["today"], [mow, sow]);
    await answer("tasks", ["later"], []);
    await shows("Mow later Sow later");
    const first = page.getByRole("button").first();
    await first.click();
    await shows("Sow later Mow");
    await answer("move", [1, "later"], "refused");
    await answer("tasks", ["today"], [mow, sow]);
    await answer("tasks", ["later"], []);
    await shows("Mow later Sow later refused");
    await first.click();
    await shows("Sow later Mow");
    await answer("move", [1, "later"], null);
    await answer("tasks", ["later"], [mow]);
    await shows("Sow later Mow");
    await answer("tasks", ["today"], [sow]);
    await shows("Sow later Mow");
  });
  console.log("✓ the guide's read, save and guess examples hold their frames, refusals included");
  for (const comparison of ["revision", "identity", "latest", "text"]) {
    const clear = "a := current => clear(current, left.revision)";
    const condition = { identity: "a === left", latest: "(latest a) === left", text: "a.text === left.text" }[comparison];
    put("main.rx", condition ? program.replace(clear, `if (${condition}) { a := edit(a, "-") }`) : program);
    const risky = comparison === "identity" || comparison === "latest";
    const check = JSON.parse(run(bin, ["check", "--json", "main.rx"]));
    assert.equal(check.advice.filter(d => d.code === "KEPT_IDENTITY").length, +risky);
    const normal = typecheck();
    assert.equal(normal.includes("warning KEPT_IDENTITY"), risky, normal);
    const { page, errors, click } = await mount();
    const state = async (frame, disabled, calls) => {
      const actual = await page.evaluate(async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return [document.querySelector("p").innerText, document.querySelector("#ship").disabled, requests.map(r => r.body)];
      });
      assert.deepEqual(actual, [frame, disabled, calls]);
    };
    const settle = (ok = true) => page.evaluate(ok => {
      const last = requests.at(-1);
      if (ok) last.resolve("receipt"); else last.reject(Error("offline"));
    }, ok);
    const calls = ["K/4,-"];
    await state("K/4 - idle", false, []);
    await click("ship");
    await state("K/4 - sending", true, calls);
    await click("ship");
    await click("other");
    if (comparison === "text") await click("again");
    await state("K/4 W/1 sending", true, calls);
    await settle();
    // Negative controls: identity retains even unchanged cargo. A text
    // comparison loses a new edition with the same payload.
    await state(risky ? "K/4 W/1 sent" : "- W/1 sent", false, calls);
    await click("ship");
    calls.push(risky ? "K/4,W/1" : "-,W/1");
    await state(risky ? "K/4 W/1 sending" : "- W/1 sending", true, calls);
    if (comparison === "revision") {
      await settle();
      await state("- - sent", true, calls);
      await click("again"); await click("other");
      await state("K/4 W/1 sent", false, calls);
      await click("ship"); calls.push("K/4,W/1");
      await click("again"); await settle();
      await state("K/4 - sent", false, calls);
      await click("ship"); calls.push("K/4,-");
      await click("drop"); await click("again"); await settle();
      await state("K/4 - sent", false, calls);
      await click("ship"); calls.push("K/4,-");
      await click("other"); await settle(false);
      await state("K/4 W/1 failed", false, calls);
      await click("ship"); calls.push("K/4,W/1");
      await settle();
      await state("- - sent", true, calls);
    }
    await page.evaluate(() => dispose());
    assert.deepEqual(errors, []);
    await page.close();
    console.log("✓", comparison, calls);
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
