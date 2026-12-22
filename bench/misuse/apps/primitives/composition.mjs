// Deterministic gates let the test unmount between launch and settlement.
// The JS acquisitions deliberately return non-idempotent releases and do no registration.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import path from "node:path";
import * as h from "../../lib/harness.mjs";

// The engine is RX_BROWSER's (chromium by default, firefox, webkit: Playwright's builds; its WebKit is not Safari).
// Playwright's WebKit has no `scheduler.postTask`: its runs are the fallback ones, and the "without postTask" copies of
// a check are not run again there.
const POST_TASK = h.engine !== "webkit";
// A WebSocket server of the suite's own (RFC 6455, unfragmented text frames under 126 bytes, which is all it sends): on
// a client's message `n`, it sends the frames "1" … "n" at once, as a server replaying a log does.
const wsServer = createServer();
wsServer.on("upgrade", (rq, sock) => {
  const accept = createHash("sha1").update(rq.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  sock.on("error", () => {});
  sock.on("data", d => {
    if ((d[0] & 0x0f) === 8) { sock.end(Buffer.from([0x88, 0])); return; }
    const len = d[1] & 0x7f, mask = d.subarray(2, 6), n = +Buffer.from(d.subarray(6, 6 + len).map((x, i) => x ^ mask[i % 4])).toString();
    const frames = []; for (let i = 1; i <= n; i++) { const b = Buffer.from(String(i)); frames.push(Buffer.from([0x81, b.length]), b); }
    sock.write(Buffer.concat(frames));
  });
});
await new Promise(r => wsServer.listen(0, "127.0.0.1", r));
const wsPort = wsServer.address().port;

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
  action saved() { saves := v => v + 1 }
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
export const tick = () => { window.first ??= performance.now(); window.last = performance.now(); if (++window.ticks > 5e6) throw Error("test watchdog"); };
export const burst = (n, f) => { const c = new MessageChannel(); c.port1.onmessage = e => { f(e.data); if (e.data === n) c.port1.close(); }; for (let i = 1; i <= n; i++) c.port2.postMessage(i); };
export const cached = async i => i;
export const list = n => Array.from({ length: n }, (_, i) => i + 1);
export const later = f => { setTimeout(f, 0); };
export const reenter = () => { const stop = start(); window.__dispose(); return stop; };
export const spin = ms => { const t = performance.now(); while (performance.now() - t < ms) {} };
export const workerBurst = (n, f) => { const w = new Worker(URL.createObjectURL(new Blob(["onmessage = e => { for (let i = 1; i <= e.data; i++) postMessage(i) }"], { type: "text/javascript" }))); w.onmessage = e => { f(e.data); if (e.data === n) w.terminate(); }; w.postMessage(n); };
export const socket = (n, f) => { const ws = new WebSocket("ws://127.0.0.1:" + new URLSearchParams(location.search).get("ws")); ws.onmessage = e => { f(+e.data); if (+e.data === n) ws.close(); }; ws.onopen = () => ws.send(String(n)); };
// an unrelated click, as the page saw it: when its handler ran and the next frame came (epoch ms, against Node's clock)
export const mark = () => { const at = performance.timeOrigin + performance.now(); window.click ??= { handled: at }; requestAnimationFrame(() => { window.click.painted ??= performance.timeOrigin + performance.now(); }); };
// an ordinary task the page asks for as a burst starts, due in 300 ms: how late it comes
export const timer = () => { const t0 = performance.now(); setTimeout(() => { window.timerLate = performance.now() - t0 - 300; }, 300); };
export const listen = (sel, type, f) => { const el = document.querySelector(sel); el.addEventListener(type, f); return () => el.removeEventListener(type, f); };
export const lockScroll = () => { document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = ""; }; };
export const focus = s => { document.querySelector(s)?.focus(); };
`;
host["host.d.rx"] += `
export fn start(): cleanup () => void
export fn mount(): cleanup () => void instantiates
export type Bus = { on(): cleanup () => void }
export const bus: Bus
export fn plain(): () => void
export fn boom(): void
export fn tick(): void
export fn burst(n: number, f: handler (i: number) => void): void
export fn cached(i: number): Promise<number>
export pure fn list(n: number): number[]
export fn later(f: handler () => void): void
export fn reenter(): cleanup () => void
export fn spin(ms: number): void
export fn workerBurst(n: number, f: handler (i: number) => void): void
export fn socket(n: number, f: handler (i: number) => void): void
export fn mark(): void
export fn timer(): void
export fn listen(sel: string, type: string, f: handler () => void): cleanup () => void
export fn lockScroll(): cleanup () => void
export fn focus(s: string): void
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
  async function run(name, main, drive, error, init) {
    writeFileSync(path.join(dir, "main.rx"), main);
    const { diags } = h.check(dir, "main.rx", { spa: true });
    assert.deepEqual(diags, [], name + " " + JSON.stringify(diags));
    const r = new h.Runner(dir, "main.rx", true, mode);
    try {
      const p = await r.open(await r.serve({ exposeDispose: true }), "/?ws=" + wsPort);
      p.setDefaultTimeout(3000);
      // a page without `scheduler.postTask` (Safari, Firefox before 142, Playwright's WebKit): the runtime then uses no
      // postTask at all (its turns are a timer and a message in any case; its paced runs fall back to MessageChannel)
      if (init) { await p.addInitScript(init); await p.reload(); await p.waitForFunction(() => window.__mounted, null, { timeout: 10000 }); }
      await settle(p);
      await drive(p);
      if (error) assert.ok(r.problems.some(x => typeof error === "string" ? x.text.includes(error) : error.test(x.text)), JSON.stringify(r.problems));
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
  const simple = (decls, markup, top = "") => `import { gate, later, tick, note, burst, cached, list, start, bus, spin, workerBurst, socket, mark, timer, listen, lockScroll, focus } from "./host.js"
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
  // C-3 (2026-12-17, review fixes): a loop blocks the page for about a second, runs throttled (a task per run) for about
  // another, and is stopped. Development Solid's own guard may stop a synchronous loop first (a ping-pong, or an action
  // an effect launches, which the runtime closes at once, DV-35); either way it stops, and stays stopped. "Stopped" is
  // 600 ms without a run: the throttled second can pause for ≈200 ms (a collection after ≈700,000 actions).
  const factory = "fn mk() { source n := 0\n action bump() { n := v => v + 1 }\n { n, bump } }";
  writeFileSync(path.join(dir, "main.rx"), simple("s = mk()\n  effect (s.n) { tick(); s.bump() }", "{s.n}", factory));
  assert.deepEqual(h.check(dir, "main.rx", { spa: true }).diags.map(d => d.code), ["EFFECT_WRITES_OWN_SOURCE"]);
  for (const [kind, code, error] of [
    ["ping-pong", simple("effect (n) { tick(); m := v => v + 1 }\n  effect (m) { tick(); n := v => v + 1 }", ""), mode === "development" ? /REACTIVE_FEEDBACK|Potential Infinite Loop/ : /REACTIVE_FEEDBACK/],
    ["prop onFlush", simple("", "<C n={n} up={() => { n := v => v + 1 }} />",
      "component C(props: { n: number; up: () => void }) { effect (props.n) { tick(); onFlush(() => { props.up() }) }\n <p>{props.n}</p> }"), /REACTIVE_FEEDBACK/],
    // an instance's action, called through props; called where the instance is made, the checker refuses it (below)
    ["factory", simple("s = mk()", "<C n={s.n} up={s.bump} />",
      factory + "\ncomponent C(props: { n: number; up: () => void }) { effect (props.n) { tick(); props.up() }\n <p>{props.n}</p> }"), mode === "development" ? /REACTIVE_FEEDBACK|Potential Infinite Loop/ : /REACTIVE_FEEDBACK/],
  ]) await run("bounded feedback " + kind, code, async p => {
    await p.waitForFunction(() => window.last && performance.now() - window.last > 600, null, { timeout: 8000, polling: 100 });
    const [ticks, ms] = await p.evaluate(() => [window.ticks, window.last - window.first]);
    assert.ok(ticks > 1000, kind + " " + ticks);
    await p.waitForTimeout(500);
    assert.equal(await p.evaluate(() => window.ticks), ticks);
    assert.ok(ms < 4000, kind + " ran " + ms + " ms");
  }, error);
  // Finite bursts the browser hands out task by task, and a chain of cached awaits, finish; the page answers meanwhile.
  for (const [kind, body, n] of [
    ["1,500 MessageChannel tasks", "burst(1500, i => { n := i })", 1500],
    ["1,500 WebSocket frames", "socket(1500, i => { n := i })", 1500],
    ["1,500 cached awaits", "for (let i of list(1500)) { let x = await cached(i) catch (e) => 0; onFlush(() => { n := x }) }", 1500],
  ]) await run("finite burst " + kind, simple("effect (n) { tick() }", `<button id="go" onClick={() => { ${body} }}>go</button><button id="other" onClick={() => { m := v => v + 1 }}>other</button>`), async p => {
    await p.click("#go");
    await p.waitForFunction(n => document.querySelector("p").textContent.trim() === n + " 0", n, { timeout: 10000 });
    await p.click("#other");
    await settle(p);
    assert.equal((await p.textContent("p")).trim(), n + " 1");
  });
  // C-3 (review fixes 2026-12-17): at 1 ms of work per update, a finite burst outlasts the second the guard allows a
  // blocked page; the runs that follow are throttled to a task each, so the burst finishes and the page answers — also
  // without `scheduler.postTask`, where the guard's turns are MessageChannel messages, behind the burst's own.
  //
  // (2026-12-17, remaining fixes) What the page answers is measured in the page. The unrelated click is real input at the
  // button's place, dispatched 300 ms into the burst: its handler must run within 1 s of the dispatch (measured: ≤3 ms
  // Chromium, ≤100 ms Firefox, ≤50 ms WebKit). Playwright's own `click` first checks the button through the page's main
  // thread, a task queued behind the burst — the ≈2.8 s eval/results/review-fixes-2026-12-17 measured was that, not the
  // page. An ordinary timer the page asks for as the burst starts must come less than 2.2 s late: before the guard's
  // turns were ordinary tasks, a `postTask` page let it wait behind the whole burst (≈2.73 s in Chromium, and in
  // Firefox behind a WebSocket's frames); now ≤1.4 s (eval/results/remaining-fixes-2026-12-17, resp2.mjs).
  const NO_POST_TASK = "if (globalThis.Scheduler) delete Scheduler.prototype.postTask";
  for (const init of POST_TASK ? [null, NO_POST_TASK] : [null]) for (const [kind, body, n] of [
    ["3,000 MessageChannel tasks at 1 ms", "burst(3000, i => { n := i })", 3000],
    ["3,000 worker messages at 1 ms", "workerBurst(3000, i => { n := i })", 3000],
    ["3,000 WebSocket frames at 1 ms", "socket(3000, i => { n := i })", 3000],
    ["1,500 cached awaits at 1 ms", "for (let i of list(1500)) { let x = await cached(i) catch (e) => 0; onFlush(() => { n := x }) }", 1500],
  ]) await run(`slow burst ${kind}${init ? " without postTask" : ""}`, simple("effect (n) { spin(1) }", `<button id="go" onClick={() => { timer(); ${body} }}>go</button><button id="other" onClick={() => { mark(); m := v => v + 1 }}>other</button>`), async p => {
    assert.equal(await p.evaluate(() => typeof globalThis.scheduler?.postTask === "function"), POST_TASK && !init, "postTask " + (POST_TASK && !init ? "present" : "absent"));
    const at = async sel => { const b = await p.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const go = await at("#go"), other = await at("#other");
    await p.mouse.click(...go);
    await p.waitForTimeout(300);
    const sent = Date.now();
    await p.mouse.click(...other);
    await p.waitForFunction(n => document.querySelector("p").textContent.trim() === n + " 1", n, { timeout: 30000, polling: 50 });
    await p.waitForFunction(() => window.timerLate !== undefined && window.click?.painted, null, { timeout: 10000, polling: 50 });
    const { click, timerLate } = await p.evaluate(() => ({ click: window.click, timerLate: window.timerLate }));
    assert.ok(click.handled - sent < 1000, `the unrelated click's handler ran ${Math.round(click.handled - sent)} ms after it was dispatched`);
    assert.ok(timerLate < 2200, `an ordinary timer came ${Math.round(timerLate)} ms late`);
    await p.click("#other");
    await settle(p);
    assert.equal((await p.textContent("p")).trim(), n + " 2");
  }, undefined, init);
  // C-3: a keyed child that remakes its own effect is the same loop, through onFlush, a cached await, a callback, or
  // onSettled; it is stopped within a few seconds and stays stopped (the error is the effect's: with no <Errored>, Solid
  // halts the page, as for any uncaught effect error).
  const remount = (kChild, view = '{if shown { <K key={n} up={() => { n := v => v + 1 }} /> }}') => simple(`source shown := false`,
    `<button id="t" onClick={() => { shown := true }}>go</button><button id="other" onClick={() => { m := v => v + 1 }}>other</button>${view}`,
    `component K(props: { up: () => void }) { ${kChild}\n  <i>k</i> }`);
  for (const init of mode === "production" && POST_TASK ? [null, NO_POST_TASK] : [null]) for (const [kind, code] of [
    ["onFlush", remount("effect () { tick(); onFlush(() => { props.up() }) }")],
    ["cached await", remount("action go() { try { let x = await cached(1); tick(); props.up() } catch (e) {} }\n  effect () { go() }")],
    ["callback", remount("effect () { tick(); props.up() }")],
    ["onSettled", remount("effect () { onSettled(() => { tick(); props.up() }) }")],
  ]) await run(`bounded keyed remount via ${kind}${init ? " without postTask" : ""}`, code, async p => {
    await p.click("#t");
    await p.waitForFunction(() => window.last && performance.now() - window.last > 600, null, { timeout: 8000, polling: 100 });
    const [ticks, ms] = await p.evaluate(() => [window.ticks, window.last - window.first]);
    assert.ok(ticks > 1000, kind + " " + ticks);
    assert.ok(ms < 4000, kind + " ran " + ms + " ms");
    await p.waitForTimeout(500);
    assert.equal(await p.evaluate(() => window.ticks), ticks, kind + " stays stopped");
  }, mode === "development" ? /REACTIVE_FEEDBACK|Potential Infinite Loop/ : /REACTIVE_FEEDBACK/, init);
  // EF-5a (review fixes 2026-12-17): a listener an effect registers owns what it starts, even when another effect's run
  // makes it fire at once (`focus()`): the lock stays until blur releases it, through typing and that effect's reruns.
  await run("focus lock kept by its listener", `import { listen, lockScroll, focus } from "./host.js"
export default component App() {
  source query := ""
  source unlock: { run: (() => void) | null } := { run: null }
  source opened := 0
  effect () {
    listen("#box", "focus", () => { let release = lockScroll(); unlock := { run: () => { release() } } })
    listen("#box", "blur", () => { if (unlock.run) { unlock.run() } })
  }
  effect changes (opened, query) { if ($1 == "") { focus("#box") } }
  <div><button id="open" onClick={() => { opened := v => v + 1 }}>search</button><input id="box" onInput={e => { query := e.currentTarget.value }} /><p>{query}</p></div>
}`, async p => {
    const lock = () => p.evaluate(() => document.body.style.overflow || "scrolls");
    await p.click("#open");
    await settle(p);
    assert.equal(await lock(), "hidden");
    await p.keyboard.type("a");
    await settle(p);
    assert.equal(await lock(), "hidden", "typing reruns the focusing effect, which does not own the lock");
    await p.evaluate(() => document.activeElement.blur());
    await settle(p);
    assert.equal(await lock(), "scrolls");
  });
  // DV-35: an action an effect launches holds its own writes, not the next unrelated one.
  await run("action launched from an effect", simple(`action save(v: number) { try { await gate("save " + v) } catch (e) {} }
  effect changes (n) { save($0) }`, '<button id="go" onClick={() => { n := 1 }}>go</button><button id="other" onClick={() => { m := v => v + 1 }}>other</button>'), async p => {
    await p.click("#go");
    await settle(p);
    await p.click("#other");
    await settle(p);
    assert.equal((await p.textContent("p")).trim(), "1 1");
    await answer(p);
    assert.equal((await p.textContent("p")).trim(), "1 1");
  });
  // EF-5a: every acquisition an apply makes, through whatever callback, is the run's; none is left after closing.
  await run("acquisitions through callbacks", simple(`effect (n) { list(2).forEach(i => { start() }); if ($0 > 0) { bus.on() }; let r = list(1).map(i => start()) }`,
    '<button id="go" onClick={() => { n := v => v + 1 }}>go</button>'), async p => {
    assert.deepEqual(await counts(p), [3, 3, 0]);
    await p.click("#go");
    await settle(p);
    assert.deepEqual(await counts(p), [4, 7, 3]);
    await p.evaluate(() => window.__dispose());
    await settle(p);
    assert.deepEqual(await counts(p), [0, 7, 7]);
  });
  await run("independent flush callbacks", simple("effect () { for (let i of [" + Array(1500).fill(0) +
    "]) { onFlush(() => { tick() }) } }", ""), async p => assert.equal(await p.evaluate(() => window.ticks), 1500));
}
console.log(`# ${h.engine}`);
try {
  for (const mode of (process.env.MODES ?? "development,production").split(",")) await suite(mode);
} finally {
  await h.closeBrowser();
  wsServer.close();
  rmSync(dir, { recursive: true, force: true });
}
