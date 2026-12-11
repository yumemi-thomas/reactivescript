// 06 AC-1l (Simplify S1, 2026-12-11): the newest run wins a place. Round D1 (2026-12-02) measured, in Solid's development
// and production builds (click the slow one, then the fast one 10 ms later), nine ordinary shapes that ended on the older
// click's answer with nothing said — two declared actions writing one source after their `await`; an action and a
// handler; two actions that call one helper; and a handler that awaits and writes nothing itself, calling after its
// `await` an action, a prop's function (from one component or two) or a context's — and refused them (AC-1m:
// TWO_ASYNC_WRITERS, AWAIT_THEN_CALL). Since Simplify S1 a handler that awaits is a run whether it writes or not (AC-1b),
// what it calls after its `await` writes for that run, and a run's write after its `await` is dropped once a writer that
// started after it has written the place (AC-1l (c)): each shape is accepted by both checkers alike as written and ends
// on the last click, in both builds. The shapes that were right stay accepted and right.
//   node compiler/test/async-writers.mjs   (needs what bench/run.mjs needs)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ws, workspace, both, Runner } from "../../bench/harness.mjs";

workspace();
const root = path.join(ws, "async-writers"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return !!ok; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const codes = r => r.diagnostics.map(d => d.code);
const show = r => `crate: ${codes(r.crate).join(",") || "accepted"} / ref: ${codes(r.ref).join(",") || "accepted"} — ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 600)}`;
const LIB = { "search.js": `export const save = (x) => new Promise((r) => setTimeout(() => r(x), x == "slow" ? 300 : 50))\n`, "search.d.rx": `export fn save(x: string): Promise<string>\n` };
const CLICK = `(async () => { document.querySelector(".s").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".f").click() })()`;
const TYPE = `(async () => { const i = document.querySelector(".q"); i.value = "slow"; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); i.value = "fast"; i.dispatchEvent(new Event("input", { bubbles: true })) })()`;
let seq = 0;
const stage = src => { const dir = path.join(root, `p${++seq}`); mkdirSync(dir, { recursive: true }); for (const [f, t] of Object.entries({ ...LIB, "main.rx": src })) writeFileSync(path.join(dir, f), t); return dir; };
/** Both builds: what `.out` shows after the script. */
async function ends(dir, script) {
  const seen = [];
  for (const production of [false, true]) {
    const h = new Runner(dir, "main.rx", undefined, { production });
    try { const page = await h.open(await h.serve()); await sleep(300); await page.evaluate(script); await sleep(700); seen.push(await h.text(page, ".out") + (h.problems.length ? ` [${h.problems.join("; ").slice(0, 160)}]` : "")); }
    finally { await h.close().catch(() => {}); }
  }
  return seen;
}
const lastShows = (seen, want = /fast$/) => seen.length === 2 && seen.every(s => want.test(s));

// ---------------------------------------------------------------- a handler that awaits and writes nothing itself
const HANDLERS = [
  ["an action called after the `await` (one handler, typed twice)", `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  action put(v: string) { shown := v }
  <div class="out"><input class="q" onInput={(e) => { try { let r = await save(e.target.value); put(r) } catch (err) { } }} />{shown}</div>
}
`, TYPE],
  ["a prop's function called after the `await` (one component, typed twice)", `import { save } from "./search.js"
component Box(props: { onResult: (v: string) => void }) {
  <input class="q" onInput={(e) => { try { let r = await save(e.target.value); props.onResult(r) } catch (err) { } }} />
}
export default component App() {
  source shown := "none"
  <div class="out"><Box onResult={(v) => { shown := v }} />{shown}</div>
}
`, TYPE],
  ["a prop's function, from two components", `import { save } from "./search.js"
component A(props: { onDone: (v: string) => void }) {
  <button class="s" onClick={() => { try { let r = await save("slow"); props.onDone(r) } catch (e) { } }}>s</button>
}
component B(props: { onDone: (v: string) => void }) {
  <button class="f" onClick={() => { try { let r = await save("fast"); props.onDone(r) } catch (e) { } }}>f</button>
}
export default component App() {
  source shown := "none"
  <div class="out"><A onDone={(v) => { shown := v }} /><B onDone={(v) => { shown := v }} />{shown}</div>
}
`, CLICK],
  ["a context's function", `import { save } from "./search.js"
context setter: (v: string) => void
component A() {
  set = use setter
  <button class="s" onClick={() => { try { let r = await save("slow"); set(r) } catch (e) { } }}>s</button>
}
component B() {
  set = use setter
  <button class="f" onClick={() => { try { let r = await save("fast"); set(r) } catch (e) { } }}>f</button>
}
export default component App() {
  source shown := "none"
  action put(v: string) { shown := v }
  provide setter = put
  <div class="out"><A /><B />{shown}</div>
}
`, CLICK],
];
// ---------------------------------------------------------------- one source written after an `await` by two families
const TWO = [
  ["two declared actions", `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  action loadA() { try { let r = await save("slow"); shown := r } catch (e) { } }
  action loadB() { try { let r = await save("fast"); shown := r } catch (e) { } }
  <div class="out"><button class="s" onClick={() => loadA()}>s</button><button class="f" onClick={() => loadB()}>f</button>{shown}</div>
}
`],
  ["an action and a handler", `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  action loadA() { try { let r = await save("slow"); shown := r } catch (e) { } }
  <div class="out"><button class="s" onClick={() => loadA()}>s</button><button class="f" onClick={() => { try { let r = await save("fast"); shown := r } catch (e) { } }}>f</button>{shown}</div>
}
`],
  ["two actions that call one helper after their `await`", `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  action put(v: string) { shown := v }
  action loadA() { try { let r = await save("slow"); put(r) } catch (e) { } }
  action loadB() { try { let r = await save("fast"); put(r) } catch (e) { } }
  <div class="out"><button class="s" onClick={() => loadA()}>s</button><button class="f" onClick={() => loadB()}>f</button>{shown}</div>
}
`],
];
const ONE = `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  action loadShown(which: string) { try { let r = await save(which); shown := r } catch (e) { } }
  <div class="out"><button class="s" onClick={() => loadShown("slow")}>s</button><button class="f" onClick={() => loadShown("fast")}>f</button>{shown}</div>
}
`;
for (const [what, src, script] of [...HANDLERS, ...TWO.map(([w, s]) => [w, s, CLICK]), ["one action, called from each place with what tells them apart", ONE, CLICK]]) {
  const dir = stage(src), r = both(path.join(dir, "main.rx"));
  if (!check(`accepted by both, as written: ${what}`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r))) continue;
  const seen = await ends(dir, script);
  check(`…and the last click shows, in both builds: ${seen.join("  ")}`, lastShows(seen), seen);
}

// ---------------------------------------------------------------- what stays accepted, and right
const KEPT = [
  ["handlers in two components writing one module source (one family: the handlers)", `import { save } from "./search.js"
source shown := "none"
component A() {
  <button class="s" onClick={() => { try { let r = await save("slow"); shown := r } catch (e) { } }}>s</button>
}
component B() {
  <button class="f" onClick={() => { try { let r = await save("fast"); shown := r } catch (e) { } }}>f</button>
}
export default component App() {
  <div class="out"><A /><B />{shown}</div>
}
`, CLICK, /fast$/],
  ["a declared action that calls a prop's function after its `await`", `import { save } from "./search.js"
component Box(props: { onResult: (v: string) => void }) {
  action find(q: string) { try { let r = await save(q); props.onResult(r) } catch (err) { } }
  <input class="q" onInput={(e) => find(e.target.value)} />
}
export default component App() {
  source shown := "none"
  <div class="out"><Box onResult={(v) => { shown := v }} />{shown}</div>
}
`, TYPE, /fast$/],
  ["two actions writing one source functionally (every run's lands)", `import { save } from "./search.js"
export default component App() {
  source log: string[] := []
  action loadA() { try { let r = await save("slow"); log := v => [...v, r] } catch (e) { } }
  action loadB() { try { let r = await save("fast"); log := v => [...v, r] } catch (e) { } }
  <div class="out"><button class="s" onClick={() => loadA()}>s</button><button class="f" onClick={() => loadB()}>f</button>{log.join(",")}</div>
}
`, CLICK, /fast,slow$/],
  ["two actions writing their own keys of one record", `import { save } from "./search.js"
export default component App() {
  source done: { a: string; b: string } := { a: "", b: "" }
  action loadA() { try { let r = await save("slow"); done.a := r } catch (e) { } }
  action loadB() { try { let r = await save("fast"); done.b := r } catch (e) { } }
  <div class="out"><button class="s" onClick={() => loadA()}>s</button><button class="f" onClick={() => loadB()}>f</button>{done.a}/{done.b}</div>
}
`, CLICK, /slow\/fast$/],
  ["a handler that awaits and calls an action before its `await`", `import { save } from "./search.js"
export default component App() {
  source busy := false
  action start() { busy := true }
  <div class="out"><button class="s" onClick={() => { start(); try { let r = await save("slow") } catch (e) { } }}>s</button><button class="f">f</button>{String(busy)}</div>
}
`, CLICK, /true$/],
];
for (const [what, src, script, want] of KEPT) {
  const dir = stage(src), r = both(path.join(dir, "main.rx"));
  if (!check(`accepted by both: ${what}`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r))) continue;
  const seen = await ends(dir, script);
  check(`…and right, in both builds: ${seen.join("  ")}`, lastShows(seen, want), seen);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
