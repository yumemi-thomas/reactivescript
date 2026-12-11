// Re-check 12 and the cold start (2026-12-02): what the checkers said wrongly of the programs they wrote, each held here
// as both checkers (and, where the finding was rx-tsc's, rx-tsc) say it now, with its fix pasted beside it.
//  - AC-1c: a write before an `await` in a declared action that the action writes again on every way to its end (a
//    `submitting` flag reset in `finally`) never shows: UNSEEN_WRITE, advice (examples/ai/wizard.rx writes one on
//    purpose); its `onFlush` spelling and a transition say nothing.
//  - AC-1d: STALE_OWN_READ told keys apart — a parameter plus a number, or plus a parameter whose type has no 0 — and
//    says so where it could not (re-check 12's C2-2, a07's `board.columns[col + by]`).
//  - ST-2d: a source's list or record (or a path of one) written into another source by itself, where a write shows it
//    (an undo stack, N12-3): ALIASED_STATE, an error with the same write printed with a copy (Simplify S1; it was advice
//    until round H, then retired while the runtime copied held values).
//  - C-3a: EFFECT_RELAY_TEAR through a same-module action the apply calls (N12-6).
//  - R-io-5: the clock and chance, read once (a source's first value, a top-level constant), accepted as a `reads` call
//    is; in a view, refused (cold start's U3).
//  - MO-6d: `import * as v` prints an import that pastes where the program has a name of its own (cold start's U1).
//  - rx-tsc: a default import's `import pure`/`import reads` is counted (re-check 12's C3); a package whose code makes
//    state that waits, and whose rows say no field of it, says so in a note (cold start's D5); a project whose
//    vite.config builds for the client alone is checked as that build is (re-check 12's C2-3).
//  - round D2 (2026-12-02): with no library's shared declaration, what an app writes — each printed row pasted — and
//    rx-verify over the words the shared declarations got wrong (F1's explicit client, useQueries, Trans).
// TOLD_TOOLS=<a checkout> runs another checkout's checkers over the same programs (the positive control: 066c21a6 fails
// each of them). Needs what bench/run.mjs needs.   node compiler/test/told.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.TOLD_TOOLS ? path.resolve(process.env.TOLD_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, withDrafts } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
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
  // (Simplify S1, 06 ST-2d: a source's list is one object written in place, so a history that keeps it shows every later
  // write of it — refused, with the copy to keep)
  ["aliased-root", "a source's list kept in another source by itself, then written along a path (re-check 12's p53b)", undo("items"), "E ALIASED_STATE@5", /`history := …` keeps items itself, not a copy: .*Keep a copy: write `\[\.\.\.history, \[\.\.\.items\]\]` in place of `\[\.\.\.history, items\]` \(line 5\)/],
  ["aliased-root-pasted", "its fix, a copy", undo("[...items]"), "accepted"],
  ["aliased-path", "a path of a source kept, a path below it written (re-check 12's p53, a07's `board.columns`)", { "main.rx": `export default component App() {
  source board := { columns: [{ cards: [1] }] }
  source history: { cards: number[] }[][] := []
  <button onClick={() => { history := [...history, board.columns]; board.columns[0].cards := [] }}>{history.length}</button>
}
` }, "E ALIASED_STATE@4", /write `\[\.\.\.history, board\.columns\.map\(\(r\) => \(\{ \.\.\.r, cards: \[\.\.\.r\.cards\] \}\)\)\]`/],
  ["aliased-whole-writes", "a source kept by itself and only ever written whole: the whole write is in place too (ST-2)", { "main.rx": `export default component App() {
  source items := ["a"]
  source history: string[][] := []
  <button onClick={() => { history := [...history, items]; items := ["b"] }}>{history.length}</button>
}
` }, "E ALIASED_STATE@4", /write `\[\.\.\.history, \[\.\.\.items\]\]`/],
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
//  - b02: `new QueryClient()` where the component is made: refused with no word, printing the row and its file
//    (`extend class QueryClient instantiates` in rx-types/@tanstack/solid-query.d.rx), and accepted with the row pasted
//    (until round D2, 2026-12-02, the shared declaration said it; it was removed); `import reads` (what the guide said)
//    is refused there, with a message that names the word that is true.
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
// (round D2, 2026-12-02: the app's own words, as the refusals print them — no library's words are shipped)
const QWORDS = rows => ({ "rx-types/@tanstack/solid-query.d.rx": `//@ for @tanstack/solid-query ^6.0.0-rc.6\n${rows.join("\n")}\n` });
const QCLASS = "extend class QueryClient instantiates", QDATA = "extend fn useQuery: { data: pending fails(Error) }";
// re-check 15's c02 (2026-12-02): a second \`handler\` field of a hook whose \`extend\` row exists — the row printed merged (an
// export has one \`extend\` row, MO-8y); as it was, the message printed a second row, which did not parse
const MUTATION = rows => ({ "main.rx": `import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/solid-query"
import { addTodo } from "./api.js"
component Add() {
  source error := ""
  source done := 0
  add = useMutation({ mutationFn: addTodo, onSuccess: () => { done := v => v + 1 }, onError: (e: Error) => { error := e.message } })
  <button onClick={() => { add.mutate("x") }}>{done}{error}</button>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}><Add /></QueryClientProvider>
}
`, "api.js": "export const addTodo = async (t) => t\n", "api.d.rx": "export fn addTodo(t: string): Promise<string>\n", ...QWORDS(rows) });
// re-check 15's c05 (2026-12-02): UNHANDLED_FAILURE printed a template; where the reader is a hole of the view, the boundary
// is printed around it, from its own text
const DETAIL = hole => ({ "main.rx": `import { fetchBook } from "./api.js"
component Detail(props: { id: number }) {
  book = await fetchBook(props.id)
  <article><p>${hole}, by someone</p></article>
}
export default component App() {
  <main>{loading fallback { <i>…</i> } { <Detail id={1} /> }}</main>
}
`, "api.js": "export const fetchBook = async (id) => ({ title: 't' + id })\n", "api.d.rx": "export reads fn fetchBook(id: number): Promise<{ title: string }>\n" });
// re-check 15's c08 (2026-12-02): a server fn whose body calls a row of the server's own module, \`export server fn\`, was
// refused with no word printed; \`server reads\` is the word, in that row's file
const NOTES = word => ({ "main.rx": `import { listAll } from "./db.js"
server fn listNotes(): string[] {
  let all = await listAll()
  return all
}
export default component App() {
  notes = await listNotes()
  <main>{errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <i>…</i> } { <ul>{for n in notes { <li>{n}</li> }}</ul> }} }}</main>
}
`, "db.js": "export const listAll = async () => ['a']\n", "db.d.rx": "export server " + word + "fn listAll(): Promise<string[]>\n" });
const PRINTED = /say so in rx-types\/@tanstack\/solid-query\.d\.rx, `extend class QueryClient instantiates`/;
// F1 of the design review of 2026-12-02: TanStack's hooks take the client as their second argument, and then read no
// provider — a correct program, which the shared declaration's `uses(queryClient)` refused (CONTEXT_NOT_FOUND)
// (round H, re-check 18's c03: the guide's wrapper of useQuery, in a module of the app's, its context the package's)
const WRAPPED = { "main.rx": `import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { useQuery } from "./query.js"
import { fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}>{errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <Count /> }} }}</QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export pure fn fetchN(): Promise<number>\n",
  "query.js": "import { useQuery as uq } from \"@tanstack/solid-query\"\nexport const useQuery = (o) => uq(() => o)\n",
  "query.d.rx": "export context queryClient from \"@tanstack/solid-query\"\nexport pure fn useQuery<T>(ref options: { queryKey: unknown[]; queryFn: () => Promise<T> }): { data: pending fails(Error) ref T } uses(queryClient)\n" };
const EXPLICIT = rows => ({ "main.rx": `import { QueryClient, useQuery } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
client = new QueryClient()
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN }, client)
  <p>{q.isFetching ? "…" : "ok"}</p>
}
export default component App() {
  <Count />
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export pure fn fetchN(): Promise<number>\n", ...QWORDS(rows) });
// (round D2: a router's page under a layout that holds its failure — @solidjs/router's factory, whose draft says nothing
// of where it renders its records)
const ROUTER = rows => ({ "main.rx": `import { createRouter } from "@solidjs/router"
import { load } from "./api.js"
component Layout(props: { children?: View }) {
  errored fallback(e) { <p>{e.message}</p> } { <main>{props.children}</main> }
}
component Page() {
  v = await load()
  <p>{v}</p>
}
Router = createRouter({ routes: [{ path: "/", component: Layout, children: [{ path: "/", component: Page }] }] })
export default component App() {
  <Router />
}
`, "api.js": "export const load = async () => 1\n", "api.d.rx": "export pure fn load(): Promise<number>\n", ...(rows ? { "rx-types/@solidjs/router.d.rx": `//@ for @solidjs/router ^2.0.1\n${rows.join("\n")}\n` } : {}) });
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
  ["c2-query-client-noword", "`new QueryClient()` where the component is made, with no word (re-check 13's b02): refused, the row printed with its file", QUERY("client = new QueryClient()"), "E IO_IN_REACTIVE@8", PRINTED],
  ["c2-query-client", "the printed row pasted, the app's own", { ...QUERY("client = new QueryClient()"), ...QWORDS([QCLASS]) }, "accepted"],
  ["c2-query-data-unguarded", "a query's `data` read with no errored region, with the app's row of it (round A's gap: accepted)", { ...QUERY("client = new QueryClient()"), "main.rx": QUERY("client = new QueryClient()")["main.rx"].replace(/\{errored fallback\(e\) \{ <p>\{e\.message\}<\/p> \} \{ \{loading fallback \{ <p>…<\/p> \} \{ <Count \/> \}\} \}\}/, "<Count />"), ...QWORDS([QCLASS, QDATA]) }, "E UNHANDLED_FAILURE@5", /a reader of q\.data .*can fail with Error/],
  ["c15-merged-row", "a second `handler` field where the hook's `extend` row has the first (re-check 15's c02): the merged row printed", MUTATION([QCLASS, "extend fn useMutation(options: { onSuccess: handler })"]), "E REACTIVE_WRITE_IN_OWNED_SCOPE@6", /replace its `extend` row in rx-types\/@tanstack\/solid-query\.d\.rx with `extend fn useMutation\(options: \{ onSuccess: handler; onError: handler \}\)`/],
  ["c15-merged-row-pasted", "the merged row pasted in its place: accepted", MUTATION([QCLASS, "extend fn useMutation(options: { onSuccess: handler; onError: handler })"]), "accepted"],
  ["c15-hole-wrap", "a reader that can fail, a hole of the view (re-check 15's c05): the boundary printed around it", DETAIL("{book.title}"), "E UNHANDLED_FAILURE@4", /write `\{errored fallback\(e\) \{ <span>\{e\.message\}<\/span> \} \{ \{book\.title\} \}\}` in place of `\{book\.title\}`/],
  ["c15-hole-wrap-pasted", "…pasted in its place: accepted", DETAIL("{errored fallback(e) { <span>{e.message}</span> } { {book.title} }}"), "accepted"],
  ["c15-server-reads", "a server fn over an `export server fn` row (re-check 15's c08): the word printed, in the row's file", NOTES(""), "E IO_IN_REACTIVE@7", /its row says so, `export server reads fn listAll`, in \.\/db\.d\.rx/],
  ["c15-server-reads-pasted", "…the word written there: accepted", NOTES("reads "), "accepted"],
  ["c2-query-data-noword", "the same with no row of `data`: accepted (not checked: rx-tsc's note says so)", { ...QUERY("client = new QueryClient()"), "main.rx": QUERY("client = new QueryClient()")["main.rx"].replace(/\{errored fallback\(e\) \{ <p>\{e\.message\}<\/p> \} \{ \{loading fallback \{ <p>…<\/p> \} \{ <Count \/> \}\} \}\}/, "<Count />"), ...QWORDS([QCLASS]) }, "accepted"],
  ["c2-query-client-top-noword", "`new QueryClient()` at the module's top level, as TanStack's documentation writes it, with no word: the same row printed", QUERY("", undefined, "client = new QueryClient()\n"), "E IO_IN_REACTIVE@3", PRINTED],
  ["c2-query-client-top", "…and with it pasted", { ...QUERY("", undefined, "client = new QueryClient()\n"), ...QWORDS([QCLASS]) }, "accepted"],
  ["c2-query-client-inline", "`new QueryClient()` written in the provider's prop: bound, as `instantiates` asks (a prop is read where the provider reads it)", { ...QUERY("", undefined, "", "new QueryClient()"), ...QWORDS([QCLASS]) }, "E INSTANTIATION_NOT_BOUND@9", /bind it, `x = new QueryClient\(…\)`/],
  ["c2-query-client-reads", "`import reads` of it, what the guide said: accepted, the row's `instantiates` binds it once", { ...QUERY("client = new QueryClient()", "QueryClientProvider, useQuery } from \"@tanstack/solid-query\"\nimport reads { QueryClient"), ...QWORDS([QCLASS]) }, "accepted"],
  ["d2-router-nests-noword", "a page's failure under a layout's errored, the router's factory with no word: refused, the row printed with its file", ROUTER(null), "E UNHANDLED_FAILURE@8", /say so: `extend fn createRouter nests\(children in component\)` in rx-types\/@solidjs\/router\.d\.rx \(MO-8y\)/],
  ["d2-router-nests", "…the row pasted: the layout's boundary holds the page", ROUTER(["extend fn createRouter nests(children in component)"]), "accepted"],
  ["d2-router-nests-extended", "…where the app's file extends the row already: the word at its end, printed so", ROUTER(["extend fn createRouter provides(router)"]), "E UNHANDLED_FAILURE@8", /say so: replace its `extend` row in rx-types\/@solidjs\/router\.d\.rx with `extend fn createRouter provides\(router\) nests\(children in component\)`/],   // (re-check 15: the row printed merged)
  ["d2-router-nests-extended-pasted", "…pasted", ROUTER(["extend fn createRouter provides(router) nests(children in component)"]), "accepted"],
  ["d2-context-from-draft", "a module's declaration that takes the router's context from the package (`export context router from \"@solidjs/router\"`, as a file-routes app's router module writes it): the draft declares it (no NOT_EXPORTED), and the hook outside the router is refused", { "main.rx": `import { useHere } from "./here.js"
component Page() {
  h = useHere()
  <p>{h}</p>
}
export default component App() {
  <Page />
}
`, "here.js": "import { useLocation } from \"@solidjs/router\"\nexport const useHere = () => useLocation().pathname\n", "here.d.rx": "export context router from \"@solidjs/router\"\nexport fn useHere(): string instantiates uses(router)\n", "rx-types/@solidjs/router.d.rx": "//@ for @solidjs/router ^2.0.1\nextend fn useLocation uses(router)\n" }, "E CONTEXT_NOT_FOUND@3"],
  ["d2-context-declared-again", "an app's file that declares the query client's context itself, as apps wrote before the draft did: accepted", { ...QUERY("client = new QueryClient()"), ...QWORDS(["export context queryClient", QCLASS, "extend component QueryClientProvider provides(queryClient)", "extend fn useQuery uses(queryClient)"]) }, "accepted"],
  ["d2-explicit-client", "`useQuery(opts, client)` with no provider (the design review's F1): accepted — the shared declaration's `uses(queryClient)` refused it until round D2", EXPLICIT([QCLASS]), "accepted"],
  ["d2-explicit-client-uses", "…with the app's own `uses(queryClient)` on `useQuery`: refused, the word's known limit (it holds of an app that passes no client)", EXPLICIT([QCLASS, "extend fn useQuery uses(queryClient)"]), "E CONTEXT_NOT_FOUND@5"],
  // round H (re-check 18's C2 c03): a wrapper's `uses(queryClient)` (the guide's useQuery wrapper, the context taken from the
  // package) under the package's own provider, whose draft says nothing of what it provides — the message printed a host
  // declaration's advice; it prints the row now, and the file it goes in
  ["h-c03-provider", "a wrapper hook's context under the package's provider, whose row says nothing of it: refused, the `provides` row printed with its file", { ...WRAPPED, ...QWORDS([QCLASS]) }, "E CONTEXT_NOT_FOUND@5", /`extend component QueryClientProvider provides\(queryClient\)` in rx-types\/@tanstack\/solid-query\.d\.rx/],
  ["h-c03-provider-pasted", "…the row pasted there: accepted", { ...WRAPPED, ...QWORDS([QCLASS, "extend component QueryClientProvider provides(queryClient)"]) }, "accepted"],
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
  const r = both(withDrafts(path.join(stage(name, files), "main.rx")));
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
  // (round C2, 2026-12-02: the cold start's D5 note said a query's `data` read with no region was not checked; with the
  // row `data: pending fails(Error)` the read is checked: no note. Round D2: the row is the app's, as no library's
  // declaration is shipped)
  ["query-data-note", "the same with no row of `data`: accepted, and the note says it is not checked", { ...QWORDS([QCLASS]), "main.rx": `import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}><Count /></QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export fn fetchN(): Promise<number>\n" }, out => !/ - error /.test(out) && /data read with no errored or loading boundary above it is not checked/.test(out) && /the draft declares `export context queryClient`\) `extend component Provider provides\(queryClient\)`/.test(out)],
  ["query-data-checked", "a query's `data` read with no errored region, with the app's row of it: refused, no \"not checked\" note", { ...QWORDS([QCLASS, QDATA]), "main.rx": `import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}><Count /></QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export fn fetchN(): Promise<number>\n" }, out => /main\.rx:5:\d+ - error UNHANDLED_FAILURE: a reader of q\.data/.test(out) && !/data read with no errored or loading boundary above it is not checked/.test(out)],
  ["query-data-regions", "the same inside errored and loading: accepted", { ...QWORDS([QCLASS, QDATA]), "main.rx": `import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.data}</p>
}
export default component App() {
  client = new QueryClient()
  <QueryClientProvider client={client}>{errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>…</p> } { <Count /> }} }}</QueryClientProvider>
}
`, "api.js": "export const fetchN = async () => 1\n", "api.d.rx": "export fn fetchN(): Promise<number>\n" }, out => !/ - error /.test(out) && !/data read with no errored or loading boundary above it is not checked/.test(out)],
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
// rx-verify (round D2, 2026-12-02): the lessons of the library shared declarations, which were removed — a word one run
// holds is a claim about every call. Each is an app's own words over the package's draft, with a probe of the app's, run
// as a person runs it (the draft is written first, by rx-tsc over a program that imports the package).
//  - F1: `uses(queryClient)` on `useQuery`, with the client given as its second argument (TanStack's API): no provider is
//    read — a mismatch. `useQueries` reads the client later, when its queries run: a mismatch too.
//  - `Trans` (solid-i18next): its context has a default, the global instance, which the package's README uses with no
//    provider. A probe that initializes it as the README does shows `uses(i18next)` false; the shared declaration's
//    probe never did, and the word was held (shared-not-held.json, by a person reading the README).
const VERIFY = [
  ["d2-verify-explicit-client", "`uses(queryClient)` on useQuery and useQueries, the client given: both a mismatch", "@tanstack/solid-query", { "rx-types/@tanstack/solid-query.d.rx": "//@ for @tanstack/solid-query ^6.0.0-rc.6\nextend component QueryClientProvider provides(queryClient)\nextend fn useQuery uses(queryClient)\nextend fn useQueries uses(queryClient)\n", "rx-types/@tanstack/solid-query.probe.mjs": `import { QueryClient } from "@tanstack/solid-query";
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const fetchN = async () => { await new Promise(r => setTimeout(r, 5)); return 1; };
let n = 0;
export const probes = {
  QueryClientProvider: { props: () => ({ client: client() }) },
  useQuery: { args: () => { const c = client(); return [() => ({ queryKey: ["k", ++n], queryFn: fetchN }), () => c]; } },
  useQueries: { args: () => [() => ({ queries: [{ queryKey: ["q", ++n], queryFn: fetchN }] })] },
};
`, "main.rx": "import { useQuery } from \"@tanstack/solid-query\"\nexport default component App() {\n  <p>q</p>\n}\n" }, "rx-types/@tanstack/solid-query.d.rx", out => /:3 MISMATCH\s+useQuery: declared uses\(queryClient\), but with no provider it neither throws nor warns/.test(out) && /:4 MISMATCH\s+useQueries: declared uses\(queryClient\)/.test(out) && !/ held .*uses\(queryClient\)/.test(out)],
  ["d2-verify-trans", "`uses(i18next)` on Trans, the global instance initialized as the README does: a mismatch", "solid-i18next", { "rx-types/solid-i18next.d.rx": "//@ for solid-i18next ^0.0.8\nexport context i18next\nextend component I18nextProvider provides(i18next)\nextend component Trans uses(i18next)\n", "rx-types/solid-i18next.probe.mjs": `import i18next from "i18next";
import { I18nextProvider } from "solid-i18next";
i18next.init({ showSupportNotice: false, lng: "en", resources: { en: { translation: { hi: "Hi" } } } });
const instance = () => { const i = i18next.createInstance(); i.init({ showSupportNotice: false, lng: "en", resources: { en: { translation: { hi: "Hi" } } } }); return i; };
export const provide = (children, s) => s.createComponent(I18nextProvider, { i18n: instance(), get children() { return children(); } });
export const probes = { I18nextProvider: { props: () => ({ i18n: instance() }) }, Trans: { props: () => ({ key: "hi" }) } };
`, "main.rx": "import { Trans } from \"solid-i18next\"\nexport default component App() {\n  <p>t</p>\n}\n" }, "rx-types/solid-i18next.d.rx", out => /:4 MISMATCH\s+Trans: declared uses\(i18next\), but with no provider it neither throws nor warns/.test(out)],
];
for (const [name, what, , files, decl, ok] of VERIFY) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); tsc(dir);   // (the draft below the app's words: written as rx-tsc writes it)
  const r = spawnSync(process.execPath, ["--conditions=browser", path.join(TOOLS, "tooling/rx-language-server/bin/verify.js"), "--dom", decl], { cwd: dir, encoding: "utf8", timeout: 300000 });
  const out = `${r.stdout}${r.stderr}`;
  check(`rx-verify ${name}: ${what}`, ok(out), out);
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
// Round G (2026-12-04, re-check 17's C2 and C3): messages that printed a template or no edit — each now prints the
// edit, which is pasted here as printed, round after round, until both checkers accept; then rx-tsc is clean.
//  - c03: a closure's parameter written as a pattern (TanStack's `({ pageParam }) => …`): PARSE prints that closure
//    with one name.  - c04: UNHANDLED_FAILURE read by an `if`'s condition or an attribute: the `{if …}` or the element
//    wrapped, from its text (on one line whole; over several, what goes before its first line and after its last).
//  - c05: TWO_ASYNC_WRITERS of the guide's "write the error both ways" in two actions: each write, functional.
//  - c06: CONTENT_MODEL, `<tr>` in `<table>`: the `<tbody>` around the rows.
//  - C3: `import reads` of a module with no row, its call answered by a closure given to JavaScript (`queryFn`): accepted
//    (the only word offered was `pure`, false of a fetch).
const applyEdits = (src, msgs) => {
  const done = new Set();
  for (const m of msgs) {
    // (round H: an edit that names its line is made on that line — \`} catch\` in place of the second \`catch\` — and a
    // declaration to write at the module's top is written there)
    for (const x of m.matchAll(/`([^`]*)` in place of (?:its )?`([^`]*)`(?: \(line (\d+)[;)])?/g)) {
      const k = x[1] + "\u0000" + x[2] + "\u0000" + (x[3] ?? ""); if (done.has(k)) continue; done.add(k);
      if (x[3]) { const lines = src.split("\n"), i = Number(x[3]) - 1; if (!lines[i]?.includes(x[2])) return null; lines[i] = lines[i].replace(x[2], x[1]); src = lines.join("\n"); continue; }
      if (!src.includes(x[2])) return null; src = src.replace(x[2], x[1]);
    }
    const top = /declare one at the module's top, `([^`]*)`/.exec(m); if (top && !done.has(top[1])) { done.add(top[1]); src = `${top[1]}\n${src}`; }
    const ins = /write `([^`]*)` before `([^`]*)` \(line (\d+)\), and `([^`]*)` after its last line, `([^`]*)` \(line (\d+)\)/.exec(m);
    if (ins) {
      const k = ins[0]; if (done.has(k)) continue; done.add(k);
      const lines = src.split("\n"), a = Number(ins[3]) - 1, b = Number(ins[6]) - 1;
      if (!lines[a]?.includes(ins[2]) || !lines[b]?.trimEnd().endsWith(ins[5])) return null;
      lines[a] = lines[a].replace(ins[2], `${ins[1]} ${ins[2]}`); lines[b] = `${lines[b].trimEnd()} ${ins[4]}`;
      src = lines.join("\n");
    }
  }
  return src;
};
const LOADS = { "api.js": `export const check = (d) => new Promise((r) => setTimeout(() => r({ ok: d != "", free: 3 }), 10))\nexport const save = (x) => new Promise((r, no) => setTimeout(() => x ? r(x) : no(new Error("no")), 10))\nexport const fetchPhotos = (p) => new Promise((r) => setTimeout(() => r({ items: [p] }), 10))\nexport const useQuery = (o) => ({ data: "" })\n`,
  "api.d.rx": `export reads fn check(d: string): Promise<{ ok: boolean; free: number }>\nexport fn save(x: string): Promise<string>\nexport reads fn fetchPhotos(p: number): Promise<{ items: number[] }>\nexport fn useQuery(options: { queryKey: unknown[]; queryFn: (ctx: { pageParam: number }) => Promise<{ items: number[] }> }): { data: string } instantiates\n` };
// round H (re-check 18's c08): a second \`catch\` (PARSE with no fix: it failed inside the second body) prints ruling 14's
// nested \`try\`s, a third nests once more; \`new Error("…")\` (UNBOUND) prints the error class and this call written with it
const TAKE = (body) => ({ "main.rx": `error OutOfStock(name: string) => \`\${name} is out of stock\`
error Missing(name: string) => name
export default component App() {
  source msg := ""
  action take(id: number) {
${body}
  }
  <button onClick={() => take(3)}>{msg}</button>
}
` });
const PRINTED_G = [
  ["h-c08-two-catch", "a `try` with a typed `catch` and a catch-all after it: the nested `try`s printed (c08)", TAKE(`    try {
      if (id > 2) { throw OutOfStock("pens") }
      msg := "ok"
    } catch (e: OutOfStock) {
      msg := e.message
    } catch (e) {
      msg := "failed: " + e.message
    }`), ["PARSE"], /write `try \{ try` in place of `try` \(line 6\) and `\} catch` in place of `catch` \(line 11\)/],
  ["h-c08-three-catch", "…three `catch`es: nested once per extra `catch`, round after round", TAKE(`    try {
      if (id > 2) { throw OutOfStock("pens") }
      msg := "ok"
    } catch (e: OutOfStock) {
      msg := e.message
    } catch (e: Missing) {
      msg := "missing"
    } catch (e) {
      msg := "failed: " + e.message
    }`), ["PARSE", "PARSE"], /nest two `try`s/],
  ["h-c08-error", "`throw new Error(\"no item \" + str(id))`: the error class and the call written with it, its own message (c08)", TAKE(`    try {
      if (id > 2) { throw new Error("no item " + str(id)) }
      msg := "ok"
    } catch (e) {
      msg := e.message
    }`), ["UNBOUND"], /write `Failed\("no item " \+ str\(id\)\)` in place of `new Error\("no item " \+ str\(id\)\)` \(line 7;/],
  ["g-c03-pattern", "a closure's parameter written as a pattern: PARSE prints the closure with one name (c03)", { ...LOADS, "main.rx": `import { useQuery, fetchPhotos } from "./api.js"
export default component App() {
  q = useQuery({ queryKey: ["photos"], queryFn: ({ pageParam }) => fetchPhotos(pageParam) })
  <p>{q.data}</p>
}
` }, ["PARSE"], /write `\(ctx\) => fetchPhotos\(ctx\.pageParam\)` in place of `\(\{ pageParam \}\) => fetchPhotos\(pageParam\)`/],
  ["g-c04-if-attr", "a failing question read by an `if`'s chain and by an attribute: each wrapped from its text (c04)", { ...LOADS, "main.rx": `import { check } from "./api.js"
export default component App() {
  source date := ""
  availability = date == "" ? null : await check(date)
  <form>
    <input value={date} onInput={(e) => { date := (e.target as HTMLInputElement).value }} />
    <p class="avail">
      {loading fallback { <span>checking…</span> } {
        {if availability == null { <span>pick a date</span> } else if availability.ok { <span>free</span> } else { <span>full</span> }}
      }}
    </p>
    <button type="submit" disabled={availability == null || !availability.ok}>Book</button>
  </form>
}
` }, ["UNHANDLED_FAILURE,UNHANDLED_FAILURE,UNHANDLED_FAILURE"], /write `\{errored fallback\(e\) \{ <span>\{e\.message\}<\/span> \} \{ <button type="submit"/],
  ["g-c04-multiline", "…an `if` over several lines: what to write before its first line and after its last (c04)", { ...LOADS, "main.rx": `import { check } from "./api.js"
export default component App() {
  source date := "x"
  availability = await check(date)
  <div>
    {loading fallback { <span>checking…</span> } {
      {if availability.ok {
        <span>free</span>
      } else {
        <span>full</span>
      }}
    }}
  </div>
}
` }, ["UNHANDLED_FAILURE"], /before `\{if availability\.ok \{` \(line 7\), and `\}\}` after its last line, `\}\}` \(line 11\)/],
  ["g-c05-two-catch", "the error written both ways in two actions: each write printed functional (c05)", { ...LOADS, "main.rx": `import { save } from "./api.js"
export default component App() {
  source failure := ""
  source shown := ""
  source count := 0
  action one() {
    onFlush(() => { failure := "" })
    try { let r = await save("a"); shown := r } catch (e) { failure := e.message; onFlush(() => { failure := e.message }) }
  }
  action two(x: string) {
    onFlush(() => { failure := "" })
    try { let r = await save(x); count := r.length } catch (e) { failure := e.message; onFlush(() => { failure := e.message }) }
  }
  <div><button onClick={() => one()}>1</button><button onClick={() => two("")}>2</button><p>{shown} {count} {failure}</p></div>
}
` }, ["TWO_ASYNC_WRITERS"], /write it functionally in each, a write no run orders \(W-6\): `failure := _ => e\.message` in place of `failure := e\.message` \(line 8\), `failure := _ => e\.message` in place of `failure := e\.message` \(line 12\)/],
  ["g-c06-tbody", "`<tr>` in `<table>`: the `<tbody>` printed around the rows (c06)", { "main.rx": `export default component App() {
  source rows := ["a", "b"]
  <table class="q">
    <tr><th>name</th></tr>
    {for r in rows {
      <tr class="row"><td>{r}</td></tr>
    }}
  </table>
}
` }, ["CONTENT_MODEL,CONTENT_MODEL"], /write `<table class="q"><tbody>` in place of `<table class="q">`, and `<\/tbody><\/table>` in place of its `<\/table>`/],
];
for (const [name, what, files, rounds, msg] of PRINTED_G) {
  if (filter && !name.includes(filter)) continue;
  let src = files["main.rx"], ok = true, dir;
  for (let i = 0; ok && i <= rounds.length; i++) {
    dir = stage(`${name}-${i}`, { ...files, "main.rx": src });
    const r = both(withDrafts(path.join(dir, "main.rx"))), cm = r.crate.diagnostics.map(d => d.message), rm = r.ref.diagnostics.map(d => d.code === "PARSE" ? d.message.replace(/^.*?: line \d+: /, "") : d.message);   // (the reference's PARSE names its file and line)
    const same = JSON.stringify(cm) === JSON.stringify(rm) && JSON.stringify(r.crate.diagnostics.map(d => d.code)) === JSON.stringify(r.ref.diagnostics.map(d => d.code));   // (a PARSE is on line 0 in the reference)
    if (i === rounds.length) { ok = check(`${name}: ${what} — every printed edit pasted: accepted by both checkers`, same && !cm.length, `${said(r)} / ${saidRef(r)}\n${src}`); break; }
    ok = check(`${name}, round ${i + 1}: ${rounds[i]}, both checkers, the same messages`, same && r.crate.diagnostics.map(d => d.code).join() === rounds[i] && (i > 0 || msg.test(cm.join(" | "))), `${said(r)} / ${saidRef(r)} — ${cm.join(" | ").slice(0, 1500)}`);
    if (!ok) break;
    const next = applyEdits(src, cm);
    ok = check(`${name}, round ${i + 1}: each message prints an edit that applies`, next !== null && next !== src, cm.join(" | ").slice(0, 1200));
    src = next;
  }
  if (!ok) continue;
  const t = spawnSync(process.execPath, [path.join(TOOLS, "tooling/rx-language-server/bin/tsc.js"), "-p", "."], { cwd: dir, encoding: "utf8", timeout: 300000 }), out = `${t.stdout}${t.stderr}`;
  check(`${name}, pasted: rx-tsc clean`, t.status === 0 && !/error/.test(out), out.slice(0, 900));
}
if (!filter || "g-c3-reads".includes(filter)) {
  const files = { "photos.js": `export const fetchPhotos = (p) => fetch("/photos?page=" + p).then((r) => r.json())\n`, "q.js": `export const useQuery = (o) => ({ data: "" })\n`,
    "q.d.rx": `export fn useQuery(options: { queryKey: unknown[]; queryFn: (ctx: { pageParam: number }) => Promise<unknown> }): { data: string } instantiates\n`,
    "main.rx": `import { useQuery } from "./q.js"
import reads { fetchPhotos } from "./photos.js"
export default component App() {
  q = useQuery({ queryKey: ["photos"], queryFn: (ctx) => fetchPhotos(ctx.pageParam) })
  <p>{q.data}</p>
}
` };
  const r = both(withDrafts(path.join(stage("g-c3-reads", files), "main.rx")));
  check("g-c3-reads: `import reads` of a module with no row, answered by a closure given to JavaScript (C3) — accepted by both checkers", r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${said(r)} / ${saidRef(r)} — ${message(r).slice(0, 700)}`);
  const kept = both(withDrafts(path.join(stage("g-c3-reads-kept", { ...files, "main.rx": files["main.rx"].replace("<p>{q.data}</p>", "<p>{q.data}{str(fetchPhotos(1))}</p>") }), "main.rx")));
  check("g-c3-reads: …the same call where its answer is kept, in a view — still IO_IN_REACTIVE, by both", kept.agree && kept.crate.diagnostics.map(d => d.code).join() === "IO_IN_REACTIVE", `${said(kept)} / ${saidRef(kept)}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
