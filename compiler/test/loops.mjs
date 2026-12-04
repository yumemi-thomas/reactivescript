// 02 C-3c (2026-12-01): the effect-run breaker. Nine programs the reviews wrote — each accepted by both checkers (C-3
// reads what a module's text shows), each an effect whose apply changes its own input through something C-3 does not
// follow (spec/archive/known-limits-2026-11-29.md: R2 a handler prop and the view's own handler, R3 another module's
// action, R7 a setter JavaScript made and a query client, R11 a dispatch in a helper or an action, R12 a popover's
// `beforetoggle`, and a `handler` word that states what is not so). On eef62e69 every one hangs the tab in Solid's
// production build (the navigation does not reach "load" in 30 s, or the click never returns) and one hangs its
// development build too, with no message. Here each must, in both builds: open, say `EFFECT_LOOP [C-3c]` with the
// effect's module, line and inputs — once when it is stopped and once when the run it is owed loops again — leave the
// page answering, and never reach Solid's own "Potential Infinite Loop Detected" (100,000 flushes later).
// Beside them, what must stay as it is: a countdown that writes its input from a timer, a popover kept in step both ways
// (it converges), an effect run exactly the limit's times in one turn (nothing said), and one run 5,000 times in one turn
// by a burst that is no loop — it is told once, is not stopped, and ends on its last value.
// LOOP_TOOLS=<a checkout> runs another checkout's compiler and runtime (its bench/harness.mjs and workspace) over the same
// programs: the positive control (eef62e69 fails every loop, and the burst's count).
// Needs what bench/run.mjs needs.   node compiler/test/loops.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.LOOP_TOOLS ? path.resolve(process.env.LOOP_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, withDrafts, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.LOOP_TOOLS) workspace();
const root = path.join(ws, "loops"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
/** A program in a folder of its own: its files written, both checkers asked. */
const stage = (name, files) => {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); }
  const r = both(withDrafts(path.join(dir, "main.rx")));
  return check(`${name}: accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`) ? dir : null;
};
/** The page's text, or what stood in the way (a tab that does not answer in 3 s is a hang). */
const text = async (h, page, sel = ".out") => { try { return await Promise.race([h.text(page, sel), sleep(3000).then(() => "<no answer in 3 s>")]); } catch (e) { return `ERR ${String(e.message).slice(0, 120)}`; } };

// what the probes share: an event made, a listener as @reactivescript/std's `on` declares it, a timer
const EV = {
  "ev.js": `export const mkEvent = (t) => new Event(t, { bubbles: true })
export const emit = (el, type) => { el.dispatchEvent(new Event(type)) }
export function on(target, type, f, options) { target.addEventListener(type, f, options); return () => target.removeEventListener(type, f, options) }
export function after(ms, f) { const id = setTimeout(() => f(), ms); return () => clearTimeout(id) }
`,
  "ev.d.rx": `export fn mkEvent(t: string): Event
export fn emit(el: EventTarget, type: string): void
export client fn on<E extends Event = Event>(target: EventTarget, type: string, f: listener(target, type) (e: E) => void, options?: boolean | AddEventListenerOptions): () => void
export fn after(ms: number, f: handler () => void): () => void
`,
};
// [name, the known limit, files, the effect as the error names it, steps, the view when the page rests]
const LOOPS = [
  ["R2-prop-cycle", "R2: a child's effect on a prop calls the handler prop that writes the parent's source", { "main.rx": `component Clamp(props: { value: number; onChange: (v: number) => void }) {
  effect (props.value) { props.onChange($0 + 1) }
  <span>{props.value}</span>
}
export default component App() {
  source n := 0
  <div class="out"><Clamp value={n} onChange={(v: number) => { n := v }} /></div>
}
` }, "main.rx:2, effect (props.value)", [], "2000"],
  ["R2-click", "R2: an effect clicks a button whose own handler writes the effect's input", { "main.rx": `export default component App() {
  source n := 0
  source btn: HTMLButtonElement | null := null
  effect (n, btn) { if ($1 != null) { $1.click() } }
  <div class="out"><button ref={(b: HTMLButtonElement) => { btn := b }} onClick={() => { n := n + 1 }}>{n}</button></div>
}
` }, "main.rx:4, effect (n, btn)", [], "2000"],
  ["R3-imported-action", "R3: an effect on another .rx module's source calls that module's action", { "counter.rx": `export source count := 0
export action bump() { count := count + 1 }
`, "main.rx": `import { count, bump } from "./counter.rx"
export default component App() {
  effect (count) { bump() }
  <div class="out">{count}</div>
}
` }, "main.rx:3, effect (count)", [], "2000"],
  ["R7-js-signal", "R7: a signal JavaScript made, its setter called by an effect on its value", { "sig.js": `import { createSignal } from "solid-js"
export const makeCounter = () => createSignal(0)
`, "sig.d.rx": `export pure fn makeCounter(): [ref number, io (...args: Parameters<import("solid-js").Setter<number>>) => ReturnType<import("solid-js").Setter<number>>]
`, "main.rx": `import { makeCounter } from "./sig.js"
export default component App() {
  [count, setCount] = makeCounter()
  effect (count) { setCount($0 + 1) }
  <div class="out">{count}</div>
}
` }, "main.rx:4, effect (count)", [], "2000"],
  ["R7-setquerydata", "R7: an effect on a query's data writes that query's data through the client", { "api.js": `import { QueryClient } from "@tanstack/solid-query"
export const queryClient = new QueryClient()
export const fetchN = () => Promise.resolve(1)
`, "api.d.ts": `export declare const queryClient: import("@tanstack/solid-query").QueryClient
export declare function fetchN(): Promise<number>
`, "rx-types/@tanstack/solid-query.d.rx": `extend fn useQueryClient instantiates
`, "main.rx": `import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/solid-query"
import { queryClient, fetchN } from "./api.js"
component N() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  qc = useQueryClient()
  effect (q.data) { qc.setQueryData(["n"], ($0 ?? 0) + 1) }
  <p>{q.data}</p>
}
export default component App() {
  <QueryClientProvider client={queryClient}><div class="out">{errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <N /> }} }}</div></QueryClientProvider>
}
` }, "main.rx:6, effect (q.data)", [], "2001"],
  ["R11-js-dispatch", "R11: a listener the apply adds, its event dispatched by a JS helper in the same apply", { ...EV, "main.rx": `import { emit } from "./ev.js"
export default component App() {
  source n := 0
  source el: HTMLElement | null := null
  effect (n, el) {
    if ($1 != null) {
      let ac = new AbortController()
      $1.addEventListener("ping", () => { n := n + 1 }, { signal: ac.signal })
      emit($1, "ping")
      return () => { ac.abort() }
    }
  }
  <div class="out" ref={(e: HTMLElement) => { el := e }}>{n}</div>
}
` }, "main.rx:5, effect (n, el)", [], "2000"],
  ["R11-action-fire", "R11: the event dispatched inside an action of the module the apply calls", { ...EV, "main.rx": `import { on, mkEvent } from "./ev.js"
export default component App() {
  source n := 0
  source el: HTMLElement | null := null
  action fire() { if (el != null) { el.dispatchEvent(mkEvent("ping")) } }
  effect (n, el) {
    if ($1 != null) {
      let off = on($1, "ping", () => { n := n + 1 })
      fire()
      return off
    }
  }
  <div class="out" ref={(e: HTMLElement) => { el := e }}>{n}</div>
}
` }, "main.rx:6, effect (n, el)", [], "2000"],
  ["R12-popover-count", "R12: a popover's beforetoggle, run by the view's own handler, counts", { "main.rx": `export default component App() {
  source open := false
  source n := 0
  source el: HTMLElement | null := null
  effect (open, n, el) { if ($2 != null) { if ($0) { $2.togglePopover() } } }
  <div class="out">
    <button class="t" onClick={() => { open := !open }}>t</button>
    <div popover="manual" ref={(e: HTMLElement) => { el := e }} onBeforeToggle={() => { n := n + 1 }}>pop</div>
    <p>{n}</p>
  </div>
}
` }, "main.rx:5, effect (open, n, el)", [".t", ".t", ".t"], "tpop2000"],
  ["W-false-handler", "a word that states what is not so: `handler` on a callback a microtask delivers (R8's remainder)", { "util.js": `export const nextTick = (f) => { Promise.resolve().then(f) }
`, "util.d.rx": `export fn nextTick(f: handler () => void): void
`, "main.rx": `import { nextTick } from "./util.js"
export default component App() {
  source n := 0
  effect (n) { nextTick(() => { n := n + 1 }) }
  <div class="out">{n}</div>
}
` }, "main.rx:4, effect (n)", [], "2000"],
];
const STOPPED = /EFFECT_LOOP \[C-3c\] .*: its apply ran 1000 times before the page got a turn/, FEEDS = /EFFECT_LOOP \[C-3c\] .*: its apply ran 1000 times again in the turn after it was stopped/, SOLID = /Potential Infinite Loop/;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

for (const [name, what, files, place, clicks, rest] of LOOPS) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  for (const production of [false, true]) {
    const build = production ? "production" : "development", h = new Runner(dir, "main.rx", undefined, { production });
    try {
      const page = await h.open(await h.serve()); await sleep(500);
      for (const c of clicks) { try { await page.click(c, { timeout: 3000 }); } catch (e) { h.problems.push(`click ${c}: ${String(e.message).split("\n")[0]}`); } await sleep(300); }
      const seen = await text(h, page), named = new RegExp(`EFFECT_LOOP \\[C-3c\\] \\S*${esc(place)}: `);
      check(`${name} (${build}): the page opens, answers, and rests at ${rest} — ${what}`, seen === rest, { seen, problems: h.problems.map(p => p.slice(0, 160)) });
      check(`${name} (${build}): EFFECT_LOOP names the effect (${place}), once where it is stopped and once where the run it was owed loops again`, h.problems.length === 2 && STOPPED.test(h.problems[0]) && FEEDS.test(h.problems[1]) && h.problems.every(p => named.test(p)) && !h.problems.some(p => SOLID.test(p)), h.problems);
      // a development build says what the input went from and to; a production build names it only (its value is the user's data)
      check(`${name} (${build}): ${production ? "the inputs are named, their values are not said" : "the input that moved is said with its values"}`, STOPPED.test(h.problems[0] ?? "") && /\(\d+ → \d+\)/.test(h.problems[0]) === !production, h.problems.map(p => p.slice(0, 280)));
    } catch (e) { check(`${name} (${build}): runs`, false, String(e.message ?? e).split("\n").slice(0, 3).join(" ")); }
    await h.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- what is no loop
const CONTROLS = [
  ["ctl-countdown", "a countdown that writes its own input from a timer: 5 → 0, nothing said", { ...EV, "main.rx": `import { after } from "./ev.js"
export default component App() {
  source left := 5
  effect (left) { if ($0 > 0) { return after(50, () => { left := left - 1 }) } }
  <div class="out">{left}</div>
}
` }, async (h, page) => { await sleep(500); return [await text(h, page)]; }, ["0"]],
  ["ctl-popover-controlled", "a popover kept in step both ways (its beforetoggle writes what follows from the event): it converges, nothing said", { "main.rx": `export default component App() {
  source open := false
  source el: HTMLElement | null := null
  effect (open, el) { if ($1 != null) { if ($0) { $1.showPopover() } else { $1.hidePopover() } } }
  <div class="out">
    <button class="t" onClick={() => { open := !open }}>t</button>
    <div popover="manual" ref={(e: HTMLElement) => { el := e }} onBeforeToggle={(e: ToggleEvent) => { open := e.newState == "open" }}>pop</div>
    <p>{open ? "open" : "closed"}</p>
  </div>
}
` }, async (h, page) => { const seen = [await text(h, page)]; for (let i = 0; i < 3; i++) { await page.click(".t", { timeout: 3000 }); await sleep(200); seen.push(await text(h, page)); } return seen; }, ["tpopclosed", "tpopopen", "tpopclosed", "tpopopen"]],
];
for (const [name, what, files, drive, want] of CONTROLS) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  for (const production of [false, true]) {
    const h = new Runner(dir, "main.rx", undefined, { production });
    try {
      const page = await h.open(await h.serve()); await sleep(300);
      const seen = await drive(h, page);
      check(`${name} (${production ? "production" : "development"}): ${what}`, JSON.stringify(seen) === JSON.stringify(want) && !h.problems.length, { seen, problems: h.problems });
    } catch (e) { check(`${name} (${production ? "production" : "development"}): runs`, false, String(e.message ?? e).split("\n").slice(0, 3).join(" ")); }
    await h.close().catch(() => {});
  }
}
// an effect that writes nothing of its own input, run by a burst of microtasks (each a write and a flush of its own: a
// parser handing over rows it already has) — as many times as the limit in one turn, and five times as many
// (re-check 15, AC-1n: a library callback given in a handler writes functionally — the plain write is LATE_CALLBACK_WRITE)
if (!filter || "ctl-burst".includes(filter)) {
  const dir = stage("ctl-burst", { "burst.js": `export const burst = (n, f) => { let p = Promise.resolve(); for (let i = 0; i < n; i++) p = p.then(() => f(i + 1)) }
export const record = (v) => { (window.__seen ??= []).push(v) }
`, "burst.d.rx": `export fn burst(n: number, f: handler (i: number) => void): void
export fn record(v: number): void
`, "main.rx": `import { burst, record } from "./burst.js"
export default component App() {
  source n := 0
  effect (n) { record($0) }
  <div class="out"><button class="k" onClick={() => { burst(1000, (i: number) => { n := _ => i }) }}>k</button><button class="go" onClick={() => { burst(5000, (i: number) => { n := _ => 1000 + i }) }}>go</button>{n}</div>
}
` });
  if (dir) for (const production of [false, true]) {
    const build = production ? "production" : "development", h = new Runner(dir, "main.rx", undefined, { production });
    try {
      const page = await h.open(await h.serve()); await sleep(300);
      const runs = () => page.evaluate(() => `${window.__seen.length} runs, last ${window.__seen.at(-1)}`);
      await page.click(".k"); await sleep(300);
      check(`ctl-burst (${build}): 1,000 runs in one turn are the limit's, and all are made — nothing said`, (await text(h, page)) === "kgo1000" && (await runs()) === "1001 runs, last 1000" && !h.problems.length, { seen: await text(h, page), runs: await runs(), problems: h.problems });
      await page.click(".go"); await sleep(400);
      // the mount's run, the first burst's 1,000, then 1,000 of the second's, and the one it is owed: on its last value
      check(`ctl-burst (${build}): 5,000 runs in one turn — the effect is told once, is not stopped, and ends on its last value`, (await text(h, page)) === "kgo6000" && (await runs()) === "2002 runs, last 6000" && h.problems.length === 1 && STOPPED.test(h.problems[0]) && /main\.rx:4, effect \(n\)/.test(h.problems[0]), { seen: await text(h, page), runs: await runs(), problems: h.problems });
      await page.click(".k"); await sleep(300);
      check(`ctl-burst (${build}): …and it runs as before in the turns after`, (await text(h, page)) === "kgo1000" && (await runs()) === "3002 runs, last 1000" && h.problems.length === 1, { seen: await text(h, page), runs: await runs(), problems: h.problems });
    } catch (e) { check(`ctl-burst (${build}): runs`, false, String(e.message ?? e).split("\n").slice(0, 3).join(" ")); }
    await h.close().catch(() => {});
  }
}

rmSync(root, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed${process.env.LOOP_TOOLS ? ` (tools: ${TOOLS})` : ""}`);
process.exit(fail ? 1 : 0);
