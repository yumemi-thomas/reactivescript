// Re-check 12 and the cold start (2026-12-02): what the checkers said wrongly of the programs they wrote, each held here
// as both checkers (and, where the finding was rx-tsc's, rx-tsc) say it now, with its fix pasted beside it.
//  - AC-1c: a write before an `await` in a declared action that the action writes again on every way to its end (a
//    `submitting` flag reset in `finally`) never shows: UNSEEN_WRITE, advice (examples/ai/wizard.rx writes one on
//    purpose); its `onFlush` spelling and a transition say nothing.
//  - AC-1d: STALE_OWN_READ told keys apart — a parameter plus a number, or plus a parameter whose type has no 0 — and
//    says so where it could not (re-check 12's C2-2, a07's `board.columns[col + by]`).
//  - W-1a: ALIASED_STATE, advice, where a source's list or record (or a path of one) is written into another source by
//    itself and written along a path below it (an undo stack, N12-3); the copy it prints, pasted, says nothing.
//  - C-3a: EFFECT_RELAY_TEAR through a same-module action the apply calls (N12-6).
//  - R-io-5: the clock and chance, read once (a source's first value, a top-level constant), accepted as a `reads` call
//    is; in a view, refused (cold start's U3).
//  - MO-6d: `import * as v` prints an import that pastes where the program has a name of its own (cold start's U1).
//  - rx-tsc: a default import's `import pure`/`import reads` is counted (re-check 12's C3); a shared declaration whose
//    package makes state that waits says so in a note (cold start's D5); a project whose vite.config builds for the
//    client alone is checked as that build is (re-check 12's C2-3).
// TOLD_TOOLS=<a checkout> runs another checkout's checkers over the same programs (the positive control: 066c21a6 fails
// each of them). Needs what bench/run.mjs needs.   node compiler/test/told.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.TOLD_TOOLS ? path.resolve(process.env.TOLD_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.TOLD_TOOLS) workspace();
const { TSCONFIG_TEXT } = await import("./pasted-cases.mjs");
const root = path.join(ws, "told"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 1200)}`}`); return ok; };
const stage = (name, files) => {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries({ "tsconfig.json": TSCONFIG_TEXT, ...files })) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); }
  return dir;
};
const said = r => [...r.crate.diagnostics.map(d => `E ${d.code}@${d.line}`), ...(r.crate.advice ?? []).map(d => `A ${d.code}@${d.line}`)].join(",") || "accepted";
const saidRef = r => [...r.ref.diagnostics.map(d => `E ${d.code}@${d.line}`), ...(r.ref.advice ?? []).map(d => `A ${d.code}@${d.line}`)].join(",") || "accepted";
const message = r => [...r.crate.diagnostics, ...(r.crate.advice ?? [])].map(d => d.message ?? d.msg).join(" | ");
const tsc = dir => { const r = spawnSync(process.execPath, [path.join(TOOLS, "tooling/rx-language-server/bin/tsc.js"), "-p", ".", "--rx-words"], { cwd: dir, encoding: "utf8", timeout: 300000 }); return `${r.stdout}${r.stderr}`; };

// [name, what, main.rx (and other files), what both checkers say ("accepted", or the codes with lines), a message test]
const API = { "api.js": "export const register = (x) => new Promise((r) => setTimeout(() => r(x), 50))\n", "api.d.rx": "export fn register(x: string): Promise<string>\n" };
const submit = (before, after = "") => ({ ...API, "main.rx": `import { register } from "./api.js"
export default component App() {
  source submitting := false
  source done := ""
  action submit(x: string) {
    ${before}
    try {
      let r = await register(x)
      done := r
    } catch (e) { }${after ? "" : ` finally {
      submitting := false
    }`}
    ${after}
  }
  <button disabled={submitting} onClick={() => { submit("a") }}>{done}</button>
}
` });
const board = (sig, a, b) => ({ "main.rx": `type Col = { name: string; cards: number[] }
export default component App() {
  source board: { columns: Col[] } := { columns: [{ name: "a", cards: [1] }, { name: "b", cards: [] }] }
  action move(${sig}) {
    ${a}
    ${b}
  }
  <button onClick={() => { move(0, 1) }}>{board.columns.length}</button>
}
` });
const undo = keep => ({ "main.rx": `export default component App() {
  source items := ["a", "b"]
  source history: string[][] := []
  <div class="out">
    <button class="e" onClick={() => { history := [...history, ${keep}]; items[0] := "X" }}>edit</button>
    {items.join(",")} {history.length}
  </div>
}
` });
const CASES = [
  ["held-finally", "a flag set before the `await` of a declared action, reset in its `finally` (cold start's U5)", submit("submitting := true"), "A UNSEEN_WRITE@6", /submitting := … comes before an `await` in an action.*the screen never shows this value.*`onFlush\(\(\) => \{ submitting := … \}\)`/],
  ["held-after-try", "the same flag reset after its `try`", submit("submitting := true", "submitting := false"), "A UNSEEN_WRITE@6", /never shows this value/],
  ["held-finally-pasted", "its fix, the flag written in its own instant", submit("onFlush(() => { submitting := true })"), "accepted"],
  ["held-transition", "a write before the `await` that the action does not write again (a transition, S-solid-20)", submit("done := \"…\"", "submitting := false"), "accepted"],
  ["own-read-nonzero", "a key told apart by a parameter whose type has no 0 (re-check 12's a07)", board("col: number, by: -1 | 1", "board.columns[col].cards := []", "board.columns[col + by].cards := [...board.columns[col + by].cards, 1]"), "accepted"],
  ["own-read-offset", "a key told apart by a number added to a parameter", board("i: number, k: number", "board.columns[i].name := \"x\"", "board.columns[i + 1].name := board.columns[i + 1].name + \"!\""), "accepted"],
  ["own-read-maybe-zero", "a key that may be the one written (`by: number`), refused, saying what tells keys apart", board("col: number, by: number", "board.columns[col].cards := []", "board.columns[col + by].cards := [...board.columns[col + by].cards, 1]"), "E STALE_OWN_READ@6", /a computed key is told apart from one this change wrote only where it is a parameter plus a number, `i \+ 1`, or plus a parameter whose type has no 0, `by: -1 \| 1`/],
  ["own-read-local", "a key computed from a local tells nothing apart (a local may be written again)", board("i: number, k: number", "let j = i; board.columns[j].name := \"x\"", "board.columns[j + 1].name := board.columns[j + 1].name + \"!\""), "E STALE_OWN_READ@6"],
  ["aliased-root", "a source's list kept in another source by itself, then written along a path (re-check 12's p53b)", undo("items"), "A ALIASED_STATE@5", /keeps items itself, not a copy.*`\[\.\.\.items\]` in place of `items`/],
  ["aliased-root-pasted", "its fix, a copy", undo("[...items]"), "accepted"],
  ["aliased-path", "a path of a source kept, a path below it written (re-check 12's p53, a07's `board.columns`)", { "main.rx": `export default component App() {
  source board := { columns: [{ cards: [1] }] }
  source history: { cards: number[] }[][] := []
  <button onClick={() => { history := [...history, board.columns]; board.columns[0].cards := [] }}>{history.length}</button>
}
` }, "A ALIASED_STATE@4", /`board\.columns\.map\(\(r\) => \(\{ \.\.\.r \}\)\)` in place of `board\.columns`/],
  ["aliased-whole-writes", "a source kept by itself and only ever written whole: no advice", { "main.rx": `export default component App() {
  source items := ["a"]
  source history: string[][] := []
  <button onClick={() => { history := [...history, items]; items := ["b"] }}>{history.length}</button>
}
` }, "accepted"],
  ["relay-through-action", "an effect derives a source through an action of its block (re-check 12's p14)", { "main.rx": `export default component App() {
  source qty := 1
  source total := 10
  action setTotal(v: number) { total := v }
  effect (qty) { setTotal($0 * 10) }
  <button onClick={() => { qty := qty + 1 }}>{qty} {total}</button>
}
` }, "A EFFECT_RELAY_TEAR@5", /writes total \(through setTotal\(…\), an action that writes it from what it is given\)/],
  ["clock-seed", "the clock and chance as a source's first value and a top-level constant (cold start's U3)", { "main.rx": `started = new Date()
export default component App() {
  source today := new Date()
  source r := Math.random()
  source t := Date.now()
  <p>{today.getFullYear()} {r} {t} {started.getFullYear()}</p>
}
` }, "accepted"],
  ["clock-view", "the clock in a view, and in an equation, refused: it never ticks there", { "main.rx": `export default component App() {
  shown = new Date()
  <p>{shown.getFullYear()} {Date.now()}</p>
}
` }, "E IO_IN_REACTIVE@2,E IO_IN_REACTIVE@3", /Read once, as a source's first value \(`source t := new Date\(\)`/],
  ["namespace-own-name", "`import * as v` beside a name of the program's own (cold start's U1)", { "main.rx": `import * as v from "valibot"
export default component App() {
  source email := ""
  schema = v.object({ email: v.pipe(v.string(), v.email()) })
  <p>{email}</p>
}
` }, "E PARSE@1", /`import \{ object, pipe, string, email as vEmail \} from "valibot"` — email is a name this module declares too, so it is imported as vEmail, and called so/],
  ["namespace-own-name-pasted", "the import it prints, pasted, with the calls it names", { "main.rx": `import pure { object, pipe, string, email as vEmail } from "valibot"
export default component App() {
  source email := ""
  schema = object({ email: pipe(string(), vEmail()) })
  <p>{email}</p>
}
` }, "accepted"],
];
// Re-check 13's C2 (2026-12-02, round C2): correct code refused, and fixes that did not paste.
//  - b02: `new QueryClient()` where the component is made, with the shared declaration alone (it says `instantiates`, held
//    by rx-verify); `import reads` (what the guide said) is refused there, with a message that names the word that is true.
//  - b06: an element of a local list written inside an updater (`a[i] = v`) is ASSIGNMENT, whose fix pastes: a new list.
//  - b08: a built-in given as a value (UNBOUND) prints the module that exports it; a call as a statement where the component
//    is made (CALL_AT_TOP) prints the binding.
//  - b01: an io loader awaited in an equation is asked once (R-io-5): the message offers `reads`, which is true of it.
const QUERY = (made, imp = "QueryClient, QueryClientProvider, useQuery", top = "", given = "client") => ({ "main.rx": `import { ${imp} } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
${top}component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  ${made}
  <QueryClientProvider client={${given}}>{errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <Count /> }} }}</QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export pure fn fetchN(): Promise<number>\n" });
const SWAP = body => ({ "main.rx": `export default component App() {
  source xs := ["a", "b", "c"]
  source i := 1
  <button class="up" onClick={() => { xs := ys => { ${body} } }}>{xs.join(",")}</button>
}
` });
const LOADER = row => ({ "api.js": "export const fetchTeam = async (id) => ({ id, name: \"t\" + id })\n", "api.d.rx": `export ${row}fn fetchTeam(id: string): Promise<{ id: string; name: string }>\n`, "main.rx": `import { fetchTeam } from "./api.js"
component Team(props: { id: string }) {
  team = await fetchTeam(props.id)
  <p>{team.name}</p>
}
export default component App() {
  source id := "a"
  {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <Team id={id} /> }} }}
}
` });
const TIMER = (call, rest = "") => ({ "main.rx": `import { createTimer } from "@solid-primitives/timer"
${rest}export default component App() {
  source running := false
  source tenths := 0
  ${call}
  <button onClick={() => { running := !running }}>{tenths}</button>
}
`, "rx-types/@solid-primitives/timer.d.rx": "export fn createTimer(fn_: handler () => void, ref delay: number | false, timer: (...args: Parameters<typeof setTimeout | typeof setInterval>) => ReturnType<typeof setTimeout | typeof setInterval>): void\n" });
CASES.push(
  ["c2-query-client", "`new QueryClient()` where the component is made, with the shared declaration alone (re-check 13's b02)", QUERY("client = new QueryClient()"), "accepted"],
  ["c2-query-data-unguarded", "a query's `data` read with no errored region, with the shared declaration alone (round A's gap: accepted)", { ...QUERY("client = new QueryClient()"), "main.rx": QUERY("client = new QueryClient()")["main.rx"].replace(/\{errored fallback\(e\) \{ <p>\{e\.message\}<\/p> \} \{ \{loading fallback \{ <p>…<\/p> \} \{ <Count \/> \}\} \}\}/, "<Count />") }, "E UNHANDLED_FAILURE@5", /a reader of q\.data .*can fail with Error/],
  ["c2-query-client-top", "`new QueryClient()` at the module's top level, as TanStack's documentation writes it", QUERY("", undefined, "client = new QueryClient()\n"), "accepted"],
  ["c2-query-client-inline", "`new QueryClient()` written in the provider's prop: bound, as `instantiates` asks (a prop is read where the provider reads it)", QUERY("", undefined, "", "new QueryClient()"), "E INSTANTIATION_NOT_BOUND@9", /bind it, `x = new QueryClient\(…\)`/],
  ["c2-query-client-reads", "`import reads` of it, what the guide said: accepted, the row's `instantiates` binds it once", QUERY("client = new QueryClient()", "QueryClientProvider, useQuery } from \"@tanstack/solid-query\"\nimport reads { QueryClient"), "accepted"],
  ["c2-reads-class", "a class whose row says `reads`, bound in a component: refused, the message writes `new` and no `await`, and names `instantiates`", { "clock.js": "export class Clock { constructor() { this.t = Date.now() } }\n", "clock.d.rx": "export reads class Clock(): { t: number }\n", "main.rx": `import { Clock } from "./clock.js"
export default component App() {
  c = new Clock()
  <p>{c.t}</p>
}
` }, "E IO_IN_REACTIVE@3", /`source c := new Clock\(…\)`, written again from a handler where it should change\), or in a handler\. A constructor whose instance is state of its own.*`c = new Clock\(…\)`\): its row ends `instantiates` in place of `reads`, `export class Clock\(…\): … instantiates`, in \.\/clock\.d\.rx/],
  ["c2-reads-class-pasted", "its fix, the row ending `instantiates`", { "clock.js": "export class Clock { constructor() { this.t = Date.now() } }\n", "clock.d.rx": "export class Clock(): { t: number } instantiates\n", "main.rx": `import { Clock } from "./clock.js"
export default component App() {
  c = new Clock()
  <p>{c.t}</p>
}
` }, "accepted"],
  ["c2-swap-local", "a swap on a local copy inside an updater, `a[i - 1] = a[i]` (re-check 13's b06)", SWAP("let a = [...ys]; let t = a[i - 1]; a[i - 1] = a[i]; a[i] = t; return a"), "E ASSIGNMENT@4", /a is a local \(`let a`\).*`let a2 = a\.with\(i - 1, a\[i\]\)`, and read a2 after it/],
  ["c2-swap-local-pasted", "the printed fix, pasted (and the next one it prints)", SWAP("let a = [...ys]; let t = a[i - 1]; let a2 = a.with(i - 1, a[i]); let a3 = a2.with(i, t); return a3"), "accepted"],
  ["c2-loader-io", "an io loader awaited in an equation (re-check 13's b01 without `pure`)", LOADER(""), "E IO_IN_REACTIVE@3", /called once here \(R-io-5, awaited: asked again when what it is given changes, or by `refresh`\).*`pure` is not true of it, R-io-6.*`export reads fn fetchTeam`, in \.\/api\.d\.rx/],
  ["c2-loader-reads", "the word printed, `reads`: the loader awaited is asked once", LOADER("reads "), "accepted"],
  ["c2-builtin-value", "a built-in given as a value (re-check 13's b08: `setInterval`)", TIMER("t = createTimer(() => { tenths := n => n + 1 }, running ? 100 : false, setInterval)"), "E UNBOUND@5", /export const setInterval_ = setInterval.*import \{ setInterval_ \} from "\.\/builtins\.js"/],
  ["c2-builtin-value-pasted", "its fix, pasted: the built-in exported by a module of the app's", { ...TIMER("t = createTimer(() => { tenths := n => n + 1 }, running ? 100 : false, setInterval_)", "import { setInterval_ } from \"./builtins.js\"\n"), "builtins.js": "export const setInterval_ = setInterval\n", "builtins.d.ts": "export declare const setInterval_: typeof setInterval\n" }, "accepted"],
  ["c2-call-at-top", "a primitive called as a statement where the component is made (re-check 13's b08)", TIMER("createTimer(() => { tenths := n => n + 1 }, running ? 100 : false, 100)"), "E CALL_AT_TOP@5", /`timer = createTimer\(…\)`: a JavaScript call bound so is made once, there, whether or not timer is read/],
  ["c2-call-at-top-pasted", "the binding it prints, pasted", TIMER("timer = createTimer(() => { tenths := n => n + 1 }, running ? 100 : false, 100)"), "accepted"],
);
for (const [name, what, files, want, msg] of CASES) {
  if (filter && !name.includes(filter)) continue;
  const r = both(path.join(stage(name, files), "main.rx"));
  const codes = x => x.replace(/@-?\d+/g, "");   // (a PARSE is on line 0 in the reference: its place is the parser's)
  check(`${name}: ${what} — ${want}`, said(r) === want && codes(saidRef(r)) === codes(want) && (!msg || msg.test(message(r))), `crate: ${said(r)} / ref: ${saidRef(r)} — ${message(r).slice(0, 700)}`);
}

// rx-tsc
const RX = [
  ["words-default-import", "`import reads i18next` counted as a claim (re-check 12's a06)", { "main.rx": `import reads i18next from "i18next"
export default component App() {
  source ready := i18next.isInitialized
  <p>{ready ? "yes" : "no"}</p>
}
` }, out => /words: 1 claimed/.test(out) && /claimed import reads on i18next/.test(out)],
  // (round C2, 2026-12-02: the cold start's D5 note said a query's `data` read with no region was not checked; the shared
  // declaration now says `data: pending fails(Error)`, held by rx-verify, and the read is checked: no note)
  ["query-data-checked", "a query's `data` read with no errored region, with the shared declaration alone: refused, no \"not checked\" note", { "main.rx": `import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}><Count /></QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export fn fetchN(): Promise<number>\n" }, out => /main\.rx:5:\d+ - error UNHANDLED_FAILURE: a reader of q\.data/.test(out) && !/is not checked/.test(out)],
  ["query-data-regions", "the same inside errored and loading: accepted", { "main.rx": `import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}>{errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <Count /> }} }}</QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export fn fetchN(): Promise<number>\n" }, out => !/error/.test(out) && !/is not checked/.test(out)],
  ["spa-from-vite", "a project whose vite.config builds for the client alone: what that build refuses (re-check 12's a08)", { "main.rx": `import { load } from "./api.js"
export default component App() {
  n = await load()
  <p>{n}</p>
}
`, "api.js": "export const load = async () => 1\n", "api.d.rx": "export pure fn load(): Promise<number>\n", "vite.config.js": "import solid from \"@solidjs/vite-plugin\"\nexport default { plugins: [solid()] }\n" }, out => /ASYNC_OUTSIDE_LOADING_BOUNDARY/.test(out)],
  ["ssr-from-vite", "the same with `ssr: true`: no client-only refusal", { "main.rx": `import { load } from "./api.js"
export default component App() {
  n = await load()
  <p>{n}</p>
}
`, "api.js": "export const load = async () => 1\n", "api.d.rx": "export pure fn load(): Promise<number>\n", "vite.config.js": "import solid from \"@solidjs/vite-plugin\"\nexport default { plugins: [solid({ ssr: true })] }\n" }, out => !/ASYNC_OUTSIDE_LOADING_BOUNDARY/.test(out)],
  // re-check 13's b06: an editor's parse placed the ASSIGNMENT at a correct `:=` before it (35:36, where rxc said 35:147)
  ["c2-swap-column", "rx-tsc places a local's `a[i] = v` where rxc does, with the fix that pastes (re-check 13's b06)", SWAP("let a = [...ys]; let t = a[i - 1]; a[i - 1] = a[i]; a[i] = t; return a"), out => /main\.rx:4:97 - error ASSIGNMENT: .*`let a2 = a\.with\(i - 1, a\[i\]\)`/.test(out)],
  ["c2-swap-pasted-types", "its fix, pasted, passes TypeScript too", SWAP("let a = [...ys]; let t = a[i - 1]; let a2 = a.with(i - 1, a[i]); let a3 = a2.with(i, t); return a3"), out => !/error/.test(out)],
  // re-check 13's b08: Solid's accessor, `() => running ? 100 : false`, given to a `ref` parameter (TS2345, which said nothing
  // of .rx): what to write is said beside TypeScript's error
  ["c2-ref-lambda", "an accessor lambda given to a `ref` parameter: what to write (re-check 13's b08)", { ...TIMER("t = createTimer(() => { tenths := n => n + 1 }, () => running ? 100 : false, setInterval_)", "import { setInterval_ } from \"./builtins.js\"\n"), "builtins.js": "export const setInterval_ = setInterval\n", "builtins.d.ts": "export declare const setInterval_: typeof setInterval\n" }, out => /TS2345/.test(out) && /this argument of createTimer\(…\) is given to a `ref` parameter of its row: the expression written there is passed as an accessor already \(RG-6b\), and `\(\) => …` makes an accessor of one — write `running \? 100 : false`, without `\(\) =>`/.test(out)],
  ["c2-ref-lambda-pasted", "what it says, pasted: the expression alone", { ...TIMER("t = createTimer(() => { tenths := n => n + 1 }, running ? 100 : false, setInterval_)", "import { setInterval_ } from \"./builtins.js\"\n"), "builtins.js": "export const setInterval_ = setInterval\n", "builtins.d.ts": "export declare const setInterval_: typeof setInterval\n" }, out => !/error/.test(out)],
];
for (const [name, what, files, ok] of RX) {
  if (filter && !name.includes(filter)) continue;
  const out = tsc(stage(name, files));
  check(`rx-tsc ${name}: ${what}`, ok(out), out);
}
// rxc check and the reference's ref/check.ts, run as a person runs them, with no flag (round C2, re-check 12's C2-3): a project
// whose vite.config builds for the client alone is checked as `vite build` and rx-tsc check it
const SPA_APP = { "main.rx": `import { load } from "./api.js"
export default component App() {
  n = await load()
  <p>{n}</p>
}
`, "api.js": "export const load = async () => 1\n", "api.d.rx": "export pure fn load(): Promise<number>\n" };
const CLI = [
  ["c2-cli-spa-from-vite", "a vite.config that builds for the client alone: both say what that build refuses", { ...SPA_APP, "vite.config.js": "import solid from \"@solidjs/vite-plugin\"\nexport default { plugins: [solid()] }\n" }, (a, b) => /ASYNC_OUTSIDE_LOADING_BOUNDARY/.test(a) && /ASYNC_OUTSIDE_LOADING_BOUNDARY/.test(b)],
  ["c2-cli-ssr-from-vite", "the same with `ssr: true`: neither refuses it", { ...SPA_APP, "vite.config.js": "import solid from \"@solidjs/vite-plugin\"\nexport default { plugins: [solid({ ssr: true })] }\n" }, (a, b) => !/ASYNC_OUTSIDE_LOADING_BOUNDARY/.test(a + b) && /UNHANDLED_FAILURE/.test(a) && /UNHANDLED_FAILURE/.test(b)],
  ["c2-cli-spa-tsconfig", "the tsconfig's `reactivescript.spa: false` over a client-only vite.config: neither refuses it", { ...SPA_APP, "tsconfig.json": TSCONFIG_TEXT.replace(/^\{/, '{ "reactivescript": { "spa": false },'), "vite.config.js": "import solid from \"@solidjs/vite-plugin\"\nexport default { plugins: [solid()] }\n" }, (a, b) => !/ASYNC_OUTSIDE_LOADING_BOUNDARY/.test(a + b)],
];
for (const [name, what, files, ok] of CLI) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files), f = path.join(dir, "main.rx");
  const a = spawnSync(path.join(TOOLS, "compiler/target/release/rxc"), ["check", f], { encoding: "utf8", timeout: 120000 });
  const b = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(TOOLS, "ref/check.ts"), f], { encoding: "utf8", timeout: 120000 });
  const ao = `${a.stdout}${a.stderr}`, bo = `${b.stdout}${b.stderr}`;
  check(`rxc check / ref/check.ts ${name}: ${what}`, ok(ao, bo), `rxc: ${ao}\nref: ${bo}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
