// Deterministic gates let the test unmount between launch and settlement.
// The JS acquisitions deliberately return non-idempotent releases and do no registration.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import * as h from "../../lib/harness.mjs";

h.useRxc(h.rxcSnapshot().path);
h.workspace();
mkdirSync(h.out, { recursive: true });
const dir = mkdtempSync(path.join(h.out, "composition-"));
h.ownModules(dir);
const host = { "host.js": `
window.gates = []; window.log = [];
export const gate = (tag) => { window.log.push("ask " + tag); return new Promise((res, rej) => window.gates.push({ res, rej })); };
export const never = () => new Promise(() => {});
export const note = s => { window.log.push(s); };
`, "host.d.rx": `export fn gate(tag: string): Promise<string> rejects(Error)\nexport fn never(): Promise<void>\nexport fn note(s: string): void\n`,
"host.d.ts": `export declare function gate(tag: string): Promise<string>; export declare function never(): Promise<void>; export declare function note(s: string): void;` };
const app = (child, use, parent = "") => `import { gate, never, note } from "./host.js"
${child}
export default component App() {
  source open := true
  source busy := false
  source saves := 0
  source err := ""
  action setBusy(b: boolean) { busy := b }
  action saved() { saves := saves + 1 }
  action failed(m: string) { err := m }
  action close() { open := false }
  ${parent}
  <main onKeyDown={(e) => { if (e.key == "Escape") { open := false } }}>
    <p id="state">{busy ? "busy" : "idle"} saves {saves} err {err}</p>
    <button id="reopen" onClick={() => { open := true }}>reopen</button>
    <button id="other" disabled={busy}>other</button>
    {if open { ${use} }}
  </main>
}
`;
const Dialog = (body, kind = "action") => kind === "action" ? `component Dialog(props: { busy: (b: boolean) => void; saved: () => void; failed: (m: string) => void }) {
  source local := ""
  action save() { ${body} }
  <div><button id="go" onClick={save}>save</button><i>{local}</i></div>
}` : `component Dialog(props: { busy: (b: boolean) => void; saved: () => void; failed: (m: string) => void }) {
  source local := ""
  <div><button id="go" onClick={() => { ${body} }}>save</button><i>{local}</i></div>
}`;
const USE = `<Dialog busy={setBusy} saved={saved} failed={failed} />`;
const list = body => `import { gate, note } from "./host.js"
type Todo = { id: number; text: string }
component Row(props: { todo: Todo; hide: (id: number) => void; gone: (id: number) => void; failed: (m: string) => void }) {
  action remove() { ${body} }
  <li>{props.todo.text} <button id={props.todo.id == 1 ? "go" : "x"} onClick={remove}>del</button></li>
}
export default component App() {
  source todos: Todo[] := [{ id: 1, text: "one" }, { id: 2, text: "two" }]
  source err := ""
  action hide(id: number) { guess todos := todos.filter(t => t.id != id) }
  action gone(id: number) { todos := todos.filter(t => t.id != id) }
  action failed(m: string) { err := m }
  <div><ul>{for t in todos { <Row todo={t} hide={hide} gone={gone} failed={failed} /> }}</ul><p>err {err}</p></div>
}`;
const rowBody = `let id = props.todo.id; props.hide(id); try { await gate("delete " + id); props.gone(id) } catch (e) { props.failed(e.message) } finally { note("finally") }`;
host["host.js"] += `
window.live = window.opened = window.released = window.ticks = 0;
export const start = () => {
  window.live++; window.opened++;
  return () => { window.live--; window.released++; };
};
export const mount = start;
export const bus = { on: start };
export const plain = () => () => note("unexpected call");
export const boom = () => { throw Error("setup failed"); };
export const tick = () => { if (++window.ticks > 4000) throw Error("test watchdog"); };
export const later = f => { setTimeout(f, 0); };
export const reenter = () => { const stop = start(); window.__dispose(); return stop; };
`;
host["host.d.rx"] += `
export fn start(): cleanup () => void
export fn mount(): cleanup () => void instantiates
export type Bus = { on(): cleanup () => void }
export const bus: Bus
export fn plain(): () => void
export fn boom(): void
export fn tick(): void
export fn later(f: handler () => void): void
export fn reenter(): cleanup () => void
`;
for (const [file, text] of Object.entries(host)) writeFileSync(path.join(dir, file), text);
const settle = page => page.waitForTimeout(50);
const counts = page => page.evaluate(() => [window.live, window.opened, window.released]);
const log = page => page.evaluate(() => window.log);
async function answer(page, failure = false, i = 0) {
  await page.waitForFunction(i => !!window.gates[i], i, { timeout: 2000 });
  await page.evaluate(([i, fail]) => {
    const g = window.gates[i];
    if (fail) g.rej(new Error("boom")); else g.res("ok");
  }, [i, failure]);
  await settle(page);
}
async function close(page) {
  await page.focus("#go");
  await page.keyboard.press("Escape");
  await page.locator("#go").waitFor({ state: "detached", timeout: 2000 });
}
const state = async p => (await p.textContent("#state")).trim();
async function suite(mode) {
  async function run(name, main, drive, error) {
    writeFileSync(path.join(dir, "main.rx"), main);
    const { diags } = h.check(dir, "main.rx", { spa: true });
    assert.deepEqual(diags, [], name + " " + JSON.stringify(diags));
    const r = new h.Runner(dir, "main.rx", true, mode);
    try {
      const p = await r.open(await r.serve({ exposeDispose: true }));
      p.setDefaultTimeout(3000);
      await settle(p);
      await drive(p);
      if (error) assert.ok(r.problems.some(x => x.text.includes(error)), JSON.stringify(r.problems));
      else assert.deepEqual(r.problems, []);
      console.log("✓", mode, name);
    } catch (e) { console.error(mode, name, r.problems.slice(0, 2)); throw e; }
    finally { await r.close(); }
  }
  const save = `onFlush(() => { props.busy(true) })
    try { await gate("save"); local := "late"; props.saved() }
    catch (e) { props.failed(e.message) }
    finally { await gate("release") catch (e) => ""; note("finally"); props.busy(false) }`;
  for (const kind of ["action", "handler"]) for (const fail of [false, true]) {
    await run(`Escape during ${kind}, ${fail ? "failure" : "success"}`, app(Dialog(kind === "handler" ? save.replace('local := "late"; ', "") : save, kind), USE), async p => {
      await p.click("#go");
      await close(p);
      assert.equal(await state(p), "busy saves 0 err");
      await answer(p, fail);
      assert.match(await state(p), /^busy/);
      await answer(p, false, 1);
      assert.equal(await state(p), fail ? "idle saves 0 err boom" : "idle saves 1 err");
      assert.deepEqual(await log(p), ["ask save", "ask release", "finally"]);
      await p.click("#reopen");
      assert.equal(await p.textContent("i"), "");
    });
  }
  await run("optimistic delete", list(rowBody), async p => {
    await p.click("#go");
    await settle(p);
    assert.equal(await p.locator("#go").count(), 0);
    await answer(p);
    assert.equal(await p.locator("#go").count(), 0);
    assert.match(await p.textContent("ul"), /two/);
    assert.deepEqual(await log(p), ["ask delete 1", "finally"]);
  });
  await run("optimistic close", app(`component C(props: { hide: () => void; close: () => void }) {
    action save() { props.hide(); await gate("save") catch (e) => ""; props.close(); note("done") }
    <button id="go" onClick={save}>go</button>
  }`, "<C hide={hide} close={close} />", "action hide() { guess open := false }"), async p => {
    await p.click("#go");
    await settle(p);
    assert.equal(await p.locator("#go").count(), 0);
    await answer(p);
    assert.equal(await p.locator("#go").count(), 0);
    assert.deepEqual(await log(p), ["ask save", "done"]);
  });
  await run("cleanup autosave", app(Dialog('try { await gate("autosave") } catch (e) { props.failed(e.message) }')
    .replace("action save", "effect () { return () => { save() } }\n  action save"), USE), async p => {
    await close(p);
    await answer(p, true);
    assert.equal(await state(p), "idle saves 0 err boom");
    assert.deepEqual(await log(p), ["ask autosave"]);
  });
  await run("parent arrow as child listener", app(
    'component C(props: { run: () => void }) { <button id="go" onClick={props.run}>go</button> }',
    '<C run={() => { await gate("save") catch (e) => ""; saves := saves + 1 }} />'), async p => {
    await p.click("#go");
    await close(p);
    await answer(p);
    assert.equal(await state(p), "idle saves 1 err");
  });
  await run("manual release after root disposal", `import { start, gate, note } from "./host.js"
export default component App() {
  <button id="go" onClick={() => { let stop = start(); try { await gate("save") } catch (e) { note(e.message) }
    finally { await gate("release") catch (e) => ""; stop(); stop(); note("done") } }}>go</button>
}`, async p => {
    await p.click("#go");
    await p.evaluate(() => window.__dispose());
    await answer(p, true);
    assert.deepEqual(await counts(p), [1, 1, 0]);
    await answer(p, false, 1);
    assert.deepEqual(await counts(p), [0, 1, 1]);
    assert.deepEqual(await log(p), ["ask save", "boom", "ask release", "done"]);
  });
  await run("handler keeps release in a source", `import { start } from "./host.js"
export default component App() {
  source stop: (() => void) | null := null
  <button id="toggle" onClick={() => {
    if (stop) { stop(); stop := null } else { let release = start(); stop := () => release }
  }}>toggle</button>
}`, async p => {
    for (const expected of [[1, 1, 0], [0, 1, 1], [1, 2, 1], [0, 2, 2]]) {
      await p.click("#toggle");
      await settle(p);
      assert.deepEqual(await counts(p), expected);
    }
  });
  const resources = (body, setup = "") => `import { start, mount, note, bus, plain, boom, reenter } from "./host.js"
fn factory() { off = mount()
  off }
component C(props: { k: number }) {
  ${setup}
  effect (props.k) { ${body} }
  <p>{props.k}</p>
}
export default component App() {
  source k := 0
  source open := true
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button>
    <button id="close" onClick={() => { open := false }}>close</button>{if open { <C k={k} /> }}</main>
}`;
  await run("setup, factory, method, copied, dropped, ordinary and early releases", resources(`
    start(); bus.on(); let copy = start(); let unused = copy
    let early = start(); if ($0 == 1) { early(); early() }
    let f = plain(); if ($0 == 20) { f() }
    return () => { note("extra"); copy() }`, "first = mount()\n  second = factory()"), async p => {
    assert.deepEqual(await counts(p), [6, 6, 0]);
    for (const [id, expected] of [["k", [5, 10, 5]], ["k", [6, 14, 8]], ["close", [0, 14, 14]]]) {
      await p.click("#" + id);
      await settle(p);
      assert.deepEqual(await counts(p), expected);
    }
    assert.deepEqual(await log(p), ["extra", "extra", "extra"]);
  });
  await run("failed apply", resources("start(); bus.on(); if ($0 == 1) { boom() }"), async p => {
    await p.click("#k");
    await settle(p);
    assert.deepEqual(await counts(p), [0, 4, 4]);
  }, "setup failed");
  await run("reentrant disposal", resources("if ($0 == 1) { reenter() }"), async p => {
    await p.click("#k");
    await settle(p);
    assert.deepEqual(await counts(p), [0, 1, 1]);
  });
  const simple = (decls, markup, top = "") => `import { gate, later, tick, note } from "./host.js"
${top}
export default component App() {
  source n := 0
  source m := 0
  ${decls}
  <main>${markup}<p>{n} {m}</p></main>
}`;
  const read = `let alias = e; let before = e.currentTarget.value
    onFlush(() => { note(e.currentTarget.tagName) })
    await gate("input") catch (x) => ""
    note(before + ":" + alias.currentTarget.value + ":" + e.type)
    let f = () => { note(e.currentTarget.value) }; later(f)`;
  for (const [kind, code] of [
    ["named", simple(`action go(e: any) { ${read} }`, '<input onInput={go} />')],
    ["helper", simple(`action go(e: any) { ${read} }`, '<input onInput={e => { go(e) }} />')],
    ["prop", simple("", `<Field change={(e: any) => { ${read} }} />`,
      "component Field(props: { change: (e: any) => void }) { <input onInput={props.change} /> }")],
  ]) await run("event " + kind, code, async p => {
    await p.fill("input", "before");
    await settle(p);
    await p.evaluate(() => { document.querySelector("input").value = "after"; });
    await answer(p);
    assert.deepEqual((await log(p)).sort(), ["INPUT", "after", "ask input", "before:after:input"]);
  });
  await run("expression listener with nested closure", simple("",
    '<input onInput={e => later(() => { note(e.currentTarget.value) })} />'), async p => {
    await p.fill("input", "text");
    await settle(p);
    assert.deepEqual(await log(p), ["text"]);
  });
  await run("ordinary record field", simple(`action show(data: any) {
    await gate("record") catch (x) => ""
    note(data.currentTarget.value)
  }`, '<button id="go" onClick={() => { show({ currentTarget: { value: "ordinary" } }) }}>go</button>'), async p => {
    await p.click("#go");
    await answer(p);
    assert.deepEqual(await log(p), ["ask record", "ordinary"]);
  });
  for (const [kind, code, ticks] of [
    ["ping-pong", simple("effect (n) { tick(); m := v => v + 1 }\n  effect (m) { tick(); n := v => v + 1 }", ""), 2000],
    ["prop onFlush", simple("", "<C n={n} up={() => { n := v => v + 1 }} />",
      "component C(props: { n: number; up: () => void }) { effect (props.n) { tick(); onFlush(() => { props.up() }) }\n <p>{props.n}</p> }"), 1000],
    ["factory", simple("s = mk()\n  effect (s.n) { tick(); s.bump() }", "{s.n}",
      "fn mk() { source n := 0\n action bump() { n := v => v + 1 }\n { n, bump } }"), 1000],
  ]) await run("bounded feedback " + kind, code, async p => {
    assert.equal(await p.evaluate(() => window.ticks), ticks);
    await settle(p);
    assert.equal(await p.evaluate(() => window.ticks), ticks);
  }, "REACTIVE_FEEDBACK");
  await run("independent flush callbacks", simple("effect () { for (let i of [" + Array(1500).fill(0) +
    "]) { onFlush(() => { tick() }) } }", ""), async p => assert.equal(await p.evaluate(() => window.ticks), 1500));
}
try {
  for (const mode of ["development", "production"]) await suite(mode);
} finally {
  await h.closeBrowser();
  rmSync(dir, { recursive: true, force: true });
}
