// 09 MO-15a (2026-12-01, the honest-words round): a development build checks a row's word the first time it matters.
// One program a word that states what is not so — `handler`, `listener(…)`, `instantiates`, `pure` (a row's, and
// `import pure`'s), and a `pure` fn that changes what it was lent — each accepted by both checkers, each told in Solid's
// development build as `FALSE_WORD [MO-15a]` naming the word, the fn, its row and the write that fixes it; in the
// production build nothing is said and the page shows what it showed before this round. Beside them, the same words
// where they are true (a timer's `handler`, a listener on an element, a hook that makes a store, a pure formatter), and a
// false `handler` called from a click handler (harmless there, not told): nothing said in either build, the same frames.
// And known limit R1 for the shared declarations (MO-15c): a router or query-client hook outside its provider is refused
// with no word of the program's.
// WORDS_TOOLS=<a checkout> runs another checkout's compiler and runtime over the same programs: the positive control
// (60e12a5e says nothing in development, and accepts both hooks outside their providers).
// Needs what bench/run.mjs needs.   node compiler/test/words-dev.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.WORDS_TOOLS ? path.resolve(process.env.WORDS_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.WORDS_TOOLS) workspace();
const root = path.join(ws, "words-dev"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 1200)}`}`); return ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
const stage = (name, files) => {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); }
  const r = both(path.join(dir, "main.rx"));
  return check(`${name}: accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`) ? dir : null;
};
const text = async (h, page, sel = ".out") => { try { return await Promise.race([h.text(page, sel), sleep(3000).then(() => "<no answer in 3 s>")]); } catch (e) { return `ERR ${String(e.message).slice(0, 120)}`; } };

// the library the probes import: each fn as its row says, or as its row says falsely
const LIB = {
  "lib.js": `export const onNow = (f) => { f(1); return 0 }
export const after = (ms, f) => { const id = setTimeout(() => f(1), ms); return () => clearTimeout(id) }
export const listenNow = (target, type, f) => { f(new Event(type)); return () => {} }
export const listen = (target, type, f) => { target.addEventListener(type, f); return () => target.removeEventListener(type, f) }
export const watchNow = (o) => { o.onChange(2); return 0 }
export const makePerson = (n) => new Box(n)
export const readName = (p) => p.get()
export const useTicket = () => "t" + Math.floor(Math.random() * 1e6)
class Box { constructor(v) { this.x = v } get() { return this.x } set(y) { this.x = y } }
export const makeBox = (v) => new Box(v)
export const readBox = (b) => ({ v: b.get() })
export const makeCounter = (n) => { let c = n; return { inc: () => ++c, get: () => c } }
let ticks = 0
export const stamp = (x) => x + ":" + ticks++
export const roll = (x) => x + Math.floor(Math.random() * 1e9)
export const fmt = (x) => "#" + x
export const sortIt = (xs) => { xs.sort((a, b) => a - b); return xs.length }
`,
  "lib.d.rx": `export fn onNow(f: handler (v: number) => void): number
export fn after(ms: number, f: handler (v: number) => void): () => void
export fn listenNow(target: EventTarget, type: string, f: listener(target, type) (e: Event) => void): () => void
export fn listen(target: EventTarget, type: string, f: listener(target, type) (e: Event) => void): () => void
export fn watchNow(o: { onChange: handler (v: number) => void }): number instantiates
export fn makePerson(n: string): { get: () => string; set: (y: string) => void } instantiates
export fn readName(p: { get: () => string }): string instantiates
export fn useTicket(): string instantiates
export fn makeBox(v: number): { get: () => number; set: (y: number) => void } instantiates
export fn readBox(b: { get: () => number }): { v: number } instantiates
export fn makeCounter(n: number): { inc: () => number; get: () => number } instantiates
export pure fn stamp(x: number): string
export fn roll(x: number): number
export pure fn fmt(x: number): string
export pure fn sortIt(xs: number[]): number
`,
};
const app = (imports, body) => ({ ...LIB, "main.rx": `import { ${imports} } from "./lib.js"\nexport default component App() {\n${body}\n}\n` });
// [name, files, steps (clicks), the development message (null: none), the production frame]
const PROBES = [
  ["handler-false", "a `handler` whose callback the fn calls at once, from an effect's apply", app("onNow", `  source n := 0
  source k := 0
  effect (n) { onNow((v) => { k := k + v }) }
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `handler` on its parameter 1 is false: onNow\(…\) called it before it returned, in an effect's apply .*the row of onNow in \.\/lib\.js.*Write the row without the word/, "+1 2"],
  ["handler-field-false", "a `handler` on a field of an options record, called at once where the component is made", app("watchNow", `  source k := 0
  w = watchNow({ onChange: (v) => { k := v } })
  <div class="out">{k} {w}</div>`), [], /FALSE_WORD \[MO-15a\] `handler` on onChange \(a field of its parameter 1\) is false: watchNow\(…\) called it before it returned, where the component is made/, "2 0"],
  ["listener-false", "a `listener(…)` whose callback the fn calls at once, from an effect's apply", app("listenNow", `  source n := 0
  source k := 0
  source el: HTMLElement | null := null
  effect (n, el) { if ($1 != null) { listenNow($1, "ping", (e) => { k := k + 1 }) } }
  <div class="out" ref={(e: HTMLElement) => { el := e }}><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `listener\(…\)` on its parameter 3 is false: listenNow\(…\) called it before it returned, in an effect's apply/, "+1 2"],
  ["instantiates-false", "an `instantiates` given something live whose call answers a value (review 7's b09: Formisch's getInput)", app("makePerson, readName", `  who = makePerson("Ada")
  nm = readName(who)
  <div class="out"><button class="b" onClick={() => { who.set("Bo") }}>b</button>{nm}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `instantiates` on readName is false: readName\(…\) was given something live and answered "Ada", a value — .*import pure \{ readName \}/, "bAda"],
  ["instantiates-reading", "an `instantiates` given something live that answers plain data (review 7's b09b: getInput(form))", app("makeBox, readBox", `  box = makeBox(1)
  r = readBox(box)
  <div class="out"><button class="b" onClick={() => { box.set(2) }}>b</button>{r.v}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `instantiates` on readBox is false: readBox\(…\) was given something live and answered a record of plain data/, "b1"],
  ["pure-false", "a row's `pure` whose fn answers otherwise for the same argument", app("stamp", `  source n := 1
  s = stamp(n)
  <div class="out">{s}</div>`), [], /FALSE_WORD \[MO-15a\] `pure` on stamp, which is false: called twice with the same arguments it answered "1:0", then "1:1".*write it without `pure`/, "1:0"],
  ["import-pure-false", "`import pure` over a fn that answers otherwise for the same argument", { ...LIB, "rnd.js": "export const roll = (x) => x + Math.floor(Math.random() * 1e9)\n", "main.rx": `import pure { roll } from "./rnd.js"\nexport default component App() {\n  source n := 1\n  s = roll(n) > 0\n  <div class="out">{s ? "yes" : "no"}</div>\n}\n` }, [], /FALSE_WORD \[MO-15a\] `import pure` says roll is pure, which is false: called twice with the same arguments.*Take roll out of `import pure \{ … \}`/, "yes"],
  ["pure-mutates", "a row's `pure` whose fn sorts what it was lent in place: the lend guard's error names the word", app("sortIt", `  source xs: number[] := [3, 1, 2]
  len = sortIt(xs)
  <div class="out">{len} {xs.join(",")}</div>`), [], /sortIt\(…\) changed what it was given — its first argument.*\(MO-10i\) — and sortIt's row says `pure` \(the row of sortIt in \.\/lib\.js\), which is false/, "3 3,1,2"],
];
// the same words where they are true, and a false `handler` where it harms nothing: nothing said in either build
const TWINS = [
  ["handler-true", app("after", `  source n := 0
  source k := 0
  effect (n) { after(10, (v) => { k := k + v }) }
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], "+1 2"],
  ["listener-true", app("listen", `  source n := 0
  source k := 0
  source el: HTMLElement | null := null
  effect (n, el) { if ($1 != null) { listen($1, "ping", (e) => { k := k + 1 }) } }
  <div class="out" ref={(e: HTMLElement) => { el := e }}><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], "+1 0"],
  ["handler-false-in-a-handler", app("onNow", `  source k := 0
  <div class="out"><button class="b" onClick={() => { onNow((v) => { k := k + v }) }}>+</button>{k}</div>`), [".b"], "+1"],
  ["instantiates-true", app("makeCounter", `  c = makeCounter(5)
  source shown := 0
  <div class="out"><button class="b" onClick={() => { shown := c.inc() }}>+</button>{shown}</div>`), [".b"], "+6"],
  ["instantiates-true-id", app("useTicket", `  t = useTicket()
  <div class="out">{len(t) > 1 ? "id" : "none"}</div>`), [], "id"],
  ["pure-true", app("fmt", `  source n := 1
  s = fmt(n)
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{s}</div>`), [".b", ".b"], "+#3"],
];

async function run(dir, clicks, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(400);
    for (const c of clicks) { try { await page.click(c, { timeout: 3000 }); } catch (e) { h.problems.push(`click ${c}: ${String(e.message).split("\n")[0]}`); } await sleep(300); }
    return { seen: await text(h, page), problems: [...h.problems], said: [...(h.said ?? [])] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems], said: [...(h.said ?? [])] }; }
  finally { await h.close().catch(() => {}); }
}
const counts = { told: 0, probes: 0 };
for (const [name, what, files, clicks, said, rest] of PROBES) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  counts.probes++;
  const dev = await run(dir, clicks, false), prod = await run(dir, clicks, true);
  const hit = dev.said.filter(p => said.test(p));
  if (hit.length) counts.told++;
  if (!hit.length && process.env.WORDS_SHOW) console.log(dev.said);
  check(`${name} (development): ${what} — told once, naming the word, the fn, its row and the fix`, hit.length >= 1 && dev.said.filter(p => /FALSE_WORD \[/.test(p)).length <= 1, dev);   // (the guard's error is said twice where it halts the mount: the page's error and the mount's)
  check(`${name} (production): nothing said, and the page shows ${JSON.stringify(rest)} as before`, !prod.problems.length && prod.seen === rest, prod);
}
for (const [name, files, clicks, rest] of TWINS) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  for (const production of [false, true]) {
    const r = await run(dir, clicks, production);
    check(`${name} (${production ? "production" : "development"}): nothing said, the page shows ${JSON.stringify(rest)}`, !r.problems.length && r.seen === rest, r);
  }
}
// 09 MO-15c: known limit R1 closed for the two shared declarations — a hook of the router, or of the query client, in a
// component the app renders outside the provider is CONTEXT_NOT_FOUND with the shared declaration alone (no word written
// by the program); inside it, accepted. On 60e12a5e (a generated draft, no context word) the outside one is accepted.
const R1 = [
  ["R1-router", `import { createRouter, useParams } from "@solidjs/router"
component Page() {
  p = useParams()
  <p>{p.id}</p>
}
Router = createRouter({ routes: [{ path: "/:id", component: Page }] })
export default component App() {
  <div class="out">PAGE<Router /></div>
}
`],
  ["R1-query", `import { QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { queryClient, fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.isFetching ? "…" : "ok"}</p>
}
export default component App() {
  <div class="out">PAGE<QueryClientProvider client={queryClient}><span>in</span></QueryClientProvider></div>
}
`],
];
const R1_API = {
  "api.js": `import { QueryClient } from "@tanstack/solid-query"\nexport const queryClient = new QueryClient()\nexport async function fetchN() { return 1 }\n`,
  "api.d.rx": `export const queryClient: typeof import("./api.js").queryClient\nexport fn fetchN(): Promise<number>\n`,
};
for (const [name, text] of R1) {
  if (filter && !name.includes(filter)) continue;
  const tag = name === "R1-router" ? "<Page />" : "<Count />";
  for (const [where, src] of [["outside the provider", text.replace("PAGE", tag)], ["inside it", name === "R1-router" ? text.replace("PAGE", "") : text.replace("PAGE", "").replace("<span>in</span>", tag)]]) {
    const dir = path.join(root, `${name}-${where.split(" ")[0]}`); mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, "main.rx"), src);
    for (const [f, t] of Object.entries(R1_API)) writeFileSync(path.join(dir, f), t);
    const r = both(path.join(dir, "main.rx")), codes = d => d.map(x => x.code);
    const want = where === "inside it" ? [] : ["CONTEXT_NOT_FOUND"];
    check(`${name}: a hook ${where} — ${want.length ? "CONTEXT_NOT_FOUND" : "accepted"} by both checkers, with the shared declaration alone`, r.agree && JSON.stringify([...new Set(codes(r.crate.diagnostics))]) === JSON.stringify(want) && JSON.stringify([...new Set(codes(r.ref.diagnostics))]) === JSON.stringify(want), show(r));
  }
}

rmSync(root, { recursive: true, force: true });
console.log(`\nfalse words told in development: ${counts.told} of ${counts.probes}`);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
