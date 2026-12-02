// 06 AC-1l (2026-12-02, re-check 12's N12-1; one rule since round C1, re-check 13's N13-1…N13-4): the run that started
// last writes. A search box written as an action per keystroke (p42), as a handler that awaits (q02), or as an effect
// whose callback writes the results (p41) showed the older query's answer when it landed last, in both builds, with
// nothing said — and round A's rule held only for a write of the run's own answer: a later run's constant (a cleared
// box, "no results"), its `catch` value, the answer through a fn, a helper action or a path, and a later run that writes
// nothing at all still let the older answer land. Here each must end on what the last run says, in Solid's development and
// production builds. Beside them, what must land as before: functional writes (a count, a list appended to: every run's
// lands, whatever order they land in), and paths a run's own values choose (two rows saved at once). A plain write that
// reads its own source after an `await` (`likes := likes + 1`: three quick clicks counted one, N13-4) is refused by both
// checkers, with the functional write printed; pasted, it counts three.
// RACES_TOOLS=<a checkout> runs another checkout's compiler and runtime over the same programs: the positive control
// (c373472e ends N13-1…N13-3 on the older answer and accepts N13-4; 5c259e78 ends row-handlers and two-buttons on the
// older click). Needs what bench/run.mjs needs.
//   node compiler/test/races.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.RACES_TOOLS ? path.resolve(process.env.RACES_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.RACES_TOOLS) workspace();
const root = path.join(ws, "races"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
const stage = (name, files) => {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(path.join(dir, f), text);
  const r = both(path.join(dir, "main.rx"));
  return check(`${name}: accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`) ? dir : null;
};
// the first query answers in 300 ms, the second in 50: the older answer lands last
const SEARCH = {
  "search.js": `export const search = (q) => new Promise((r) => setTimeout(() => r(["answer to " + q]), q.length == 1 ? 300 : 50))
export const searchLater = (q, done) => { setTimeout(() => done(["answer to " + q]), q.length == 1 ? 300 : 50) }
export const save = (x) => new Promise((r) => setTimeout(() => r(x), x == "slow" ? 300 : 50))
export const fails = (x) => new Promise((r, no) => setTimeout(() => x == "bad" ? no(new Error("rejected")) : r("saved " + x), x == "bad" ? 50 : 300))
export const delay = (ms) => new Promise((r) => setTimeout(r, ms))
`,
  "search.d.rx": `export fn search(q: string): Promise<string[]>
export fn searchLater(q: string, done: handler (r: string[]) => void): void
export fn save(x: string): Promise<string>
export fn fails(x: string): Promise<string>
export fn delay(ms: number): Promise<void>
`,
};
// two keystrokes 10 ms apart, as the review typed them
const TYPE = `(async () => { const i = document.querySelector(".q"); i.value = "a"; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); i.value = "ap"; i.dispatchEvent(new Event("input", { bubbles: true })) })()`;
const CLEAR = `(async () => { const i = document.querySelector(".q"); i.value = "a"; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })) })()`;
const THRICE = `(() => { const b = document.querySelector(".b"); b.click(); b.click(); b.click() })()`;
const BOTH = `(async () => { document.querySelector(".s").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".f").click() })()`;
// a search box whose action is `find` (its body given), the box writing q and calling it
const box = (body, extra = "", shown = "{results.join(\",\")}") => ({ ...SEARCH, "main.rx": `import { search } from "./search.js"
${extra}export default component App() {
  source q := ""
  source results: string[] := []
  source state: { results: string[] } := { results: [] }
  action find(s: string) {
    try {
${body}
    } catch (e) { }
  }
  <div class="out"><input class="q" value={q} onInput={(e) => { let v = e.target.value; q := v; find(v) }} />{q}: ${shown}</div>
}
` });
const clicks = (decl, body, shown) => ({ ...SEARCH, "main.rx": `import { save, fails, delay } from "./search.js"
export default component App() {
${decl}
  action add(x: string) {
${body}
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button><button class="b" onClick={() => { add("bad") }}>b</button>${shown}</div>
}
` });
// [name, what, files, the page's script, the frame it ends on]
const CASES = [
  ["action-race", "an action per keystroke that writes what it awaited (p42)", { ...SEARCH, "main.rx": `import { search } from "./search.js"
export default component App() {
  source q := ""
  source results: string[] := []
  action find(s: string) {
    try {
      let r = await search(s)
      results := r
    } catch (e) { }
  }
  <div class="out"><input class="q" value={q} onInput={(e) => { let v = e.target.value; q := v; find(v) }} />{q}: {results.join(",")}</div>
}
` }, TYPE, "ap: answer to ap"],
  ["action-race-field", "the same, writing a field of the answer", { ...SEARCH, "main.rx": `import { search } from "./search.js"
export default component App() {
  source q := ""
  source n := 0
  action find(s: string) {
    try {
      let r = await search(s)
      n := r.length + s.length
    } catch (e) { }
  }
  <div class="out"><input class="q" value={q} onInput={(e) => { let v = e.target.value; q := v; find(v) }} />{q}: {n}</div>
}
` }, TYPE, "ap: 3"],
  ["effect-callback-race", "an effect whose `handler` callback writes the results (p41)", { ...SEARCH, "main.rx": `import { searchLater } from "./search.js"
export default component App() {
  source q := ""
  source results: string[] := []
  effect (q) { if ($0 != "") { searchLater($0, (r) => { results := r }) } }
  <div class="out"><input class="q" value={q} onInput={(e) => { q := e.target.value }} />{q}: {results.join(",")}</div>
}
` }, TYPE, "ap: answer to ap"],
  ["appended", "two runs that append what they awaited, functionally: both land, the later first", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source saved: string[] := []
  action add(x: string) {
    try {
      let r = await save(x)
      saved := v => [...v, r]
    } catch (e) { }
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button>{saved.join(",")}</div>
}
` }, BOTH, "sffast,slow"],
  ["counted", "two runs that count after their awaits, functionally: both land", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source n := 0
  action add(x: string) {
    try {
      let r = await save(x)
      n := v => v + r.length
    } catch (e) { }
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button>{n}</div>
}
` }, BOTH, "sf8"],
  ["with-another-source", "a write of an answer that reads another source too: the older run's is dropped (round C1: whatever the value)", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source tag := "#"
  source last := ""
  action add(x: string) {
    try {
      let r = await save(x)
      last := tag + r
    } catch (e) { }
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button>{last}</div>
}
` }, BOTH, "sf#fast"],
  // re-check 13, N13-1: a handler that awaits is an action (AC-1b), its runs numbered as a declared one's
  ["handler-race", "a handler that awaits and writes the results (q02)", { ...SEARCH, "main.rx": `import { search } from "./search.js"
export default component App() {
  source results: string[] := []
  <div class="out"><input class="q" onInput={(e) => { try { let r = await search(e.target.value); results := r } catch (err) { } }} />{results.join(",")}</div>
}
` }, TYPE, "answer to ap"],
  // re-check 14, F1: every handler that awaits is judged with every other (rule (a) across handlers): a row's button and
  // another row's, two buttons written apart — the click that started last shows; a component's own state is its own
  ["row-handlers", "a list's rows, each a handler that awaits and writes the panel: click the slow row, then the fast (s05c)", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source users: string[] := ["slow", "fast"]
  source shown := "none"
  <div class="out">{for u in users { <button class={u} onClick={() => { try { let r = await save(u); shown := r } catch (e) { } }}>{u}</button> }}{shown}</div>
}
` }, `(async () => { document.querySelector(".slow").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".fast").click() })()`, "slowfastfast"],
  ["two-buttons", "two buttons written apart, each a handler that awaits and writes one source (s05)", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  <div class="out"><button class="s" onClick={() => { try { let r = await save("slow"); shown := r } catch (e) { } }}>s</button><button class="f" onClick={() => { try { let r = await save("fast"); shown := r } catch (e) { } }}>f</button>{shown}</div>
}
` }, BOTH, "sffast"],
  // AC-1l (c) (re-check 15's F-B): a later writer that does not await orders the place — a clear button, a reset action
  ["clear-after-load", "a slow load, then a clear button that does not await (r15 p05)", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  <div class="out"><button class="s" onClick={() => { try { let r = await save("slow"); shown := r } catch (e) { } }}>s</button><button class="f" onClick={() => { shown := "cleared" }}>f</button>{shown}</div>
}
` }, BOTH, "sfcleared"],
  ["action-reset", "an action that awaits, then a reset action that does not (r15 p06)", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  action fetchIt() { try { let r = await save("slow"); shown := r } catch (e) { } }
  action reset() { shown := "cleared" }
  <div class="out"><button class="s" onClick={() => { fetchIt() }}>s</button><button class="f" onClick={() => { reset() }}>f</button>{shown}</div>
}
` }, BOTH, "sfcleared"],
  ["reset-then-load", "a reset, then a load: the load started last, and lands", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source shown := "none"
  <div class="out"><button class="f" onClick={() => { shown := "cleared" }}>f</button><button class="s" onClick={() => { try { let r = await save("slow"); shown := r } catch (e) { } }}>s</button>{shown}</div>
}
` }, `(async () => { document.querySelector(".f").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".s").click() })()`, "fsslow"],
  ["row-handlers-own-keys", "the rows' handlers writing each its own key: both land", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source users: string[] := ["slow", "fast"]
  source done: Record<string, string> := { slow: "", fast: "" }
  <div class="out">{for u in users { <button class={u} onClick={() => { try { let r = await save(u); done[u] := r } catch (e) { } }}>{u}</button> }}{done.slow},{done.fast}</div>
}
` }, `(async () => { document.querySelector(".slow").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".fast").click() })()`, "slowfastslow,fast"],
  ["instances-own-state", "two instances of one component, each a handler that awaits writing its own source: both land", { ...SEARCH, "main.rx": `import { save } from "./search.js"
component Box(props: { x: string }) {
  source mine := "none"
  <span><button class={props.x} onClick={() => { try { let r = await save(props.x); mine := r } catch (e) { } }}>{props.x}</button>{mine};</span>
}
export default component App() {
  <div class="out"><Box x="slow" /><Box x="fast" /></div>
}
` }, `(async () => { document.querySelector(".slow").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".fast").click() })()`, "slowslow;fastfast;"],
  // N13-2: a later run's constant, its "no results", its catch value
  ["cleared", "the box cleared while the first query is out: a constant the later run wrote (q05)", box(`      if (s == "") { results := [] } else { let r = await search(s); results := r }`), CLEAR, ":"],
  ["cleared-early-return", "the box cleared, the later run writing nothing at all: the older answer is still dropped", box(`      if (s == "") { return }
      let r = await search(s)
      results := r`), CLEAR, ":"],
  ["no-results", "a later run's \"no results\" branch (q55)", box(`      let r = await search(s)
      if (r.length == 0 || s == "ap") { results := ["no results"] } else { results := r }`), TYPE, "ap: no results"],
  ["catch-value", "a later run's failure, written in its catch (q13)", clicks(`  source message := "idle"`, `    try { let r = await fails(x); message := r } catch (e) { message := "error: " + String(e) }`, "{message}"), `(async () => { document.querySelector(".s").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".b").click() })()`, "sfberror: Error: rejected"],
  // N13-3: the answer through a fn, a helper action, a path, a closure the run calls
  ["through-fn", "the answer through a fn of the module (q03b)", box(`      let r = await search(s)
      results := top(r)`, "fn top(xs: string[]): string[] => xs.slice(0, 1)\n"), TYPE, "ap: answer to ap"],
  ["helper-action", "the write moved into a helper action (q12)", { ...SEARCH, "main.rx": `import { search } from "./search.js"
export default component App() {
  source q := ""
  source results: string[] := []
  action show(xs: string[]) { results := xs }
  action find(s: string) { try { let r = await search(s); show(r) } catch (e) { } }
  <div class="out"><input class="q" value={q} onInput={(e) => { let v = e.target.value; q := v; find(v) }} />{q}: {results.join(",")}</div>
}
` }, TYPE, "ap: answer to ap"],
  ["path-write", "the answer kept in a record source, by a path (q01)", box(`      let r = await search(s)
      state.results := r`, "", "{state.results.join(\",\")}"), TYPE, "ap: answer to ap"],
  ["closure-write", "the write in a closure the run calls", box(`      let put = (xs: string[]) => { results := xs }
      let r = await search(s)
      put(r)`), TYPE, "ap: answer to ap"],
  // what must land: a functional count over three quick clicks (q40b, N13-4's fix), and paths a run's own values choose
  ["functional-likes", "three quick clicks, each counted functionally after an await (q40b): 3", clicks(`  source likes := 0`, `    try { await delay(50); likes := v => v + 1 } catch (e) { }`, "{likes}"), THRICE, "sfb3"],
  ["rows-saved", "two rows saved at once, each written at its own key: both land", clicks(`  source done: Record<string, boolean> := { slow: false, fast: false }`, `    try { let r = await save(x); done[x] := r == x } catch (e) { }`, "{String(done.slow)},{String(done.fast)}"), BOTH, "sfbtrue,true"],
];
// N13-4: a plain write after an `await` computed from its own source as read there — refused by both checkers alike
// (STALE_NEXT_READ, AC-1h), the functional write printed; and the twins that stay silent. [name, what, files, the fix the
// message prints, or null for a twin]
const likes = (body, decl = "  source likes := 0", shown = "{likes}") => ({ ...SEARCH, "main.rx": `import { save, delay } from "./search.js"
export default component App() {
${decl}
  source tag := "#"
  source last := ""
  action like() {
    try {
${body}
    } catch (e) { }
  }
  <div class="out"><button class="b" onClick={() => like()}>like</button>${shown}</div>
}
` });
const REFUSED = [
  ["lost-update", "likes := likes + 1 after an await (q40)", likes(`      await delay(50)
      likes := likes + 1`), "likes := v => v + 1"],
  ["lost-append", "a list appended to after an await (q14)", likes(`      let r = await save("x")
      saved := [...saved, r]`, `  source saved: string[] := []`, "{saved.join(\",\")}"), "saved := v => [...v, r]"],
  ["lost-update-handler", "the same in a handler that awaits (an inferred action)", { ...SEARCH, "main.rx": `import { delay } from "./search.js"
export default component App() {
  source likes := 0
  <div class="out"><button class="b" onClick={() => { try { await delay(50); likes := likes + 1 } catch (e) { } }}>like</button>{likes}</div>
}
` }, "likes := v => v + 1"],
  ["lost-update-local", "through a local made after the await", likes(`      await delay(50)
      let n = likes + 1
      likes := n`), null, "STALE_NEXT_READ"],
  ["twin-functional", "the functional write (q40b)", likes(`      await delay(50)
      likes := v => v + 1`), null],
  ["twin-other-source", "a read after the await written into another source", likes(`      await delay(50)
      last := tag + String(likes)`), null],
  ["twin-before-await", "a self-read write with no await in the action", likes(`      likes := likes + 1`), null],
];
for (const [name, what, files, fix, code] of REFUSED) {
  if (filter && !name.includes(filter)) continue;
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(path.join(dir, f), text);
  const r = both(path.join(dir, "main.rx"));
  const codes = x => x.diagnostics.map(d => d.code);
  if (fix === null && !code) { check(`${name}: ${what} — accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r)); continue; }
  const same = r.agree && r.crate.diagnostics.length === 1 && r.ref.diagnostics.length === 1 && r.crate.diagnostics[0].message === r.ref.diagnostics[0].message;
  check(`${name}: ${what} — STALE_NEXT_READ in both checkers, one message`, same && codes(r.crate)[0] === "STALE_NEXT_READ", `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ")}`);
  if (!fix) continue;
  const msg = r.crate.diagnostics[0]?.message ?? "";
  check(`${name}: the message prints \`${fix}\``, msg.includes("`" + fix + "`"), msg);
  // the fix, pasted where the write was: accepted, and three quick clicks count three in both builds
  const src = files["main.rx"], line = src.split("\n").find(l => /^\s*(likes|saved) := /.test(l) || /likes := likes \+ 1/.test(l));
  const pasted = { ...files, "main.rx": src.replace(/(likes|saved) := (likes \+ 1|\[\.\.\.saved, r\])/, fix) };
  const d2 = stage(`${name}-pasted`, pasted); if (!d2 || !line) continue;
  for (const production of [false, true]) {
    const got = await run(d2, THRICE, production), want = name === "lost-append" ? "likex,x,x" : "like3";
    check(`${name}, the fix pasted (${production ? "production" : "development"}): three quick clicks — ends on ${JSON.stringify(want)}`, got.seen === want && !got.problems.length, got);
  }
}
async function run(dir, script, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(300);
    await page.evaluate(script); await sleep(700);
    return { seen: await Promise.race([h.text(page, ".out"), sleep(3000).then(() => "<no answer in 3 s>")]), problems: [...h.problems] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems] }; }
  finally { await h.close().catch(() => {}); }
}
for (const [name, what, files, script, want] of CASES) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  for (const production of [false, true]) {
    const r = await run(dir, script, production);
    check(`${name} (${production ? "production" : "development"}): ${what} — ends on ${JSON.stringify(want)}, nothing said`, r.seen === want && !r.problems.length, r);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
